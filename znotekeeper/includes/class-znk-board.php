<?php
if (!defined('ABSPATH')) {
    exit;
}

/**
 * Bacheche per monitor (3.29.0, più di una per utente dalla 3.32.0), si aprono con un PIN di 8 cifre.
 *
 * /znotekeeper/bacheca/ è l'indirizzo unico per tutti i monitor: mostra un QR code; dal telefono
 * (/znotekeeper/bacheca/collega) si sceglie la bacheca e si scrive il PIN. /znotekeeper/bacheca/<codice>
 * apre una bacheca precisa, con il PIN scritto sul monitor.
 *
 * Il PIN non apre lo spazio dell'utente: apre solo una copia con i dati mostrati in bacheca.
 * - L'app del proprietario prepara la copia e la cifra con una chiave casuale K (AES-256-GCM).
 * - K è chiusa con una chiave ricavata dal PIN (PBKDF2 nel browser) e una seconda volta con la
 *   chiave del sito, che dipende dai salt di wp-config.php: la sola copia del database non basta
 *   per provare i PIN uno a uno.
 * - Il PIN non arriva mai al sito: arriva un valore ricavato dal PIN, di cui si conserva l'impronta.
 * - Tentativi limitati per bacheca, con attese crescenti. Il monitor riconosciuto riceve un gettone
 *   che smette di valere quando il PIN scade, viene cambiato o la bacheca viene spenta.
 * - QR code: il monitor crea una coppia di chiavi usa e getta e nel QR mette codice e impronta della
 *   chiave pubblica. Il telefono apre K con il PIN e la chiude per quella chiave: il sito fa solo da
 *   tramite e non vede né il PIN né K.
 * - Il nome sta in chiaro sul sito solo se la bacheca è nell'elenco del telefono; altrimenti è vuoto.
 */
class ZNK_Board
{
    const DB_VERSION = '2';
    const MAX_DATA = 2097152; // 2 MB di copia cifrata
    const MAX_DAYS = 3650;
    const TRIES = 5; // errori prima di ogni attesa
    const CODE = '[a-z2-9]{8}';
    const MAX_BOARDS = 12;   // per utente
    const PAIR_TTL = 600;    // secondi di validità di un QR code
    const MAX_PAIRS = 300;   // QR code in attesa su tutto il sito

    private static function t($n)
    {
        return ZNK_DB::t($n);
    }

    public static function init()
    {
        if (get_option('znk_board_db') !== self::DB_VERSION) {
            self::install();
        }
        add_action('rest_api_init', [__CLASS__, 'routes']);
        add_action('init', [__CLASS__, 'add_rewrites']);
        add_action('template_redirect', [__CLASS__, 'dispatch'], 0);
        add_action('znk_daily', [__CLASS__, 'clean']);
    }

    public static function install()
    {
        global $wpdb;
        require_once ABSPATH . 'wp-admin/includes/upgrade.php';
        $c = $wpdb->get_charset_collate();
        $b = self::t('boards');
        $s = self::t('board_sessions');
        $q = self::t('board_pairs');
        $old = get_option('znk_board_db');
        if ($old === '1') {
            $wpdb->query("ALTER TABLE $b DROP INDEX user_id"); // era unico: una sola bacheca per utente
        }
        dbDelta("CREATE TABLE $b (
  bid VARCHAR(16) NOT NULL,
  user_id BIGINT UNSIGNED NOT NULL,
  name VARCHAR(80) NOT NULL DEFAULT '',
  pin_auth CHAR(64) NOT NULL,
  kwrap TEXT NOT NULL,
  khash CHAR(64) NOT NULL,
  days INT NOT NULL DEFAULT 30,
  exp_at DATETIME NOT NULL,
  fails INT NOT NULL DEFAULT 0,
  lock_until DATETIME NULL,
  ver BIGINT UNSIGNED NOT NULL DEFAULT 0,
  h VARCHAR(64) NOT NULL DEFAULT '',
  data LONGTEXT NULL,
  checked_at DATETIME NULL,
  created_at DATETIME NOT NULL,
  PRIMARY KEY  (bid),
  KEY user_id (user_id)
) $c;");
        dbDelta("CREATE TABLE $s (
  token_hash CHAR(64) NOT NULL,
  bid VARCHAR(16) NOT NULL,
  name VARCHAR(80) NOT NULL DEFAULT '',
  created_at DATETIME NOT NULL,
  last_seen DATETIME NOT NULL,
  PRIMARY KEY  (token_hash),
  KEY bid (bid)
) $c;");
        dbDelta("CREATE TABLE $q (
  code VARCHAR(16) NOT NULL,
  secret_hash CHAR(64) NOT NULL,
  pub VARCHAR(200) NOT NULL,
  seen TINYINT NOT NULL DEFAULT 0,
  bid VARCHAR(16) NOT NULL DEFAULT '',
  grant_hash CHAR(64) NOT NULL DEFAULT '',
  name VARCHAR(80) NOT NULL DEFAULT '',
  box TEXT NULL,
  exp_at DATETIME NOT NULL,
  PRIMARY KEY  (code),
  KEY exp_at (exp_at)
) $c;");
        if ($old === '1') {
            // La bacheca che c'era già compare subito nell'elenco del telefono, con un nome neutro.
            $wpdb->query("UPDATE $b SET name = 'Bacheca' WHERE name = ''");
        }
        update_option('znk_board_db', self::DB_VERSION);
    }

