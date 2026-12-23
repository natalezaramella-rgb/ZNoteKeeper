<#
  ZNoteKeeper - esportazione di un blocco appunti OneNote per l'importazione nel Diario.

  Serve OneNote desktop di Microsoft 365/Office (non "OneNote per Windows 10") con il blocco aperto.
  Crea nella cartella Download un file .zip con la struttura (sezioni, gruppi di sezioni, pagine,
  sottopagine), il contenuto delle pagine con le immagini e i file allegati. Le pagine con disegni a
  mano vengono anche salvate in PDF, allegato alla pagina importata.

  Uso:
    powershell -ExecutionPolicy Bypass -File onenote-esporta.ps1                (elenca i blocchi)
    powershell -ExecutionPolicy Bypass -File onenote-esporta.ps1 -Blocco "Nome"

  I disegni che sono note scritte a mano vengono trascritti con il riconoscimento della scrittura di
  Windows, sul PC e senza internet. Quelli incerti restano disegni.
    -Prova 20            controlla la trascrizione sulle prime 20 pagine con disegni: crea solo un .txt in Download
    -SenzaTrascrizione   lascia tutti i disegni come disegni

  Il file .zip NON e' cifrato: dopo l'importazione in ZNoteKeeper eliminalo.
#>
param(
  [string]$Blocco = '',
  [string]$Uscita = (Join-Path $env:USERPROFILE 'Downloads'),
  [int]$Prova = 0,
  [switch]$SenzaTrascrizione
)
$ErrorActionPreference = 'Stop'
$inv = [Globalization.CultureInfo]::InvariantCulture
$wpf = $true
try { Add-Type -AssemblyName PresentationCore, WindowsBase } catch { $wpf = $false }

