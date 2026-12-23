<?php
if (!defined('ABSPATH')) {
    exit;
}

/**
 * Allegati dal connettore Claude (3.27.0).
 *
 * - Documenti (PDF, Office, testi, immagini e ogni tipo non riconosciuto): cifrati con la chiave dello spazio
 *   e salvati nel database come elementi «blob», nello stesso formato degli allegati fatti dall'app.
 * - Artefatti (zip, apk e simili): nella galleria di WordPress, con un link nell'elenco degli allegati.
 *   NON sono cifrati: il file è raggiungibile da chi ne conosce l'indirizzo. Per questo il nome del file
 *   contiene una parte casuale e la voce della galleria è privata (fuori dalle API e dalle pagine pubbliche).
 *
 * I byte non passano dal testo della conversazione: Claude riceve un indirizzo temporaneo (15 minuti) per
 * inviare o scaricare il file. La chiave dello spazio sta nel biglietto, chiusa con il gettone (come i token).
 * Si leggono solo gli allegati elencati in un elemento delle sezioni consentite: mai quelli dei segreti.
 */
class ZNK_Claude_Files
{
    const TTL = 900;
    const MAX_DOC = 10 * 1024 * 1024;      // come nell'app
    const MAX_ART = 50 * 1024 * 1024;
    const INLINE_TEXT = 100000;
    const INLINE_IMG = 1500000;
    const HEADER = 'X-ZNK-Upload';

    /** Artefatti: estensione => tipo. Mai html, svg, js o php: dal sito verrebbero eseguiti o aperti come pagine. */
    const ART = [
        'zip' => 'application/zip', '7z' => 'application/x-7z-compressed', 'rar' => 'application/vnd.rar', 'tar' => 'application/x-tar',
        'gz' => 'application/gzip', 'tgz' => 'application/gzip', 'bz2' => 'application/x-bzip2', 'xz' => 'application/x-xz', 'zst' => 'application/zstd',
        'apk' => 'application/vnd.android.package-archive', 'aab' => 'application/octet-stream', 'ipa' => 'application/octet-stream',
        'jar' => 'application/java-archive', 'war' => 'application/java-archive', 'whl' => 'application/zip', 'nupkg' => 'application/zip',
        'vsix' => 'application/zip', 'crx' => 'application/x-chrome-extension', 'xpi' => 'application/zip',
        'exe' => 'application/octet-stream', 'msi' => 'application/octet-stream', 'msix' => 'application/octet-stream', 'dmg' => 'application/octet-stream',
        'pkg' => 'application/octet-stream', 'deb' => 'application/octet-stream', 'rpm' => 'application/octet-stream', 'iso' => 'application/octet-stream',
        'img' => 'application/octet-stream', 'bin' => 'application/octet-stream',
    ];

    const TYPES = [
        'pdf' => 'application/pdf', 'txt' => 'text/plain', 'log' => 'text/plain', 'md' => 'text/markdown', 'csv' => 'text/csv', 'tsv' => 'text/tab-separated-values',
        'json' => 'application/json', 'xml' => 'application/xml', 'yaml' => 'application/yaml', 'yml' => 'application/yaml', 'html' => 'text/html', 'htm' => 'text/html',
        'css' => 'text/css', 'js' => 'text/javascript', 'ts' => 'text/plain', 'php' => 'text/plain', 'py' => 'text/x-python', 'sql' => 'text/plain', 'sh' => 'text/plain', 'ps1' => 'text/plain',
        'doc' => 'application/msword', 'docx' => 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'xls' => 'application/vnd.ms-excel', 'xlsx' => 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'ppt' => 'application/vnd.ms-powerpoint', 'pptx' => 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        'odt' => 'application/vnd.oasis.opendocument.text', 'ods' => 'application/vnd.oasis.opendocument.spreadsheet', 'odp' => 'application/vnd.oasis.opendocument.presentation', 'rtf' => 'application/rtf',
        'png' => 'image/png', 'jpg' => 'image/jpeg', 'jpeg' => 'image/jpeg', 'gif' => 'image/gif', 'webp' => 'image/webp', 'svg' => 'image/svg+xml',
        'eml' => 'message/rfc822', 'epub' => 'application/epub+zip', 'mp3' => 'audio/mpeg', 'mp4' => 'video/mp4',
    ];