    public static function drop()
    {
        global $wpdb;
        $wpdb->query('DROP TABLE IF EXISTS ' . self::t('board_pairs'));
        $wpdb->query('DROP TABLE IF EXISTS ' . self::t('board_sessions'));
        $wpdb->query('DROP TABLE IF EXISTS ' . self::t('boards'));
        delete_option('znk_board_db');
    }

    public static function delete_user($uid)
    {
        foreach (self::all_of((int) $uid) as $b) {
            self::delete_board($b->bid);
        }
    }

    private static function delete_board($bid)
    {
        global $wpdb;
        $wpdb->delete(self::t('board_sessions'), ['bid' => $bid]);
        $wpdb->delete(self::t('boards'), ['bid' => $bid]);
    }

    /** Una volta al giorno: a PIN scaduto la copia dei dati e i monitor collegati spariscono dal sito. */
    public static function clean()
    {
        global $wpdb;
        $rows = $wpdb->get_results($wpdb->prepare('SELECT * FROM ' . self::t('boards') . ' WHERE exp_at <= %s', ZNK_DB::now()));
        foreach ($rows as $b) {
            self::expire($b);
        }
        $wpdb->query($wpdb->prepare('DELETE FROM ' . self::t('board_pairs') . ' WHERE exp_at <= %s', ZNK_DB::now()));
    }

    // ===================== Pagina =====================

    public static function add_rewrites()
    {
        add_rewrite_rule('^znotekeeper/bacheca(?:/(' . self::CODE . '|collega))?/?$', 'index.php?znk=board&znkb=$matches[1]', 'top');
        add_filter('query_vars', function ($v) {
            $v[] = 'znkb';
            return $v;
        });
    }

    public static function page_url($bid = '')
    {
        if (ZNK_App::pretty()) {
            return home_url('/znotekeeper/bacheca/' . $bid);
        }
        return add_query_arg($bid !== '' ? ['znk' => 'board', 'znkb' => $bid] : ['znk' => 'board'], home_url('/'));
    }