# ---------- riconoscimento della scrittura (Windows Ink, locale) ----------
$rec = $false
if ($wpf -and -not $SenzaTrascrizione) {
  try {
    Add-Type -AssemblyName System.Runtime.WindowsRuntime
    [void][Windows.UI.Input.Inking.InkStrokeBuilder, Windows.UI.Input.Inking, ContentType = WindowsRuntime]
    [void][Windows.UI.Input.Inking.InkStroke, Windows.UI.Input.Inking, ContentType = WindowsRuntime]
    [void][Windows.UI.Input.Inking.Analysis.InkAnalyzer, Windows.UI.Input.Inking.Analysis, ContentType = WindowsRuntime]
    [void][Windows.UI.Input.Inking.Analysis.InkAnalysisResult, Windows.UI.Input.Inking.Analysis, ContentType = WindowsRuntime]
    [void][Windows.UI.Input.Inking.Analysis.InkAnalysisNodeKind, Windows.UI.Input.Inking.Analysis, ContentType = WindowsRuntime]
    [void][Windows.Foundation.Point, Windows.Foundation, ContentType = WindowsRuntime]
    $asTask = @([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0].MakeGenericMethod([Windows.UI.Input.Inking.Analysis.InkAnalysisResult])
    $rec = $true
  } catch { $rec = $false }
}

# Tratti WPF di piu' disegni, spostati nella loro posizione nella pagina: [{st, dx, dy}]
function PageStrokes($nodes, $pns) {
  $out = New-Object System.Collections.Generic.List[object]
  foreach ($k in $nodes) {
    $px = 0.0; $py = 0.0
    $pp = $k.SelectSingleNode('./one:Position', $pns)
    if ($pp) { $px = [double]::Parse($pp.x, $inv) * 4 / 3; $py = [double]::Parse($pp.y, $inv) * 4 / 3 }
    foreach ($d in @($k.SelectNodes('.//one:Data', $pns))) {
      $sc = New-Object System.Windows.Ink.StrokeCollection((New-Object IO.MemoryStream(, [Convert]::FromBase64String($d.InnerText))))
      if (-not $sc.Count) { continue }
      $b = $sc.GetBounds()
      # Se i tratti sono gia' nella posizione della pagina non si spostano.
      $abs = ([math]::Abs($b.X - $px) -lt 60 -and [math]::Abs($b.Y - $py) -lt 60) -or -not $pp
      foreach ($st in $sc) { $out.Add([pscustomobject]@{ st = $st; dx = $(if ($abs) { 0.0 } else { $px - $b.X }); dy = $(if ($abs) { 0.0 } else { $py - $b.Y }) }) }
    }
  }
  return , $out
}

# Testo affidabile? Quasi tutto lettere, cifre e punteggiatura comune, e non solo caratteri isolati.
function GoodText([string]$t) {
  $t = $t.Trim()
  if ($t.Length -lt 3) { return $false }
  $ok = ([regex]::Matches($t, "[\p{L}\p{Nd}\s.,;:!?'()/%+=@-]")).Count
  if ($ok / $t.Length -lt 0.9) { return $false }
  $w = @($t -split '\s+')
  $long = @($w | Where-Object { ([regex]::Matches($_, '\p{L}')).Count -ge 2 -or $_ -match '\d' }).Count
  return ($long / $w.Count -ge 0.6)
}

# Divide i tratti in scrittura (trascritta) e disegno. Restituisce { text; rest } o $null se non riesce.
function Transcribe($list) {
  $an = New-Object Windows.UI.Input.Inking.Analysis.InkAnalyzer
  $bld = New-Object Windows.UI.Input.Inking.InkStrokeBuilder
  $byId = @{}
  foreach ($o in $list) {
    if ($o.st.DrawingAttributes.IsHighlighter) { continue }
    $pts = New-Object 'System.Collections.Generic.List[Windows.Foundation.Point]'
    foreach ($sp in $o.st.StylusPoints) { $pts.Add((New-Object Windows.Foundation.Point(($sp.X + $o.dx), ($sp.Y + $o.dy)))) }
    if ($pts.Count -eq 1) { $pts.Add((New-Object Windows.Foundation.Point(($pts[0].X + 0.5), $pts[0].Y))) }
    if (-not $pts.Count) { continue }
    $ns1 = $bld.CreateStroke($pts)
    $byId[[uint32]$ns1.Id] = $o
    $an.AddDataForStroke($ns1)
  }
  if (-not $byId.Count) { return $null }
  $task = $asTask.Invoke($null, @($an.AnalyzeAsync()))
  if (-not $task.Wait(60000)) { return $null }
  $lines = New-Object System.Collections.Generic.List[string]
  $used = New-Object 'System.Collections.Generic.HashSet[object]'
  foreach ($ln in $an.AnalysisRoot.FindNodes([Windows.UI.Input.Inking.Analysis.InkAnalysisNodeKind]::Line)) {
    $t = [string]$ln.RecognizedText
    if (-not (GoodText $t)) { continue }
    $lines.Add($t.Trim())
    foreach ($id in $ln.GetStrokeIds()) { if ($byId.ContainsKey([uint32]$id)) { [void]$used.Add($byId[[uint32]$id]) } }
  }
  if (-not $lines.Count) { return $null }
  $rest = @($list | Where-Object { -not $used.Contains($_) })
  # Se la scrittura e' solo l'etichetta di un disegno, il disegno resta intero.
  if ($rest.Count -gt $used.Count) { return $null }
  return [pscustomobject]@{ text = ($lines -join "`n"); rest = $rest }
}

# Tratti di un disegno a mano (formato ISF di OneNote) -> JSON [{c,s,hl,p:[x,y,...]}] per ZNoteKeeper.
function InkJson($list) {
  $sb = New-Object System.Text.StringBuilder
  [void]$sb.Append('[')
  $first = $true
  foreach ($o in $list) {
      $st = $o.st
      $da = $st.DrawingAttributes
      if (-not $first) { [void]$sb.Append(',') }; $first = $false
      $c = '#{0:X2}{1:X2}{2:X2}' -f $da.Color.R, $da.Color.G, $da.Color.B
      $pts = New-Object System.Collections.Generic.List[string]
      foreach ($sp in $st.StylusPoints) { $pts.Add(($sp.X + $o.dx).ToString('0.#', $inv)); $pts.Add(($sp.Y + $o.dy).ToString('0.#', $inv)) }
      [void]$sb.Append('{"c":"' + $c + '","s":' + $da.Width.ToString('0.##', $inv) + ',"hl":' + $(if ($da.IsHighlighter) { 'true' } else { 'false' }) + ',"p":[' + ($pts -join ',') + ']}')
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
if (-not $rec -and -not $SenzaTrascrizione) { Write-Host 'Riconoscimento della scrittura non disponibile su questo PC: i disegni restano disegni.' -ForegroundColor Yellow }
$i = 0; $nf = 0; $ni = 0; $ink = 0; $err = 0; $ntr = 0; $tested = 0
$sample = New-Object System.Text.StringBuilder
foreach ($p in $pages) {
  $i++
  Write-Progress -Activity 'Esportazione da OneNote' -Status ("Pagina {0} di {1}" -f $i, $pages.Count) -PercentComplete ($i * 100 / [math]::Max(1, $pages.Count))
  try {
    $x = ''
    $on.GetPageContent($p.ID, [ref]$x, 1)   # 1 = piBinaryData (immagini incluse)
    [xml]$px = $x
    $pns = New-Object System.Xml.XmlNamespaceManager($px.NameTable)
    $pns.AddNamespace('one', $px.DocumentElement.NamespaceURI)
    if ($Prova -gt 0) {
      $dn = @($px.SelectNodes('//one:InkDrawing', $pns))
      if (-not $dn.Count) { continue }
      if (-not $rec) { break }
      $tested++
      $tr = $null; try { $tr = Transcribe (PageStrokes $dn $pns) } catch { [void]$sample.AppendLine('ERRORE: ' + $_.Exception.Message) }
      [void]$sample.AppendLine('=== ' + $p.name)
      if ($tr) { $ntr++; [void]$sample.AppendLine($tr.text); [void]$sample.AppendLine($(if ($tr.rest.Count) { '(il resto della pagina resta un disegno)' } else { '(tutto trascritto)' })) } else { [void]$sample.AppendLine('(resta un disegno)') }
      [void]$sample.AppendLine('')
      if ($tested -ge $Prova) { break }
      continue
    }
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
      # La scrittura che OneNote ha gia' riconosciuto (InkWord/InkParagraph) passa come testo; qui si guardano i disegni.
      # Tutti i disegni della pagina insieme: znkText = trascrizione, znkInk = i tratti che restano disegno.
      $dn = @($px.SelectNodes('//one:InkDrawing', $pns))
      if ($dn.Count) {
        try {
          $list = PageStrokes $dn $pns
          $rest = @($list)
          if ($rec) {
            $tr = $null; try { $tr = Transcribe $list } catch { }
            if ($tr) { $dn[0].SetAttribute('znkText', $tr.text); $rest = @($tr.rest); $ntr++ }
          }
          if ($rest.Count) {
            $ni++; $name = "ink$ni.json"
            [IO.File]::WriteAllText((Join-Path $tmp "files\$name"), (InkJson $rest), (New-Object Text.UTF8Encoding($false)))
            $dn[0].SetAttribute('znkInk', "files/$name")
          }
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
if ($Prova -gt 0) {
  Remove-Item -LiteralPath $tmp -Recurse -Force
  Write-Progress -Activity 'Esportazione da OneNote' -Completed
  $txt = Join-Path $Uscita ("prova-trascrizione-$safe-$stamp.txt")
  [IO.File]::WriteAllText($txt, $sample.ToString(), (New-Object Text.UTF8Encoding($true)))
  Write-Host ("Prova: {0} pagine con disegni controllate, {1} trascritte in tutto o in parte." -f $tested, $ntr) -ForegroundColor Green
  Write-Host "Controlla il risultato in: $txt"
  exit 0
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
Write-Host ("Fatto: {0} pagine, {1} file allegati, {2} disegni, {4} pagine con disegni trascritti, {3} pagine con scrittura o disegni salvate anche in PDF." -f ($pages.Count - $err), $nf, $ni, $ink, $ntr) -ForegroundColor Green
if ($err) { Write-Host "$err pagine non esportate (vedi sopra)." -ForegroundColor Yellow }
if ($locked) { Write-Host "$locked sezioni protette da password sono state saltate: sbloccale in OneNote e rilancia." -ForegroundColor Yellow }
Write-Host "File: $zip"
Write-Host "Importalo in ZNoteKeeper > Impostazioni > Importa da OneNote, poi elimina il file (non e' cifrato)."