    /** Elemento a cui si allega: tipo per Claude => [sezione, tipo interno]. */
    const OWNERS = [
        'progetto' => ['projects', 'project'],
        'nota_progetto' => ['projects', 'pnote'],
        'attivita' => ['tasks', 'task'],
        'riunione' => ['meetings', 'meeting'],
        'pagina' => ['notes', 'page'],
    ];

    public static function routes()
    {
        register_rest_route(ZNK_REST::NS, '/claude/upload', ['methods' => 'POST, PUT', 'callback' => [__CLASS__, 'r_upload'], 'permission_callback' => '__return_true']);
        register_rest_route(ZNK_REST::NS, '/claude/download/(?P<t>[A-Za-z0-9_-]{40,64})', ['methods' => 'GET', 'callback' => [__CLASS__, 'r_download'], 'permission_callback' => '__return_true']);
    }

    // ===================== Nomi e tipi =====================

    public static function ext($name)
    {
        return strtolower((string) pathinfo((string) $name, PATHINFO_EXTENSION));
    }

    public static function type_of($name)
    {
        $e = self::ext($name);
        return isset(self::ART[$e]) ? self::ART[$e] : (isset(self::TYPES[$e]) ? self::TYPES[$e] : 'application/octet-stream');
    }

    public static function clean_name($name)
    {
        $name = preg_replace('/[\x00-\x1f\x7f]+/u', '', (string) $name);
        $name = trim((string) preg_replace('#^.*[/\\\\]#s', '', (string) $name), " .\t");
        if ($name === '') {
            throw new ZNK_Claude_Err('Serve il nome del file, con l\'estensione (es. relazione.pdf).');
        }
        if (mb_strlen($name) > 150) {
            $e = self::ext($name);
            $name = mb_substr($name, 0, 140) . ($e !== '' && strlen($e) < 9 ? '.' . $e : '');
        }
        return $name;
    }

    /** 'documento' (cifrato nel database) o 'artefatto' (galleria). */
    public static function mode($name, $want)
    {
        $art = isset(self::ART[self::ext($name)]);
        if ($want === 'documento') {
            return 'documento';
        }
        if ($want === 'artefatto' && !$art) {
            throw new ZNK_Claude_Err('In galleria vanno solo archivi e pacchetti (' . implode(', ', array_keys(self::ART)) . '). Per questo file usa tipo «documento», oppure comprimilo in uno zip.');
        }
        return $art ? 'artefatto' : 'documento';
    }

    private static function mb($n)
    {
        return $n >= 1048576 ? rtrim(rtrim(number_format($n / 1048576, 1, ',', ''), '0'), ',') . ' MB' : max(1, (int) round($n / 1024)) . ' KB';
    }

    private static function max($mode)
    {
        return $mode === 'artefatto' ? self::MAX_ART : self::MAX_DOC;
    }

    private static function check_size($n, $mode)
    {
        if ($n <= 0) {
            throw new ZNK_Claude_Err('Il file è vuoto.');
        }
        if ($n > self::max($mode)) {
            throw new ZNK_Claude_Err('File troppo grande (' . self::mb($n) . '): il massimo è ' . self::mb(self::max($mode)) . ($mode === 'artefatto' ? ' per la galleria.' : ' per un documento cifrato.'));
        }
        if ($mode === 'documento') {
            self::check_room($n);
        }
    }

    /**
     * Il database di certi hosting ha una quota: superata, diventa di sola lettura e si ferma tutto.
     * Oltre il 90% i documenti si rifiutano. Quota in MB nell'opzione znk_db_quota_mb (predefinita 1024, 0 = nessun controllo).
     */
    private static function check_room($n)
    {
        global $wpdb;
        $quota = (int) get_option('znk_db_quota_mb', 1024) * 1048576;
        if ($quota <= 0) {
            return;
        }
        $used = (float) $wpdb->get_var('SELECT SUM(data_length + index_length) FROM information_schema.TABLES WHERE table_schema = DATABASE()');
        if ($used + $n * 1.4 > $quota * 0.9) {
            throw new ZNK_Claude_Err('Il database del sito è quasi pieno (' . self::mb($used) . ' su ' . self::mb($quota) . '): il documento non è stato salvato, per non bloccare ZNoteKeeper. Avvisa l\'utente.');
        }
    }

