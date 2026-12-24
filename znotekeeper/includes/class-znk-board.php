<?php
if (!defined('ABSPATH')) {
    exit;
}

/**
 * Bacheca per monitor (3.29.0): /znotekeeper/bacheca/<codice>, si apre con un PIN di 8 cifre.
 *
 * Il PIN non apre lo spazio dell'utente: apre solo una copia con i dati mostrati in bacheca.
 * - L'app del proprietario prepara la copia e la cifra con una chiave casuale K (AES-256-GCM).
 * - K è chiusa con una chiave ricavata dal PIN (PBKDF2 nel browser) e una seconda volta con la
 *   chiave del sito, che dipende dai salt di wp-config.php: la sola copia del database non basta
 *   per provare i PIN uno a uno.
 * - Il PIN non arriva mai al sito: arriva un valore ricavato dal PIN, di cui si conserva l'impronta.
 * - Tentativi limitati per bacheca, con attese crescenti. Il monitor riconosciuto riceve un gettone
 *   che smette di valere quando il PIN scade, viene cambiato o la bacheca viene spenta.
 * - Indirizzo breve (3.30.0): un nome scelto dal proprietario, per esempio /bacheca. Porta alla stessa
 *   pagina e serve comunque il PIN; resta anche spegnendo e riaccendendo la bacheca.
 */