    public static function dispatch()
    {
        if (get_query_var('znk') !== 'board') {
            return;
        }
        nocache_headers();
        $site = wp_specialchars_decode(get_bloginfo('name'), ENT_QUOTES);
        $bid = (string) get_query_var('znkb');
        $phone = $bid === 'collega';
        $bid = preg_match('/^' . self::CODE . '$/', $bid) ? $bid : '';
        if (isset($_GET['manifest'])) {
            self::manifest($bid);
        }
        $u = function ($rel) {
            return ZNK_URL . 'app/' . $rel . '?v=' . ZNK_VERSION;
        };
        // I moduli importati da board-view.js prendono la versione nell'indirizzo: dopo un aggiornamento
        // del plugin il monitor, che si ricarica da solo, non riusa file vecchi dalla cache.
        $base = (string) wp_parse_url(ZNK_URL, PHP_URL_PATH);
        $imports = [];
        foreach ($phone ? ['boardkey', 'crypto'] : ['icons', 'ui', 'md', 'boardkey', 'crypto'] as $m) {
            $imports[$base . 'app/js/' . $m . '.js'] = $base . 'app/js/' . $m . '.js?v=' . ZNK_VERSION;
        }
        $map = wp_json_encode(['imports' => $imports], JSON_UNESCAPED_SLASHES);
        $mh = base64_encode(hash('sha256', $map, true));
        header('Content-Type: text/html; charset=utf-8');
        header('X-Content-Type-Options: nosniff');
        header('Referrer-Policy: no-referrer');
        header('X-Frame-Options: DENY');
        header('X-Robots-Tag: noindex, nofollow');
        header('Permissions-Policy: camera=(), microphone=(), geolocation=()');
        header("Content-Security-Policy: default-src 'self'; script-src 'self' 'sha256-" . $mh . "'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
        $cfg = [
            'rest' => esc_url_raw(rest_url('znk/v1/')),
            'site' => $site,
            'version' => ZNK_VERSION,
            'bid' => $bid,
            'link' => self::page_url('collega'),
            'generic' => self::page_url(),
            'app' => ZNK_App::url(''),
        ];
        $style = ZNK_Style::app_css();
        echo '<!doctype html><html lang="it"><head><meta charset="utf-8">';
        echo '<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">';
        if (!$phone) {
            // Dalla schermata Home (iPad, tablet, PC) si apre a schermo intero, senza le barre del browser.
            echo '<meta name="apple-mobile-web-app-capable" content="yes"><meta name="mobile-web-app-capable" content="yes">';
            echo '<meta name="apple-mobile-web-app-title" content="Bacheca"><meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">';
            echo '<link rel="manifest" href="' . esc_url(add_query_arg('manifest', '1', self::page_url($bid))) . '">';
        }
        echo '<link rel="apple-touch-icon" href="' . esc_url($u('icons/apple-touch-icon.png')) . '">';
        echo '<meta name="robots" content="noindex,nofollow"><meta name="referrer" content="no-referrer">';
        echo '<title>' . ($phone ? 'Collega un monitor' : 'Bacheca') . ' · ' . esc_html($site) . '</title>';
        echo '<link rel="icon" href="' . esc_url($u('icons/favicon.svg')) . '" type="image/svg+xml">';
        echo '<link rel="stylesheet" href="' . esc_url($u('app.css')) . '">';
        echo '<link rel="stylesheet" href="' . esc_url($u($phone ? 'board/link.css' : 'board/board.css')) . '">';
        if ($style !== '') {
            echo '<style id="znk-style">' . str_replace('</', '<\\/', $style) . '</style>';
        }
        echo '<script type="importmap">' . $map . '</script>';
        echo '<script type="application/json" id="znk-config">' . wp_json_encode($cfg, JSON_HEX_TAG | JSON_HEX_AMP) . '</script>';
        echo '</head><body class="' . ($phone ? 'blink' : 'wallboard') . '"><div id="board"><div class="boot"><div class="logo">ZN</div><p>' . ($phone ? 'Cerco il monitor…' : 'Apro la bacheca…') . '</p></div></div>';
        echo '<noscript><p style="padding:20px">Per aprire la bacheca serve JavaScript attivo.</p></noscript>';
        foreach ($phone ? [] : ['vendor/marked.umd.js', 'vendor/purify.min.js', 'vendor/turndown.browser.umd.js', 'vendor/turndown-plugin-gfm.js', 'vendor/qrcode.js'] as $v) {
            echo '<script src="' . esc_url($u($v)) . '"></script>';
        }
        echo '<script type="module" src="' . esc_url($u($phone ? 'board/board-link.js' : 'board/board-view.js')) . '"></script>';
        echo '</body></html>';
        exit;
    }

    /** Icona sulla schermata Home: riapre proprio questa bacheca. */
    private static function manifest($bid)
    {
        $url = self::page_url($bid);
        $icon = function ($file, $size, $purpose) {
            return ['src' => ZNK_URL . 'app/icons/' . $file . '?v=' . ZNK_VERSION, 'sizes' => $size . 'x' . $size, 'type' => 'image/png', 'purpose' => $purpose];
        };
        header('Content-Type: application/manifest+json; charset=utf-8');
        header('X-Content-Type-Options: nosniff');
        echo wp_json_encode([
            'id' => $url,
            'name' => 'Bacheca',
            'short_name' => 'Bacheca',
            'lang' => 'it',
            'start_url' => $url,
            'scope' => $url,
            'display' => 'standalone',
            'display_override' => ['fullscreen', 'standalone'],
            'icons' => [$icon('icon-192.png', 192, 'any'), $icon('icon-512.png', 512, 'any'), $icon('maskable-192.png', 192, 'maskable'), $icon('maskable-512.png', 512, 'maskable')],
        ], JSON_UNESCAPED_SLASHES);
        exit;
    }

    // ===================== API =====================

    public static function routes()
    {
        $ns = ZNK_REST::NS;
        $c = __CLASS__;
        $pub = function () {
            return true;
        };
        // proprietario: sessione dell'app sbloccata
        $own = [
            ['/board', 'GET', 'o_info'],
            ['/board', 'POST', 'o_pin'],
            ['/board', 'DELETE', 'o_delete'],
            ['/board/days', 'POST', 'o_days'],
            ['/board/kick', 'POST', 'o_kick'],
            ['/board/name', 'POST', 'o_name'],
            ['/board/data', 'POST', 'o_data'],
        ];
        foreach ($own as $r) {
            register_rest_route($ns, $r[0], [
                'methods' => $r[1],
                'permission_callback' => $pub, // il controllo vero è la sessione dell'app sbloccata
                'callback' => function ($req) use ($c, $r) {
                    $ctx = ZNK_Auth::session_from_request($req);
                    if (is_wp_error($ctx)) {
                        return $ctx;
                    }
                    if (!empty($ctx['device']->scope)) {
                        return self::err('znk_scope', 'Questo collegamento vale solo per il widget o per l\'estensione.', 403);
                    }
                    return call_user_func([$c, $r[2]], self::body($req), (int) $ctx['user']->user_id);
                },
            ]);
        }
        // monitor: codice + PIN, poi gettone; pair/*: collegamento con il QR code (monitor: new e poll, telefono: gli altri)
        foreach (['open', 'data', 'list', 'pair/new', 'pair/poll', 'pair/info', 'pair/open', 'pair/done'] as $w) {
            register_rest_route($ns, '/wall/' . $w, ['methods' => 'POST', 'permission_callback' => $pub, 'callback' => [$c, 'w_' . str_replace('/', '_', $w)]]);
        }
    }

    private static function err($code, $msg, $status = 400, $extra = [])
    {
        return new WP_Error($code, $msg, ['status' => $status] + $extra);
    }

    private static function body($req)
    {
        $p = $req->get_json_params();
        return is_array($p) ? $p : [];
    }

    private static function hex64($v)
    {
        return is_string($v) && preg_match('/^[a-f0-9]{64}$/', $v);
    }

    private static function sealed($v, $max)
    {
        return is_string($v) && strlen($v) <= $max && preg_match('/^b1\.[A-Za-z0-9+\/]+=*$/', $v);
    }

    private static function by_id($bid)
    {
        global $wpdb;
        return $wpdb->get_row($wpdb->prepare('SELECT * FROM ' . self::t('boards') . ' WHERE bid = %s', $bid));
    }

    private static function all_of($uid)
    {
        global $wpdb;
        return $wpdb->get_results($wpdb->prepare('SELECT * FROM ' . self::t('boards') . ' WHERE user_id = %d ORDER BY created_at, bid', $uid));
    }

    /** La bacheca indicata, se è dell'utente. Senza codice (app aperta da prima della 3.32.0): l'unica che ha. */
    private static function mine($p, $uid)
    {
        $bid = $p['bid'] ?? '';
        if (is_string($bid) && $bid !== '') {
            $b = self::by_id($bid);
            return $b && (int) $b->user_id === $uid ? $b : null;
        }
        $all = self::all_of($uid);
        return count($all) === 1 ? $all[0] : null;
    }

    private static function name($v)
    {
        $n = is_string($v) ? trim(preg_replace('/\s+/u', ' ', sanitize_text_field($v))) : '';
        return mb_substr($n, 0, 60);
    }

    private static function ts($dt)
    {
        return $dt ? strtotime($dt . ' UTC') : 0;
    }

    private static function expired($b)
    {
        return self::ts($b->exp_at) <= time();
    }

    private static function expire($b)
    {
        global $wpdb;
        $wpdb->delete(self::t('board_sessions'), ['bid' => $b->bid]);
        if ($b->data !== null) {
            $wpdb->update(self::t('boards'), ['data' => null, 'h' => ''], ['bid' => $b->bid]);
        }
    }

    private static function pin_mac($bid, $auth)
    {
        return hash_hmac('sha256', $auth, ZNK_Secret::key_for('board-pin|' . $bid));
    }

    private static function wrap_key($bid)
    {
        return ZNK_Secret::key_for('board-wrap|' . $bid);
    }

    private static function days($v)
    {
        $d = is_numeric($v) ? (int) $v : 0;
        return $d >= 1 && $d <= self::MAX_DAYS ? $d : 0;
    }

    private static function exp_from_now($days)
    {
        return gmdate('Y-m-d H:i:s', time() + $days * DAY_IN_SECONDS);
    }

    private static function info($b)
    {
        global $wpdb;
        if (!$b) {
            return ['on' => false, 'url' => self::page_url()];
        }
        $s = $wpdb->get_results($wpdb->prepare('SELECT token_hash, name, last_seen FROM ' . self::t('board_sessions') . ' WHERE bid = %s ORDER BY created_at, token_hash', $b->bid));
        $seen = $s ? max(array_column($s, 'last_seen')) : null;
        return [
            'on' => true,
            'bid' => $b->bid,
            'name' => $b->name,
            'url' => self::page_url($b->bid),
            'days' => (int) $b->days,
            'exp_at' => $b->exp_at . 'Z',
            'expired' => self::expired($b),
            'monitors' => count($s),
            'screens' => array_map(function ($x) {
                return ['id' => substr($x->token_hash, 0, 16), 'name' => $x->name, 'seen' => $x->last_seen . 'Z'];
            }, $s),
            'last_seen' => $seen ? $seen . 'Z' : null,
            'checked_at' => $b->checked_at ? $b->checked_at . 'Z' : null,
        ];
    }

    // ---------- proprietario ----------

    public static function o_info($p, $uid)
    {
        $all = self::all_of($uid);
        return ['boards' => array_map([__CLASS__, 'info'], $all), 'generic' => self::page_url()] + self::info($all ? $all[0] : null);
    }

    /** Accende una bacheca o cambia il PIN: chiave nuova, monitor scollegati, copia da rifare. */
    public static function o_pin($p, $uid)
    {
        global $wpdb;
        $bid = $p['bid'] ?? '';
        $days = self::days($p['days'] ?? 0);
        if (!is_string($bid) || !preg_match('/^' . self::CODE . '$/', $bid) || !self::hex64($p['auth'] ?? '') || !self::hex64($p['khash'] ?? '') || !self::sealed($p['kwrap'] ?? '', 500)) {
            return self::err('znk_bad', 'Dati della bacheca non validi.');
        }
        if (!$days) {
            return self::err('znk_bad', 'La scadenza va da 1 a ' . self::MAX_DAYS . ' giorni.');
        }
        $cur = self::by_id($bid);
        if ($cur && (int) $cur->user_id !== $uid) {
            return self::err('znk_board_taken', 'Codice già usato: riprova.', 409);
        }
        if (!$cur && count(self::all_of($uid)) >= self::MAX_BOARDS) {
            return self::err('znk_board_max', 'Hai già ' . self::MAX_BOARDS . ' bacheche: eliminane una per crearne un\'altra.', 409);
        }
        $row = [
            'pin_auth' => self::pin_mac($bid, $p['auth']),
            'kwrap' => ZNK_Secret::encrypt($p['kwrap'], self::wrap_key($bid)),
            'khash' => $p['khash'],
            'days' => $days,
            'exp_at' => self::exp_from_now($days),
            'fails' => 0,
            'lock_until' => null,
            'h' => '',
            'data' => null,
            'checked_at' => null,
        ];
        if ($cur) {
            $wpdb->delete(self::t('board_sessions'), ['bid' => $bid]);
            $ok = $wpdb->update(self::t('boards'), $row, ['bid' => $bid]);
        } else {
            $ok = $wpdb->insert(self::t('boards'), $row + ['bid' => $bid, 'user_id' => $uid, 'name' => self::name($p['name'] ?? ''), 'created_at' => ZNK_DB::now()]);
        }
        if ($ok === false) {
            return self::err('znk_db', 'Il sito non è riuscito a salvare la bacheca: riprova più tardi.', 503);
        }
        return self::info(self::by_id($bid));
    }

    /** Nuova scadenza, contata da adesso; il PIN resta lo stesso. */
    public static function o_days($p, $uid)
    {
        global $wpdb;
        $b = self::mine($p, $uid);
        if (!$b) {
            return self::err('znk_not_found', 'La bacheca è spenta.', 404);
        }
        $days = self::days($p['days'] ?? 0);
        if (!$days) {
            return self::err('znk_bad', 'La scadenza va da 1 a ' . self::MAX_DAYS . ' giorni.');
        }
        if (self::expired($b)) {
            self::expire($b); // un PIN scaduto e poi rinnovato va comunque riscritto sul monitor
        }
        $wpdb->update(self::t('boards'), ['days' => $days, 'exp_at' => self::exp_from_now($days)], ['bid' => $b->bid]);
        return self::info(self::by_id($b->bid));
    }

    public static function o_kick($p, $uid)
    {
        global $wpdb;
        $b = self::mine($p, $uid);
        $id = $p['screen'] ?? '';
        if ($b && is_string($id) && preg_match('/^[a-f0-9]{16}$/', $id)) {
            $wpdb->query($wpdb->prepare('DELETE FROM ' . self::t('board_sessions') . ' WHERE bid = %s AND token_hash LIKE %s', $b->bid, $id . '%'));
        } elseif ($b) {
            $wpdb->delete(self::t('board_sessions'), ['bid' => $b->bid]);
        }
        return self::info($b);
    }

    /** Nome nell'elenco del telefono; vuoto = la bacheca non compare. */
    public static function o_name($p, $uid)
    {
        global $wpdb;
        $b = self::mine($p, $uid);
        if (!$b) {
            return self::err('znk_not_found', 'La bacheca è spenta.', 404);
        }
        $wpdb->update(self::t('boards'), ['name' => self::name($p['name'] ?? '')], ['bid' => $b->bid]);
        return self::info(self::by_id($b->bid));
    }

    public static function o_delete($p, $uid)
    {
        $b = self::mine($p, $uid);
        if ($b) {
            self::delete_board($b->bid);
        }
        return self::info(null);
    }

    /** L'app del proprietario manda la copia aggiornata (o conferma che è ancora quella giusta). */
    public static function o_data($p, $uid)
    {
        global $wpdb;
        $b = self::mine($p, $uid);
        if (!$b) {
            return self::err('znk_not_found', 'La bacheca è spenta.', 404);
        }
        if (!self::hex64($p['khash'] ?? '') || !hash_equals($b->khash, $p['khash'])) {
            return self::err('znk_board_key', 'Il PIN della bacheca è stato cambiato da un altro dispositivo.', 409);
        }
        if (self::expired($b)) {
            self::expire($b);
            return ['expired' => true];
        }
        $h = $p['h'] ?? '';
        if (!self::hex64($h) || !self::sealed($p['data'] ?? '', self::MAX_DATA)) {
            return self::err('znk_bad', 'Copia della bacheca non valida o troppo grande.');
        }
        $row = ['checked_at' => ZNK_DB::now()];
        if ($b->data === null || !hash_equals($b->h, $h)) {
            $row += ['h' => $h, 'data' => $p['data'], 'ver' => (int) $b->ver + 1];
        }
        if ($wpdb->update(self::t('boards'), $row, ['bid' => $b->bid]) === false) {
            return self::err('znk_db', 'Copia della bacheca non salvata.', 503);
        }
        return ['ok' => true];
    }

    // ---------- monitor ----------

    /** Controlla il PIN contando i tentativi: restituisce la chiave chiusa oppure l'errore da mostrare. */
    private static function check_pin($p)
    {
        global $wpdb;
        $bid = $p['bid'] ?? '';
        $auth = $p['auth'] ?? '';
        if (!is_string($bid) || !preg_match('/^' . self::CODE . '$/', $bid) || !self::hex64($auth)) {
            return self::err('znk_board_bad', 'Codice o PIN non valido.', 400);
        }
        $b = self::by_id($bid);
        if (!$b || !ZNK_Users::is_enabled((int) $b->user_id)) {
            return self::err('znk_board_none', 'Nessuna bacheca a questo indirizzo: controlla il codice in Impostazioni.', 404);
        }
        if (self::expired($b)) {
            self::expire($b);
            return self::err('znk_board_expired', 'Il PIN è scaduto: rinnovalo in ZNoteKeeper, Impostazioni › Bacheche.', 403);
        }
        // Il tentativo si conta prima di controllare il PIN: richieste in parallelo non lo aggirano.
        $t = self::t('boards');
        $now = ZNK_DB::now();
        $got = $wpdb->query($wpdb->prepare("UPDATE $t SET fails = LAST_INSERT_ID(fails + 1), lock_until = NULL WHERE bid = %s AND (lock_until IS NULL OR lock_until <= %s)", $bid, $now));
        if (!$got) {
            $b = self::by_id($bid);
            $wait = max(1, (int) ceil((self::ts($b ? $b->lock_until : null) - time()) / 60));
            return self::err('znk_board_wait', "Troppi PIN sbagliati: riprova tra $wait min.", 429);
        }
        $fails = (int) $wpdb->get_var('SELECT LAST_INSERT_ID()');
        if ($fails % self::TRIES === 0) {
            // 15 minuti, poi un'ora, poi sei ore per volta
            $n = $fails / self::TRIES;
            $min = $n <= 1 ? 15 : ($n <= 3 ? 60 : 360);
            $wpdb->update($t, ['lock_until' => gmdate('Y-m-d H:i:s', time() + $min * 60)], ['bid' => $bid]);
        }
        if (!hash_equals($b->pin_auth, self::pin_mac($bid, $auth))) {
            $left = (self::TRIES - $fails % self::TRIES) % self::TRIES;
            return self::err('znk_board_pin', $left ? 'PIN sbagliato. Tentativi rimasti: ' . $left . '.' : 'PIN sbagliato. Troppi errori: ora bisogna aspettare.', 403);
        }
        $wrap = ZNK_Secret::decrypt($b->kwrap, self::wrap_key($bid));
        if ($wrap === false) {
            return self::err('znk_board_key', 'La bacheca va riattivata: in Impostazioni › Bacheche cambia il PIN.', 409);
        }
        $wpdb->update($t, ['fails' => 0, 'lock_until' => null], ['bid' => $bid]);
        return $wrap;
    }

    /** Collega un monitor: restituisce il suo gettone, o null se il database non scrive. */
    private static function new_session($bid, $name = '')
    {
        global $wpdb;
        $now = ZNK_DB::now();
        $tok = ZNK_Secret::token();
        $ok = $wpdb->insert(self::t('board_sessions'), ['token_hash' => ZNK_Secret::hash($tok), 'bid' => $bid, 'name' => $name, 'created_at' => $now, 'last_seen' => $now]);
        return $ok ? $tok : null;
    }

    public static function w_open($req)
    {
        $p = self::body($req);
        $wrap = self::check_pin($p);
        if (is_wp_error($wrap)) {
            return $wrap;
        }
        $tok = self::new_session($p['bid']);
        return $tok ? ['token' => $tok, 'kwrap' => $wrap] : self::err('znk_db', 'Il sito non riesce a collegare il monitor: riprova più tardi.', 503);
    }

    // ---------- collegamento con il QR code ----------

    /** Bacheche che il proprietario ha messo in elenco. */
    private static function listed()
    {
        global $wpdb;
        $rows = $wpdb->get_results('SELECT * FROM ' . self::t('boards') . " WHERE name <> '' ORDER BY name, bid LIMIT 200");
        $out = [];
        foreach ($rows as $b) {
            if (ZNK_Users::is_enabled((int) $b->user_id)) {
                $out[] = ['bid' => $b->bid, 'name' => $b->name, 'expired' => self::expired($b)];
            }
        }
        return $out;
    }

    public static function w_list($req)
    {
        return ['boards' => self::listed()];
    }

    private static function pair_of($p)
    {
        global $wpdb;
        $code = $p['code'] ?? '';
        if (!is_string($code) || !preg_match('/^' . self::CODE . '$/', $code)) {
            return null;
        }
        return $wpdb->get_row($wpdb->prepare('SELECT * FROM ' . self::t('board_pairs') . ' WHERE code = %s AND exp_at > %s', $code, ZNK_DB::now()));
    }

    private static function pair_gone()
    {
        return self::err('znk_pair_gone', 'Questo QR code non vale più: inquadra quello che c\'è adesso sul monitor.', 410);
    }

    /** Il monitor chiede un QR code nuovo e dà la sua chiave pubblica (P-256, 65 byte in base64). */
    public static function w_pair_new($req)
    {
        global $wpdb;
        $p = self::body($req);
        $pub = $p['pub'] ?? '';
        if (!is_string($pub) || !preg_match('/^[A-Za-z0-9+\/]{87}=$/', $pub)) {
            return self::err('znk_bad', 'Richiesta non valida.');
        }
        $t = self::t('board_pairs');
        $wpdb->query($wpdb->prepare("DELETE FROM $t WHERE exp_at <= %s", ZNK_DB::now()));
        // Lo stesso monitor che cambia QR code libera quello di prima.
        $old = self::pair_of(['code' => $p['old'] ?? '']);
        if ($old && is_string($p['secret'] ?? null) && hash_equals($old->secret_hash, ZNK_Secret::hash($p['secret']))) {
            $wpdb->delete($t, ['code' => $old->code]);
        }
        if ((int) $wpdb->get_var("SELECT COUNT(*) FROM $t") >= self::MAX_PAIRS) {
            return self::err('znk_pair_busy', 'Troppi monitor in attesa: riprovo tra poco.', 429);
        }
        $abc = 'abcdefghjkmnpqrstuvwxyz23456789';
        $code = '';
        for ($i = 0; $i < 8; $i++) {
            $code .= $abc[random_int(0, strlen($abc) - 1)];
        }
        $secret = ZNK_Secret::token();
        $ok = $wpdb->insert($t, ['code' => $code, 'secret_hash' => ZNK_Secret::hash($secret), 'pub' => $pub, 'exp_at' => gmdate('Y-m-d H:i:s', time() + self::PAIR_TTL)]);
        if (!$ok) {
            return self::err('znk_db', 'Il sito non riesce a preparare il QR code: riprovo tra poco.', 503);
        }
        return ['code' => $code, 'secret' => $secret, 'ttl' => self::PAIR_TTL];
    }

    /** Il monitor chiede se il telefono ha finito. La risposta con la chiave si dà una volta sola. */
    public static function w_pair_poll($req)
    {
        global $wpdb;
        $p = self::body($req);
        $q = self::pair_of($p);
        if (!$q || !is_string($p['secret'] ?? null) || !hash_equals($q->secret_hash, ZNK_Secret::hash($p['secret']))) {
            return self::pair_gone();
        }
        if ($q->box === null) {
            return ['wait' => true, 'seen' => (bool) $q->seen];
        }
        if (!$wpdb->delete(self::t('board_pairs'), ['code' => $q->code])) {
            return self::pair_gone();
        }
        $b = self::by_id($q->bid);
        if (!$b || self::expired($b)) {
            return self::pair_gone();
        }
        $tok = self::new_session($q->bid, $q->name);
        if (!$tok) {
            return self::err('znk_db', 'Il sito non riesce a collegare il monitor: riprova più tardi.', 503);
        }
        return ['bid' => $q->bid, 'token' => $tok, 'box' => $q->box];
    }

    /** Il telefono ha inquadrato il QR code: chiave del monitor ed elenco delle bacheche. */
    public static function w_pair_info($req)
    {
        global $wpdb;
        $q = self::pair_of(self::body($req));
        if (!$q || $q->box !== null) {
            return self::pair_gone();
        }
        $wpdb->update(self::t('board_pairs'), ['seen' => 1], ['code' => $q->code]);
        return ['pub' => $q->pub, 'boards' => self::listed()];
    }

    /** Il telefono manda bacheca e PIN (già trasformato): riceve la chiave chiusa e il permesso di completare. */
    public static function w_pair_open($req)
    {
        global $wpdb;
        $p = self::body($req);
        $q = self::pair_of($p);
        if (!$q || $q->box !== null) {
            return self::pair_gone();
        }
        $wrap = self::check_pin($p);
        if (is_wp_error($wrap)) {
            return $wrap;
        }
        $grant = ZNK_Secret::token();
        $wpdb->update(self::t('board_pairs'), ['bid' => $p['bid'], 'grant_hash' => ZNK_Secret::hash($grant), 'name' => self::name($p['name'] ?? '')], ['code' => $q->code]);
        return ['kwrap' => $wrap, 'grant' => $grant];
    }

    /** Il telefono consegna la chiave della bacheca chiusa per il monitor. */
    public static function w_pair_done($req)
    {
        global $wpdb;
        $p = self::body($req);
        $q = self::pair_of($p);
        if (!$q || $q->box !== null || $q->grant_hash === '' || !is_string($p['grant'] ?? null) || !hash_equals($q->grant_hash, ZNK_Secret::hash($p['grant']))) {
            return self::pair_gone();
        }
        $box = $p['box'] ?? '';
        if (!is_string($box) || strlen($box) > 600 || !preg_match('/^[A-Za-z0-9+\/]{87}=\|b1\.[A-Za-z0-9+\/]+=*$/', $box)) {
            return self::err('znk_bad', 'Richiesta non valida.');
        }
        if (!$wpdb->update(self::t('board_pairs'), ['box' => $box], ['code' => $q->code])) {
            return self::err('znk_db', 'Il sito non riesce a collegare il monitor: riprova più tardi.', 503);
        }
        return ['ok' => true];
    }

    public static function w_data($req)
    {
        global $wpdb;
        $gone = self::err('znk_board_gone', 'Serve di nuovo il PIN.', 401);
        $h = (string) $req->get_header('x_znk_board');
        if (!preg_match('/^(' . self::CODE . ')\.([A-Za-z0-9_-]{43})$/', $h, $m)) {
            return $gone;
        }
        $b = self::by_id($m[1]);
        if (!$b || !ZNK_Users::is_enabled((int) $b->user_id)) {
            return $gone;
        }
        if (self::expired($b)) {
            self::expire($b);
            return self::err('znk_board_gone', 'Il PIN è scaduto: rinnovalo in ZNoteKeeper, Impostazioni › Bacheche.', 401);
        }
        $st = self::t('board_sessions');
        $s = $wpdb->get_row($wpdb->prepare("SELECT * FROM $st WHERE token_hash = %s AND bid = %s", ZNK_Secret::hash($m[2]), $b->bid));
        if (!$s) {
            return $gone;
        }
        if (time() - self::ts($s->last_seen) > 300) {
            $wpdb->update($st, ['last_seen' => ZNK_DB::now()], ['token_hash' => $s->token_hash]);
        }
        $p = self::body($req);
        $ver = (int) $b->ver;
        return [
            'version' => ZNK_VERSION,
            'ver' => $ver,
            'exp_at' => $b->exp_at . 'Z',
            'checked_at' => $b->checked_at ? $b->checked_at . 'Z' : null,
            'data' => (int) ($p['ver'] ?? -1) === $ver ? null : $b->data,
            'empty' => $b->data === null,
        ];
    }
}