    // ===================== Salvataggio =====================

    /** Controlla che l'elemento esista e sia scrivibile. */
    public static function owner($kind, $id, ZNK_Claude_Data $data)
    {
        if (!isset(self::OWNERS[$kind])) {
            throw new ZNK_Claude_Err('Indica a cosa allegare: ' . implode(', ', array_keys(self::OWNERS)) . '.');
        }
        list($sec, $k) = self::OWNERS[$kind];
        $data->need($sec, true);
        $all = $data->all($sec);
        if (!isset($all[$id]) || $all[$id]['kind'] !== $k) {
            throw new ZNK_Claude_Err('Elemento non trovato (' . $kind . ' con id «' . $id . '»).');
        }
        return $all[$id];
    }

    /** Salva i byte e aggiunge l'allegato all'elemento. */
    public static function store(ZNK_Claude_Data $data, $kind, $id, $name, $mode, $bytes)
    {
        wp_raise_memory_limit('admin');
        self::owner($kind, $id, $data);
        self::check_size(strlen($bytes), $mode);
        $type = self::type_of($name);
        $size = strlen($bytes);
        if ($mode === 'artefatto') {
            $att = self::to_gallery($data->uid, $name, $type, $bytes);
        } else {
            $att = ['id' => $data->save_blob($id, ['name' => $name, 'type' => $type], $bytes), 'name' => $name, 'type' => $type, 'size' => $size];
        }
        try {
            self::link($data, $kind, $id, $att);
        } catch (Throwable $e) { // niente file orfani
            if ($mode === 'artefatto') {
                wp_delete_attachment($att['media'], true);
            } else {
                ZNK_REST::purge($data->uid, $att['id']);
            }
            throw $e;
        }
        return self::stored($att) + ['sha256' => hash('sha256', $bytes)];
    }

    private static function stored(array $att)
    {
        $o = ['id' => $att['id'], 'nome' => $att['name'], 'dimensione' => self::mb($att['size']), 'dove' => empty($att['url']) ? 'database, cifrato' : 'galleria di WordPress, NON cifrato: chi ha il link può scaricarlo'];
        if (!empty($att['url'])) {
            $o['link'] = $att['url'];
        }
        return $o;
    }

    private static function link(ZNK_Claude_Data $data, $kind, $id, array $att)
    {
        $k = self::OWNERS[$kind][1];
        $it = $data->edit($id, [$k]);
        $d = $it['d'];
        $list = isset($d->atts) && is_array($d->atts) ? $d->atts : [];
        $list = array_values(array_filter($list, function ($x) use ($att) {
            return !is_object($x) || !isset($x->id) || $x->id !== $att['id'];
        }));
        $list[] = (object) ($att + ['by' => 'claude']);
        $d->atts = $list;
        $data->save($id, $k, $d);
    }

    private static function can_gallery($uid)
    {
        if (!user_can($uid, 'upload_files')) {
            throw new ZNK_Claude_Err('Il tuo utente WordPress non può caricare file nella galleria. Usa tipo «documento» (cifrato, fino a ' . self::mb(self::MAX_DOC) . ').');
        }
    }

    private static function to_gallery($uid, $name, $type, $bytes)
    {
        self::can_gallery($uid);
        $ext = self::ext($name);
        if (!isset(self::ART[$ext])) {
            throw new ZNK_Claude_Err('Tipo di file non ammesso in galleria.');
        }
        $base = sanitize_title(pathinfo($name, PATHINFO_FILENAME));
        $base = $base !== '' ? substr(str_replace('%', '', $base), 0, 80) : 'file';
        // Il nome lo decidiamo noi (niente doppie estensioni) con 128 bit casuali: l'indirizzo non si indovina.
        $dir = wp_upload_dir();
        if (!empty($dir['error'])) {
            throw new ZNK_Claude_Err('La cartella della galleria non è scrivibile.');
        }
        $file = $base . '-' . bin2hex(random_bytes(16)) . '.' . $ext;
        $path = trailingslashit($dir['path']) . $file;
        if (@file_put_contents($path, $bytes) !== strlen($bytes)) {
            @unlink($path);
            throw new ZNK_Claude_Err('Il sito non è riuscito a scrivere il file in galleria (spazio esaurito?).');
        }
        @chmod($path, 0644);
        $mid = wp_insert_attachment([
            'post_title' => $name,
            'post_content' => 'Caricato da Claude tramite ZNoteKeeper.',
            'post_mime_type' => $type,
            'post_status' => 'private',
            'post_author' => $uid,
            'guid' => trailingslashit($dir['url']) . $file,
        ], $path, 0, true);
        if (is_wp_error($mid) || !$mid) {
            @unlink($path);
            throw new ZNK_Claude_Err('Il sito non è riuscito a registrare il file in galleria.');
        }
        return self::media_att((int) $mid, $name, $type, strlen($bytes));
    }