class ZNK_Board
{
    const DB_VERSION = '1';
    const MAX_DATA = 2097152; // 2 MB di copia cifrata
    const MAX_DAYS = 3650;
    const TRIES = 5; // errori prima di ogni attesa
    const CODE = '[a-z2-9]{8}';
    const SLUG = '[a-z0-9][a-z0-9-]{1,38}[a-z0-9]';
    const SLUGS = 'znk_board_slugs'; // opzione: nome breve => id utente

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
        add_action('parse_request', [__CLASS__, 'short_request']);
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
        dbDelta("CREATE TABLE $b (
  bid VARCHAR(16) NOT NULL,
  user_id BIGINT UNSIGNED NOT NULL,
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
  UNIQUE KEY user_id (user_id)
) $c;");
        dbDelta("CREATE TABLE $s (
  token_hash CHAR(64) NOT NULL,
  bid VARCHAR(16) NOT NULL,
  created_at DATETIME NOT NULL,
  last_seen DATETIME NOT NULL,
  PRIMARY KEY  (token_hash),
  KEY bid (bid)
) $c;");
        update_option('znk_board_db', self::DB_VERSION);
    }

    public static function drop()
    {
        global $wpdb;
        $wpdb->query('DROP TABLE IF EXISTS ' . self::t('board_sessions'));
        $wpdb->query('DROP TABLE IF EXISTS ' . self::t('boards'));
        delete_option('znk_board_db');
        delete_option(self::SLUGS);
    }

    public static function delete_user($uid)
    {
        self::turn_off($uid);
        self::save_slug((int) $uid, '');
    }

    private static function turn_off($uid)
    {
        $b = self::of_user((int) $uid);
        if ($b) {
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
    }

    // ===================== Pagina =====================

    public static function add_rewrites()
    {
        add_rewrite_rule('^znotekeeper/bacheca(?:/(' . self::CODE . '))?/?$', 'index.php?znk=board&znkb=$matches[1]', 'top');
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

    // ---------- indirizzo breve ----------

    private static function slugs()
    {
        $m = get_option(self::SLUGS, []);
        return is_array($m) ? $m : [];
    }

    private static function slug_of($uid)
    {
        $k = array_search((int) $uid, self::slugs(), true);
        return $k === false ? '' : (string) $k;
    }

    private static function save_slug($uid, $slug)
    {
        $old = self::slugs();
        $m = array_filter($old, function ($u) use ($uid) {
            return $u !== $uid;
        });
        if ($slug !== '') {
            $m[$slug] = $uid;
        }
        if ($m !== $old) {
            update_option(self::SLUGS, $m, true);
        }
    }

    /** /nome → pagina della bacheca. Una pagina vera del sito con lo stesso nome vince sempre. */
    public static function short_request($wp)
    {
        $slug = strtolower(trim((string) $wp->request, '/'));
        $m = self::slugs();
        if ($slug === '' || !isset($m[$slug]) || !empty($wp->query_vars['znk'])) {
            return;
        }
        $page = get_page_by_path($slug, OBJECT, ['page', 'post']);
        $b = $page && $page->post_status === 'publish' ? null : self::of_user((int) $m[$slug]);
        if ($b) {
            $wp->query_vars = ['znk' => 'board', 'znkb' => $b->bid];
        }
    }

    /** Il nome è già usato dal sito (pagine, cartelle, indirizzi di altri plugin)? */
    private static function slug_taken($slug)
    {
        global $wpdb, $wp_rewrite;
        if (preg_match('/^(wp-.*|wp|admin|login|feed|rss|rss2|atom|rdf|embed|page|comments|search|author|category|tag|index|sitemap|robots|favicon|znotekeeper)$/', $slug)) {
            return true;
        }
        if (file_exists(ABSPATH . $slug)) {
            return true;
        }
        if ($wpdb->get_var($wpdb->prepare("SELECT ID FROM {$wpdb->posts} WHERE post_name = %s AND post_status NOT IN ('trash', 'auto-draft', 'inherit') LIMIT 1", $slug))) {
            return true;
        }
        foreach (array_keys((array) $wp_rewrite->wp_rewrite_rules()) as $rule) {
            if (preg_match('/^\^?' . preg_quote($slug, '/') . '(?![a-z0-9-])/', $rule)) {
                return true;
            }
        }
        // Rinvii e indirizzi gestiti in altro modo: se oggi il sito risponde qualcosa, il nome è occupato.
        $r = wp_remote_get(home_url('/' . $slug), ['timeout' => 6, 'redirection' => 0]);
        $code = is_wp_error($r) ? 0 : (int) wp_remote_retrieve_response_code($r);
        return $code >= 200 && $code < 400;
    }

    public static function dispatch()
    {
        if (get_query_var('znk') !== 'board') {
            return;
        }
        nocache_headers();
        $site = wp_specialchars_decode(get_bloginfo('name'), ENT_QUOTES);
        $bid = (string) get_query_var('znkb');
        $u = function ($rel) {
            return ZNK_URL . 'app/' . $rel . '?v=' . ZNK_VERSION;
        };
        // I moduli importati da board-view.js prendono la versione nell'indirizzo: dopo un aggiornamento
        // del plugin il monitor, che si ricarica da solo, non riusa file vecchi dalla cache.
        $base = (string) wp_parse_url(ZNK_URL, PHP_URL_PATH);
        $imports = [];
        foreach (['icons', 'ui', 'md', 'boardkey', 'crypto'] as $m) {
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
            'bid' => preg_match('/^' . self::CODE . '$/', $bid) ? $bid : '',
        ];
        $style = ZNK_Style::app_css();
        echo '<!doctype html><html lang="it"><head><meta charset="utf-8">';
        echo '<meta name="viewport" content="width=device-width,initial-scale=1">';
        echo '<meta name="robots" content="noindex,nofollow"><meta name="referrer" content="no-referrer">';
        echo '<title>Bacheca · ' . esc_html($site) . '</title>';
        echo '<link rel="icon" href="' . esc_url($u('icons/favicon.svg')) . '" type="image/svg+xml">';
        echo '<link rel="stylesheet" href="' . esc_url($u('app.css')) . '">';
        echo '<link rel="stylesheet" href="' . esc_url($u('board/board.css')) . '">';
        if ($style !== '') {
            echo '<style id="znk-style">' . str_replace('</', '<\\/', $style) . '</style>';
        }
        echo '<script type="importmap">' . $map . '</script>';
        echo '<script type="application/json" id="znk-config">' . wp_json_encode($cfg, JSON_HEX_TAG | JSON_HEX_AMP) . '</script>';
        echo '</head><body class="wallboard"><div id="board"><div class="boot"><div class="logo">ZN</div><p>Apro la bacheca…</p></div></div>';
        echo '<noscript><p style="padding:20px">Per aprire la bacheca serve JavaScript attivo.</p></noscript>';
        foreach (['vendor/marked.umd.js', 'vendor/purify.min.js', 'vendor/turndown.browser.umd.js', 'vendor/turndown-plugin-gfm.js'] as $v) {
            echo '<script src="' . esc_url($u($v)) . '"></script>';
        }
        echo '<script type="module" src="' . esc_url($u('board/board-view.js')) . '"></script>';
        echo '</body></html>';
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
            ['/board/slug', 'POST', 'o_slug'],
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
        // monitor: codice + PIN, poi gettone
        register_rest_route($ns, '/wall/open', ['methods' => 'POST', 'permission_callback' => $pub, 'callback' => [$c, 'w_open']]);
        register_rest_route($ns, '/wall/data', ['methods' => 'POST', 'permission_callback' => $pub, 'callback' => [$c, 'w_data']]);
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

    private static function of_user($uid)
    {
        global $wpdb;
        return $wpdb->get_row($wpdb->prepare('SELECT * FROM ' . self::t('boards') . ' WHERE user_id = %d', $uid));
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
        $slug = self::slug_of($b->user_id);
        $s = $wpdb->get_row($wpdb->prepare('SELECT COUNT(*) AS n, MAX(last_seen) AS seen FROM ' . self::t('board_sessions') . ' WHERE bid = %s', $b->bid));
        return [
            'on' => true,
            'bid' => $b->bid,
            'url' => $slug !== '' && ZNK_App::pretty() ? home_url('/' . $slug) : self::page_url($b->bid),
            'long' => self::page_url($b->bid),
            'slug' => $slug,
            'home' => home_url('/'),
            'days' => (int) $b->days,
            'exp_at' => $b->exp_at . 'Z',
            'expired' => self::expired($b),
            'monitors' => (int) $s->n,
            'last_seen' => $s->seen ? $s->seen . 'Z' : null,
            'checked_at' => $b->checked_at ? $b->checked_at . 'Z' : null,
        ];
    }

    // ---------- proprietario ----------

    public static function o_info($p, $uid)
    {
        return self::info(self::of_user($uid));
    }

    /** Accende la bacheca o cambia il PIN: chiave nuova, monitor scollegati, copia da rifare. */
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
        $cur = self::of_user($uid);
        if ($cur && $cur->bid !== $bid) {
            return self::err('znk_board_other', 'La bacheca è già attiva con un altro indirizzo: riapri questa finestra.', 409);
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
            if (self::by_id($bid)) {
                return self::err('znk_board_taken', 'Codice già usato: riprova.', 409);
            }
            $ok = $wpdb->insert(self::t('boards'), $row + ['bid' => $bid, 'user_id' => $uid, 'created_at' => ZNK_DB::now()]);
        }
        if ($ok === false) {
            return self::err('znk_db', 'Il sito non è riuscito a salvare la bacheca: riprova più tardi.', 503);
        }
        return self::info(self::of_user($uid));
    }

    /** Nuova scadenza, contata da adesso; il PIN resta lo stesso. */
    public static function o_days($p, $uid)
    {
        global $wpdb;
        $b = self::of_user($uid);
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
        return self::info(self::of_user($uid));
    }

    /** Sceglie o toglie (nome vuoto) l'indirizzo breve. L'indirizzo con il codice continua a valere. */
    public static function o_slug($p, $uid)
    {
        $b = self::of_user($uid);
        if (!$b) {
            return self::err('znk_not_found', 'La bacheca è spenta.', 404);
        }
        $slug = $p['slug'] ?? '';
        if ($slug !== '') {
            if (!ZNK_App::pretty()) {
                return self::err('znk_bad', 'Per un indirizzo breve servono i permalink di WordPress attivi.');
            }
            if (!is_string($slug) || !preg_match('/^' . self::SLUG . '$/', $slug)) {
                return self::err('znk_bad', 'Usa da 3 a 40 caratteri: lettere minuscole, cifre e trattini.');
            }
            $m = self::slugs();
            if ((int) ($m[$slug] ?? 0) !== $uid && (isset($m[$slug]) || self::slug_taken($slug))) {
                return self::err('znk_slug_taken', 'Questo indirizzo è già usato dal sito: scegline un altro.', 409);
            }
        }
        self::save_slug($uid, $slug);
        return self::info($b);
    }

    public static function o_kick($p, $uid)
    {
        global $wpdb;
        $b = self::of_user($uid);
        if ($b) {
            $wpdb->delete(self::t('board_sessions'), ['bid' => $b->bid]);
        }
        return self::info($b);
    }

    public static function o_delete($p, $uid)
    {
        self::turn_off($uid);
        return self::info(null);
    }

    /** L'app del proprietario manda la copia aggiornata (o conferma che è ancora quella giusta). */
    public static function o_data($p, $uid)
    {
        global $wpdb;
        $b = self::of_user($uid);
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

    public static function w_open($req)
    {
        global $wpdb;
        $p = self::body($req);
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
            return self::err('znk_board_expired', 'Il PIN è scaduto: rinnovalo in ZNoteKeeper, Impostazioni › Bacheca.', 403);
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
            return self::err('znk_board_key', 'La bacheca va riattivata: in Impostazioni › Bacheca cambia il PIN.', 409);
        }
        $wpdb->update($t, ['fails' => 0, 'lock_until' => null], ['bid' => $bid]);
        $tok = ZNK_Secret::token();
        $ok = $wpdb->insert(self::t('board_sessions'), ['token_hash' => ZNK_Secret::hash($tok), 'bid' => $bid, 'created_at' => $now, 'last_seen' => $now]);
        if (!$ok) {
            return self::err('znk_db', 'Il sito non riesce a collegare il monitor: riprova più tardi.', 503);
        }
        return ['token' => $tok, 'kwrap' => $wrap];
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
            return self::err('znk_board_gone', 'Il PIN è scaduto: rinnovalo in ZNoteKeeper, Impostazioni › Bacheca.', 401);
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
