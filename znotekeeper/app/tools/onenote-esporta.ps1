<#
  ZNoteKeeper - esportazione di un blocco appunti OneNote per l'importazione nel Diario.

  Serve OneNote desktop di Microsoft 365/Office (non "OneNote per Windows 10") con il blocco aperto.
  Crea nella cartella Download un file .zip con la struttura (sezioni, gruppi di sezioni, pagine,
  sottopagine), il contenuto delle pagine con le immagini e i file allegati. Le pagine con disegni a
  mano vengono anche salvate in PDF, allegato alla pagina importata.

  Uso:
    powershell -ExecutionPolicy Bypass -File onenote-esporta.ps1                (elenca i blocchi)
    powershell -ExecutionPolicy Bypass -File onenote-esporta.ps1 -Blocco "Nome"

  Il file .zip NON e' cifrato: dopo l'importazione in ZNoteKeeper eliminalo.
#>
param(
  [string]$Blocco = '',
  [string]$Uscita = (Join-Path $env:USERPROFILE 'Downloads')
)
$ErrorActionPreference = 'Stop'
$inv = [Globalization.CultureInfo]::InvariantCulture
$wpf = $true
try { Add-Type -AssemblyName PresentationCore, WindowsBase } catch { $wpf = $false }

# Tratti di un disegno a mano (formato ISF di OneNote) -> JSON [{c,s,hl,p:[x,y,...]}] per ZNoteKeeper.
function InkJson($dataNodes) {
  $sb = New-Object System.Text.StringBuilder
  [void]$sb.Append('[')
  $first = $true
  foreach ($d in $dataNodes) {
    $b = [Convert]::FromBase64String($d.InnerText)
    $ms = New-Object IO.MemoryStream(, $b)
    $sc = New-Object System.Windows.Ink.StrokeCollection($ms)
    foreach ($st in $sc) {
      $da = $st.DrawingAttributes
      if (-not $first) { [void]$sb.Append(',') }; $first = $false
      $c = '#{0:X2}{1:X2}{2:X2}' -f $da.Color.R, $da.Color.G, $da.Color.B
      $pts = New-Object System.Collections.Generic.List[string]
      foreach ($sp in $st.StylusPoints) { $pts.Add($sp.X.ToString('0.#', $inv)); $pts.Add($sp.Y.ToString('0.#', $inv)) }
      [void]$sb.Append('{"c":"' + $c + '","s":' + $da.Width.ToString('0.##', $inv) + ',"hl":' + $(if ($da.IsHighlighter) { 'true' } else { 'false' }) + ',"p":[' + ($pts -join ',') + ']}')
    }
  }
  [void]$sb.Append(']')
  return $sb.ToString()
}

try { $on = New-Object -ComObject OneNote.Application }
catch { Write-Host "OneNote desktop non trovato. Serve OneNote di Microsoft 365/Office (non 'OneNote per Windows 10')." -ForegroundColor Red; exit 1 }

$h = ''
$on.GetHierarchy('', 4, [ref]$h)   # 4 = hsPages
[xml]$hx = $h
$ns = New-Object System.Xml.XmlNamespaceManager($hx.NameTable)
$ns.AddNamespace('one', $hx.DocumentElement.NamespaceURI)
$nbs = @($hx.SelectNodes('//one:Notebook', $ns))

if (-not $Blocco) {
  if ($nbs.Count -eq 1) { $Blocco = $nbs[0].name }
  else {
    Write-Host 'Blocchi aperti in OneNote:'
    foreach ($n in $nbs) { Write-Host ('  - ' + $n.name) }
    Write-Host 'Rilancia con -Blocco "Nome del blocco".'
    exit 0
  }
}
$nb = $nbs | Where-Object { $_.name -eq $Blocco -or $_.nickname -eq $Blocco } | Select-Object -First 1
if (-not $nb) { Write-Host "Blocco '$Blocco' non trovato tra quelli aperti in OneNote." -ForegroundColor Red; exit 1 }