    private static function media_att($mid, $name, $type, $size)
    {
        $url = (string) wp_get_attachment_url($mid);
        if (strpos(home_url(), 'https:') === 0 || is_ssl()) {
            $url = set_url_scheme($url, 'https');
        }
        return ['id' => 'g' . $mid, 'name' => $name, 'type' => $type, 'size' => $size, 'url' => $url, 'media' => $mid];
    }

    /** File già in galleria (id o indirizzo): si aggiunge solo il link. */
    private static function from_gallery($uid, $ref, $name)
    {
        $mid = ctype_digit($ref) ? (int) $ref : (int) attachment_url_to_postid($ref);
        $p = $mid ? get_post($mid) : null;
        if (!$p || $p->post_type !== 'attachment' || $p->post_status === 'trash' || !user_can($uid, 'read_post', $mid)) {
            throw new ZNK_Claude_Err('File non trovato in galleria: indica l\'id o l\'indirizzo completo.');
        }
        $f = get_attached_file($mid);
        if ($name === '') {
            // Il titolo è il nome originale per i file caricati da qui; altrimenti vale il nome del file.
            $name = $f && self::ext($p->post_title) !== self::ext($f) ? wp_basename($f) : $p->post_title;
        }
        return self::media_att($mid, $name, (string) $p->post_mime_type, $f && is_file($f) ? (int) filesize($f) : 0);
    }

    // ===================== Elenco =====================

    /** Allegati di un elemento (compresi quelli arrivati per email), per le risposte a Claude. */
    public static function listed(array $d)
    {
        $out = [];
        $mail = isset($d['mail']['attachments']) && is_array($d['mail']['attachments']) ? $d['mail']['attachments'] : [];
        foreach (array_merge(isset($d['atts']) && is_array($d['atts']) ? $d['atts'] : [], $mail) as $x) {
            if (!is_array($x) || empty($x['id']) || !is_string($x['id'])) {
                continue;
            }
            $o = ['id' => $x['id'], 'nome' => isset($x['name']) ? (string) $x['name'] : 'allegato', 'tipo' => isset($x['type']) ? (string) $x['type'] : '', 'dimensione' => self::mb(isset($x['size']) ? (int) $x['size'] : 0)];
            if (!empty($x['url'])) {
                $o['link'] = (string) $x['url'];
            }
            $out[] = $o;
        }
        return $out;
    }

    /** Riga Markdown con gli allegati, o ''. */
    public static function md(array $list)
    {
        return $list ? '**Allegati** (si scaricano con allegato_scarica): ' . implode('; ', array_map(function ($x) {
            return $x['nome'] . ' (' . $x['dimensione'] . ', id `' . $x['id'] . '`' . (isset($x['link']) ? ', in galleria' : '') . ')';
        }, $list)) : '';
    }

    /** Cerca un allegato negli elementi delle sezioni leggibili. Restituisce [elemento, allegato]. */
    private static function locate($aid, ZNK_Claude_Data $data)
    {
        if ($aid !== '') {
            foreach (self::OWNERS as $o) {
                if (!$data->can($o[0])) {
                    continue;
                }
                foreach ($data->kind($o[0], $o[1]) as $it) {
                    foreach (self::listed($it['d']) as $x) {
                        if ($x['id'] === $aid) {
                            return [$it, $x];
                        }
                    }
                }
            }
        }
        throw new ZNK_Claude_Err('Allegato non trovato nelle sezioni consentite. Gli id sono nelle risposte di progetto_leggi, attivita_elenca, riunione_leggi e pagina_leggi.');
    }

    // ===================== Strumenti =====================

    public static function add($a, ZNK_Claude_Data $data, $kind, $id)
    {
        $s = function ($k, $max = 2000) use ($a) {
            return isset($a[$k]) && (is_string($a[$k]) || is_int($a[$k])) ? mb_substr(trim((string) $a[$k]), 0, $max) : '';
        };
        $it = self::owner($kind, $id, $data);
        $where = ['tipo' => $kind, 'id' => $id, 'titolo' => isset($it['d']['title']) ? $it['d']['title'] : (isset($it['d']['t']) ? $it['d']['t'] : '')];
        $gal = $s('file_galleria', 1000);
        if ($gal !== '') {
            $att = self::from_gallery($data->uid, $gal, $s('nome', 300) !== '' ? self::clean_name($s('nome', 300)) : '');
            self::link($data, $kind, $id, $att);
            return ['allegato' => self::stored($att), 'a' => $where];
        }
        $name = self::clean_name($s('nome', 300));
        $mode = self::mode($name, $s('tipo', 20));
        $bytes = null;
        if (isset($a['testo']) && is_string($a['testo']) && $a['testo'] !== '') {
            if ($mode === 'artefatto') {
                throw new ZNK_Claude_Err('Un archivio non si può scrivere come testo: usa «contenuto_base64» o l\'indirizzo di caricamento.');
            }
            $bytes = $a['testo'];
        } elseif (isset($a['contenuto_base64']) && is_string($a['contenuto_base64']) && $a['contenuto_base64'] !== '') {
            $bytes = base64_decode((string) preg_replace('/\s+/', '', preg_replace('/^data:[^,]{0,200},/', '', $a['contenuto_base64'])), true);
            if ($bytes === false) {
                throw new ZNK_Claude_Err('«contenuto_base64» non è base64 valido.');
            }
        }
        if ($bytes !== null) {
            return ['allegato' => self::store($data, $kind, $id, $name, $mode, $bytes), 'a' => $where];
        }
        // Nessun contenuto: indirizzo temporaneo per inviare il file.
        if ($mode === 'artefatto') {
            self::can_gallery($data->uid);
        } else {
            self::check_room(1);
        }
        $tok = ZNK_Claude::ticket('u', $data, ['kind' => $kind, 'id' => $id, 'name' => $name, 'mode' => $mode], self::TTL);
        $url = rest_url(ZNK_REST::NS . '/claude/upload');
        return [
            'stato' => 'Il file NON è ancora allegato: invialo adesso con il comando.',
            'comando' => "curl -sS -X POST -H '" . self::HEADER . ': ' . $tok . "' -H 'Content-Type: application/octet-stream' --data-binary @'PERCORSO_DEL_FILE' '" . $url . "'",
            'valido_minuti' => self::TTL / 60,
            'massimo' => self::mb(self::max($mode)),
            'destinazione' => $mode === 'artefatto' ? 'galleria di WordPress (NON cifrato, link negli allegati)' : 'database, cifrato',
            'a' => $where,
            'se_la_rete_e_bloccata' => 'Se la shell non raggiunge ' . wp_parse_url($url, PHP_URL_HOST) . ', di\' all\'utente di aggiungere quel dominio a quelli consentiti per l\'esecuzione di codice nelle impostazioni di Claude. Per file piccoli puoi richiamare questo strumento con «testo» o «contenuto_base64».',
        ];
    }

    public static function get($a, ZNK_Claude_Data $data)
    {
        list($it, $x) = self::locate(isset($a['id']) && is_string($a['id']) ? trim($a['id']) : '', $data);
        $o = ['allegato' => ['id' => $x['id'], 'nome' => $x['nome'], 'tipo' => $x['tipo'], 'dimensione' => $x['dimensione']]];
        if (isset($x['link'])) {
            return $o + ['link' => $x['link'], 'nota' => 'File in galleria: il link è diretto e non scade.'];
        }
        $tok = ZNK_Claude::ticket('d', $data, ['att' => $x['id']], self::TTL);
        $o['link'] = rest_url(ZNK_REST::NS . '/claude/download/' . $tok);
        $o['valido_minuti'] = self::TTL / 60;
        $o['nota'] = 'Link temporaneo al file decifrato: scaricalo con curl -sS -o NOME \'LINK\', oppure dallo all\'utente da aprire nel browser. Chi ha il link può scaricarlo finché è valido.';
        if (empty($a['contenuto'])) {
            return $o;
        }
        $b = $data->read_blob($x['id'], $it['id']);
        $n = strlen($b['bytes']);
        if ($n <= self::INLINE_TEXT && strpos($b['bytes'], "\0") === false && mb_check_encoding($b['bytes'], 'UTF-8')) {
            $o['contenuto'] = $b['bytes'];
        } elseif ($n <= self::INLINE_IMG && in_array($x['tipo'], ['image/png', 'image/jpeg', 'image/gif', 'image/webp'], true)) {
            $o['_image'] = ['type' => 'image', 'data' => base64_encode($b['bytes']), 'mimeType' => $x['tipo']];
        } else {
            $o['contenuto_non_incluso'] = 'File binario o troppo grande: scaricalo dal link.';
        }
        return $o;
    }