$safe = ($nb.name -replace '[\\/:*?"<>|]', ' ').Trim()
$stamp = Get-Date -Format 'yyyyMMdd-HHmm'
$tmp = Join-Path $env:TEMP ("znk-onenote-" + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path (Join-Path $tmp 'pages'), (Join-Path $tmp 'files') -Force | Out-Null

function InBin($node) {
  $x = $node
  while ($x -and $x.LocalName -ne 'Notebook') {
    if ($x.isRecycleBin -eq 'true' -or $x.isInRecycleBin -eq 'true' -or $x.isDeletedPages -eq 'true') { return $true }
    $x = $x.ParentNode
  }
  return $false
}

$pages = @($nb.SelectNodes('.//one:Page', $ns) | Where-Object { -not (InBin $_) })
$locked = @($nb.SelectNodes('.//one:Section[@locked="true"]', $ns)).Count
Write-Host ("Blocco '{0}': {1} pagine da esportare." -f $nb.name, $pages.Count)
$i = 0; $nf = 0; $ni = 0; $ink = 0; $err = 0
foreach ($p in $pages) {
  $i++
  Write-Progress -Activity 'Esportazione da OneNote' -Status ("Pagina {0} di {1}" -f $i, $pages.Count) -PercentComplete ($i * 100 / [math]::Max(1, $pages.Count))
  try {
    $x = ''
    $on.GetPageContent($p.ID, [ref]$x, 1)   # 1 = piBinaryData (immagini incluse)
    [xml]$px = $x
    $pns = New-Object System.Xml.XmlNamespaceManager($px.NameTable)
    $pns.AddNamespace('one', $px.DocumentElement.NamespaceURI)
    foreach ($f in @($px.SelectNodes('//one:InsertedFile|//one:MediaFile', $pns))) {
      $src = $f.pathCache; if (-not $src) { $src = $f.pathSource }
      if ($src -and (Test-Path -LiteralPath $src)) {
        $nf++; $name = "f$nf"
        Copy-Item -LiteralPath $src -Destination (Join-Path $tmp "files\$name")
        $f.SetAttribute('znkFile', "files/$name")
      }
    }
    $inkNodes = @($px.SelectNodes('//one:InkDrawing|//one:InkParagraph|//one:InkWord[not(ancestor::one:InkParagraph)]', $pns))
    if ($wpf) {
      # Solo i disegni: la scrittura a mano (InkWord/InkParagraph) passa come testo riconosciuto, la pagina resta nel PDF.
      foreach ($k in @($px.SelectNodes('//one:InkDrawing', $pns))) {
        try {
          $data = @($k.SelectNodes('.//one:Data', $pns))
          if (-not $data.Count) { continue }
          $ni++; $name = "ink$ni.json"
          [IO.File]::WriteAllText((Join-Path $tmp "files\$name"), (InkJson $data), (New-Object Text.UTF8Encoding($false)))
          $k.SetAttribute('znkInk', "files/$name")
        } catch { }
      }
    }
    if ($inkNodes.Count -gt 0) {
      try {
        $pdf = Join-Path $tmp "files\p$i.pdf"
        $on.Publish($p.ID, $pdf, 3, '')   # 3 = pfPDF: i disegni a mano restano visibili nel PDF
        if (Test-Path -LiteralPath $pdf) { $px.DocumentElement.SetAttribute('znkPdf', "files/p$i.pdf"); $ink++ }
      } catch { }
    }
    $px.Save((Join-Path $tmp "pages\p$i.xml"))
    $p.SetAttribute('znkFile', "pages/p$i.xml")
  } catch { $err++; Write-Host ("Pagina non esportata: {0} ({1})" -f $p.name, $_.Exception.Message) -ForegroundColor Yellow }
}
$doc = New-Object System.Xml.XmlDocument
$doc.AppendChild($doc.CreateXmlDeclaration('1.0', 'utf-8', $null)) | Out-Null
$root = $doc.CreateElement('znk', 'export', 'urn:znotekeeper:onenote')
$root.SetAttribute('format', 'znotekeeper-onenote'); $root.SetAttribute('v', '1'); $root.SetAttribute('created', (Get-Date).ToString('o'))
$doc.AppendChild($root) | Out-Null
$root.AppendChild($doc.ImportNode($nb, $true)) | Out-Null
$doc.Save((Join-Path $tmp 'onenote.xml'))

Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = Join-Path $Uscita ("onenote-$safe-$stamp.zip")
if (Test-Path -LiteralPath $zip) { Remove-Item -LiteralPath $zip }
[IO.Compression.ZipFile]::CreateFromDirectory($tmp, $zip)
Remove-Item -LiteralPath $tmp -Recurse -Force
Write-Progress -Activity 'Esportazione da OneNote' -Completed
Write-Host ''
Write-Host ("Fatto: {0} pagine, {1} file allegati, {2} disegni, {3} pagine con disegni salvate anche in PDF." -f ($pages.Count - $err), $nf, $ni, $ink) -ForegroundColor Green
if ($err) { Write-Host "$err pagine non esportate (vedi sopra)." -ForegroundColor Yellow }
if ($locked) { Write-Host "$locked sezioni protette da password sono state saltate: sbloccale in OneNote e rilancia." -ForegroundColor Yellow }
Write-Host "File: $zip"
Write-Host "Importalo in ZNoteKeeper > Impostazioni > Importa da OneNote, poi elimina il file (non e' cifrato)."