    // ===================== Rotte =====================

    private static function fail($msg, $status)
    {
        $r = new WP_REST_Response(['ok' => false, 'errore' => $msg], $status);
        $r->header('Cache-Control', 'no-store');
        return $r;
    }

    public static function r_upload($req)
    {
        $tok = (string) $req->get_header(self::HEADER);
        $t = ZNK_Claude::ticket_open('u', $tok);
        if (!$t) {
            return self::fail('Indirizzo di caricamento scaduto o già usato: richiama allegato_aggiungi.', 403);
        }
        $p = $t['p'];
        try {
            $bytes = (string) $req->get_body();
            $len = isset($_SERVER['CONTENT_LENGTH']) ? (int) $_SERVER['CONTENT_LENGTH'] : 0;
            if ($len > self::max($p['mode'])) {
                self::check_size($len, $p['mode']);
            }
            if ($len > 0 && strlen($bytes) !== $len) {
                throw new ZNK_Claude_Err('Il file è arrivato incompleto (' . strlen($bytes) . ' byte su ' . $len . '): invialo come corpo della richiesta con --data-binary. Se è grande, il limite del server è post_max_size = ' . ini_get('post_max_size') . '.');
            }
            // Un biglietto, un file: si consuma prima di salvare e si restituisce se il salvataggio non riesce.
            if (!ZNK_Claude::ticket_claim($t['row'])) {
                return self::fail('Caricamento già in corso o già usato, oppure il database non accetta scritture.', 409);
            }
            try {
                $att = self::store($t['data'], $p['kind'], $p['id'], $p['name'], $p['mode'], $bytes);
            } catch (Throwable $e) {
                ZNK_Claude::ticket_release($t['row']);
                throw $e;
            }
            ZNK_Claude::ticket_drop($t['row']);
            $r = new WP_REST_Response(['ok' => true, 'allegato' => $att], 200);
            $r->header('Cache-Control', 'no-store');
            return $r;
        } catch (ZNK_Claude_Err $e) {
            return self::fail($e->getMessage(), 422);
        } catch (Throwable $e) {
            return self::fail('Errore interno di ZNoteKeeper.', 500);
        }
    }

    public static function r_download($req)
    {
        $t = ZNK_Claude::ticket_open('d', (string) $req['t']);
        if (!$t) {
            return self::fail('Link scaduto: chiedi a Claude di prepararne un altro.', 403);
        }
        try {
            wp_raise_memory_limit('admin');
            list($it, $x) = self::locate($t['p']['att'], $t['data']);
            $b = $t['data']->read_blob($x['id'], $it['id']);
        } catch (ZNK_Claude_Err $e) {
            return self::fail($e->getMessage(), 404);
        }
        while (ob_get_level()) {
            ob_end_clean();
        }
        $ascii = preg_replace('/[^A-Za-z0-9._-]+/', '_', remove_accents($x['nome']));
        status_header(200);
        nocache_headers();
        header('Cache-Control: no-store, private');
        // Sempre scaricato, mai aperto come pagina del sito.
        header('Content-Type: application/octet-stream');
        header('Content-Disposition: attachment; filename="' . $ascii . "\"; filename*=UTF-8''" . rawurlencode($x['nome']));
        header('X-Content-Type-Options: nosniff');
        header('Content-Security-Policy: sandbox');
        header('Referrer-Policy: no-referrer');
        header('X-Robots-Tag: noindex');
        header('Content-Length: ' . strlen($b['bytes']));
        echo $b['bytes']; // phpcs:ignore
        exit;
    }
}
