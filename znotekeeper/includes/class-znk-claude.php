<?php
if (!defined('ABSPATH')) {
    exit;
}

/**
 * Connettore per Claude (2.5.0): server MCP remoto con accesso OAuth 2.1.
 *
 * Claude (claude.ai, app sul telefono, Desktop, Claude Code) si collega all'indirizzo
 * del connettore; l'utente approva dall'app ZNoteKeeper GIÀ SBLOCCATA, sceglie quali
 * sezioni Claude può leggere o scrivere e conferma con la password delle note.
 *
 * Custodia della chiave. I dati sono cifrati nel browser con la chiave dello spazio,
 * che il sito normalmente non ha. Per rispondere a Claude il sito deve poterla usare:
 * - l'app la consegna al momento dell'approvazione;
 * - il sito la conserva SOLO chiusa con una chiave ricavata dal token di Claude
 *   (codice di autorizzazione, poi token di accesso e di rinnovo), di cui tiene solo
 *   l'impronta. Database e file del sito, da soli, non la aprono;
 * - a ogni chiamata Claude presenta il token, il sito apre la chiave in memoria per la
 *   durata della richiesta e la butta.
 * Limite dichiarato all'utente: chi controlla il server mentre Claude lo usa può
 * leggere quei dati. La scelta delle sezioni è fatta rispettare dal codice
 * (ZNK_Claude_Tools), non dalla cifratura. I segreti (Foglio segreto, Secrets clienti,
 * I miei secrets) non vengono mai letti né decifrati da questo modulo.
 *
 * Ogni collegamento si revoca da Impostazioni › Claude; ogni chiamata finisce nel
 * registro (solo strumento, ora ed esito: mai titoli o testi).
 */
class ZNK_Claude
{
    const DBV = '1';
    const REQ_TTL = 900;        // richiesta in attesa di approvazione
    const CODE_TTL = 120;       // codice di autorizzazione
    const AT_TTL = 3600;        // token di accesso
    const RT_TTL = 90 * DAY_IN_SECONDS;
    const RT_GRACE = 120;       // il token di rinnovo appena sostituito vale ancora per poco (risposta persa)
    const SCOPE = 'znotekeeper';
    const SECTIONS = ['tasks', 'projects', 'meetings', 'notes', 'leads', 'leadsc']; // leadsc: anche i contatti dei lead

    public static function t($n)
    {
        return ZNK_DB::t($n);
    }

    public static function init()
    {
        if (get_option('znk_claude_db') !== self::DBV) {
            self::install();
        }
        // I propri indirizzi prima di ogni altro plugin; la radice, condivisa, solo se nessun altro risponde.
        add_action('init', [__CLASS__, 'well_known_own'], PHP_INT_MIN);
        add_action('init', [__CLASS__, 'well_known_root'], 0);
        add_action('rest_api_init', [__CLASS__, 'routes']);
        // Le notifiche MCP vogliono «202 senza corpo».
        add_filter('rest_pre_serve_request', function ($served, $result, $req) {
            if (!$served && $req->get_route() === '/' . ZNK_REST::NS . '/mcp' && $result instanceof WP_REST_Response && $result->get_status() === 202) {
                return true;
            }
            return $served;
        }, 10, 3);
    }

    public static function install()
    {
        global $wpdb;
        require_once ABSPATH . 'wp-admin/includes/upgrade.php';
        $c = $wpdb->get_charset_collate();
        $cl = self::t('cclients');
        $gr = self::t('cgrants');
        $tk = self::t('ctokens');
        $lg = self::t('clog');
        dbDelta("CREATE TABLE $cl (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  client_id VARCHAR(64) NOT NULL,
  name VARCHAR(190) NOT NULL DEFAULT '',
  uris TEXT NOT NULL,
  created_at DATETIME NOT NULL,
  PRIMARY KEY  (id),
  UNIQUE KEY client_id (client_id)
) $c;");
        dbDelta("CREATE TABLE $gr (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id BIGINT UNSIGNED NOT NULL DEFAULT 0,
  client_id VARCHAR(64) NOT NULL,
  name VARCHAR(190) NOT NULL DEFAULT '',
  perms VARCHAR(255) NOT NULL DEFAULT '',
  state VARCHAR(8) NOT NULL,
  req_hash CHAR(64) NULL,
  redirect_uri TEXT NULL,
  ostate TEXT NULL,
  challenge VARCHAR(128) NULL,
  code_hash CHAR(64) NULL,
  exp DATETIME NULL,
  wk TEXT NULL,
  created_at DATETIME NOT NULL,
  last_used DATETIME NULL,
  uses BIGINT UNSIGNED NOT NULL DEFAULT 0,
  PRIMARY KEY  (id),
  KEY user_id (user_id),
  KEY req_hash (req_hash),
  KEY code_hash (code_hash)
) $c;");
        dbDelta("CREATE TABLE $tk (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  grant_id BIGINT UNSIGNED NOT NULL,
  kind CHAR(1) NOT NULL,
  hash CHAR(64) NOT NULL,
  exp DATETIME NOT NULL,
  wk TEXT NOT NULL,
  PRIMARY KEY  (id),
  UNIQUE KEY hash (hash),
  KEY grant_id (grant_id)
) $c;");
        dbDelta("CREATE TABLE $lg (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id BIGINT UNSIGNED NOT NULL,
  grant_id BIGINT UNSIGNED NOT NULL,
  at DATETIME NOT NULL,
  tool VARCHAR(40) NOT NULL,
  rw CHAR(1) NOT NULL DEFAULT 'r',
  ok TINYINT(1) NOT NULL DEFAULT 1,
  PRIMARY KEY  (id),
  KEY user_id (user_id, id)
) $c;");
        update_option('znk_claude_db', self::DBV);
    }

    public static function drop()
    {
        global $wpdb;
        foreach (['cclients', 'cgrants', 'ctokens', 'clog'] as $n) {
            $wpdb->query('DROP TABLE IF EXISTS ' . self::t($n));
        }
        delete_option('znk_claude_db');
    }

    /** Alla cancellazione dello spazio di un utente. */
    public static function delete_user($uid)
    {
        global $wpdb;
        $ids = $wpdb->get_col($wpdb->prepare('SELECT id FROM ' . self::t('cgrants') . ' WHERE user_id = %d', $uid));
        foreach ($ids as $id) {
            self::revoke((int) $id);
        }
        $wpdb->delete(self::t('clog'), ['user_id' => (int) $uid]);
    }

    // ===================== Indirizzi =====================

    /**
     * Identità del server di accesso, con percorso proprio (RFC 8414, 3.1). Non la radice del sito:
     * lì può rispondere un altro connettore (WP MCP) e Claude finirebbe sui suoi indirizzi.
     */
    public static function issuer()
    {
        return untrailingslashit(rest_url(ZNK_REST::NS));
    }

    public static function mcp_url()
    {
        return rest_url(ZNK_REST::NS . '/mcp');
    }

    private static function ep($p)
    {
        return rest_url(ZNK_REST::NS . '/oauth/' . $p);
    }

    public static function as_metadata()
    {
        return [
            'issuer' => self::issuer(),
            'authorization_endpoint' => self::ep('authorize'),
            'token_endpoint' => self::ep('token'),
            'registration_endpoint' => self::ep('register'),
            'response_types_supported' => ['code'],
            'response_modes_supported' => ['query'],
            'grant_types_supported' => ['authorization_code', 'refresh_token'],
            'code_challenge_methods_supported' => ['S256'],
            'token_endpoint_auth_methods_supported' => ['none'],
            'scopes_supported' => [self::SCOPE],
            'service_documentation' => ZNK_App::url(''),
        ];
    }

    public static function pr_metadata()
    {
        return [
            'resource' => self::mcp_url(),
            'authorization_servers' => [self::issuer()],
            'scopes_supported' => [self::SCOPE],
            'bearer_methods_supported' => ['header'],
            'resource_name' => 'ZNoteKeeper',
        ];
    }

    /** Percorso richiesto se è un /.well-known/ di OAuth, altrimenti ''. */
    private static function well_known_path()
    {
        $uri = isset($_SERVER['REQUEST_URI']) ? (string) wp_unslash($_SERVER['REQUEST_URI']) : '';
        $path = untrailingslashit((string) wp_parse_url($uri, PHP_URL_PATH));
        return strpos($path, '/.well-known/') === 0 ? $path : '';
    }

    /** /.well-known/<documento>/<percorso di ZNoteKeeper> (RFC 8414 e RFC 9728): solo i nostri percorsi. */
    public static function well_known_own()
    {
        $path = self::well_known_path();
        if ($path === '' || !preg_match('#^/\.well-known/(oauth-authorization-server|openid-configuration|oauth-protected-resource)(/.+)$#', $path, $m)) {
            return;
        }
        $iss = (string) wp_parse_url(self::issuer(), PHP_URL_PATH);
        $mcp = (string) wp_parse_url(self::mcp_url(), PHP_URL_PATH);
        if ($m[2] !== $iss && $m[2] !== $mcp) {
            return;
        }
        self::send_doc($m[1] === 'oauth-protected-resource' ? self::pr_metadata() : self::as_metadata());
    }

    /** Documenti alla radice del sito, per i client che cercano solo lì. */
    public static function well_known_root()
    {
        $path = self::well_known_path();
        if ($path === '/.well-known/oauth-authorization-server') {
            self::send_doc(['issuer' => untrailingslashit(home_url())] + self::as_metadata());
        } elseif ($path === '/.well-known/oauth-protected-resource') {
            self::send_doc(self::pr_metadata());
        }
    }

    private static function send_doc(array $doc)
    {
        status_header(200);
        nocache_headers();
        header('Content-Type: application/json; charset=utf-8');
        header('Access-Control-Allow-Origin: *');
        echo wp_json_encode($doc, JSON_UNESCAPED_SLASHES);
        exit;
    }

    // ===================== Rotte =====================

    public static function routes()
    {
        $ns = ZNK_REST::NS;
        $pub = function ($route, $methods, $cb) use ($ns) {
            register_rest_route($ns, $route, ['methods' => $methods, 'callback' => [__CLASS__, $cb], 'permission_callback' => '__return_true']);
        };
        $pub('/oauth/metadata', 'GET', 'r_as_metadata');
        $pub('/oauth/resource', 'GET', 'r_pr_metadata');
        // Alcuni client accodano /.well-known/ all'issuer invece di metterlo davanti al percorso.
        $pub('/\.well-known/(?:oauth-authorization-server|openid-configuration)', 'GET', 'r_as_metadata');
        $pub('/oauth/register', 'POST', 'register');
        $pub('/oauth/authorize', 'GET', 'authorize');
        $pub('/oauth/token', 'POST', 'token');
        register_rest_route($ns, '/mcp', ['methods' => 'GET, POST, DELETE', 'callback' => ['ZNK_Claude_Tools', 'serve'], 'permission_callback' => '__return_true']);
        ZNK_Claude_Files::routes();
        // Dall'app web sbloccata.
        foreach ([
            ['/claude', 'GET', 'app_info'],
            ['/claude/made', 'GET', 'app_made'],
            ['/claude/request', 'GET', 'app_request'],
            ['/claude/approve', 'POST', 'app_approve'],
            ['/claude/deny', 'POST', 'app_deny'],
            ['/claude/grants/(?P<id>\d+)', 'POST', 'app_perms'],
            ['/claude/grants/(?P<id>\d+)', 'DELETE', 'app_revoke'],
        ] as $r) {
            register_rest_route($ns, $r[0], [
                'methods' => $r[1],
                'callback' => function ($req) use ($r) {
                    $ctx = ZNK_Auth::session_from_request($req);
                    return is_wp_error($ctx) ? $ctx : call_user_func([__CLASS__, $r[2]], $req, $ctx);
                },
                'permission_callback' => '__return_true', // il controllo vero è la sessione di sblocco
            ]);
        }
    }

    public static function r_as_metadata()
    {
        return self::as_metadata();
    }

    public static function r_pr_metadata()
    {
        return self::pr_metadata();
    }

    private static function oerr($code, $desc, $status = 400)
    {
        $r = new WP_REST_Response(['error' => $code, 'error_description' => $desc], $status);
        $r->header('Cache-Control', 'no-store');
        return $r;
    }

    private static function werr($code, $msg, $status = 400)
    {
        return new WP_Error($code, $msg, ['status' => $status]);
    }

    private static function prune()
    {
        global $wpdb;
        $now = ZNK_DB::now();
        $gr = self::t('cgrants');
        $wpdb->query($wpdb->prepare("DELETE FROM $gr WHERE state IN ('req','code') AND exp < %s", $now));
        $wpdb->query($wpdb->prepare('DELETE FROM ' . self::t('ctokens') . ' WHERE exp < %s', $now));
        // Client registrati e mai arrivati a un collegamento.
        $cl = self::t('cclients');
        $wpdb->query($wpdb->prepare("DELETE c FROM $cl c LEFT JOIN $gr g ON g.client_id = c.client_id WHERE g.id IS NULL AND c.created_at < %s", gmdate('Y-m-d H:i:s', time() - 7 * DAY_IN_SECONDS)));
    }

    private static function ip_limit($what, $max, $window)
    {
        $ip = isset($_SERVER['REMOTE_ADDR']) ? (string) $_SERVER['REMOTE_ADDR'] : '';
        $k = 'znk_cl_' . $what . '_' . substr(hash('sha256', $ip), 0, 20);
        $n = (int) get_transient($k);
        if ($n >= $max) {
            return false;
        }
        set_transient($k, $n + 1, $window);
        return true;
    }

    // ---------- Registrazione dinamica del client (RFC 7591) ----------

    private static function uri_ok($u)
    {
        if (!is_string($u) || strlen($u) > 500 || strpos($u, '#') !== false) {
            return false;
        }
        $p = wp_parse_url($u);
        if (!$p || empty($p['scheme']) || empty($p['host'])) {
            return false;
        }
        if ($p['scheme'] === 'https') {
            return true;
        }
        return $p['scheme'] === 'http' && in_array($p['host'], ['localhost', '127.0.0.1', '[::1]'], true);
    }

    private static function is_loopback($u)
    {
        $p = wp_parse_url($u);
        return $p && isset($p['scheme'], $p['host']) && $p['scheme'] === 'http' && in_array($p['host'], ['localhost', '127.0.0.1', '[::1]'], true);
    }

    /** Confronto esatto; per localhost / 127.0.0.1 la porta non conta (RFC 8252). */
    private static function uri_match($given, array $registered)
    {
        if (in_array($given, $registered, true)) {
            return true;
        }
        if (!self::is_loopback($given)) {
            return false;
        }
        $g = wp_parse_url($given);
        foreach ($registered as $r) {
            if (!self::is_loopback($r)) {
                continue;
            }
            $p = wp_parse_url($r);
            if ($p['host'] === $g['host'] && (isset($p['path']) ? $p['path'] : '') === (isset($g['path']) ? $g['path'] : '') && (isset($p['query']) ? $p['query'] : '') === (isset($g['query']) ? $g['query'] : '')) {
                return true;
            }
        }
        return false;
    }

    public static function register($req)
    {
        global $wpdb;
        if (!self::ip_limit('reg', 30, HOUR_IN_SECONDS)) {
            return self::oerr('temporarily_unavailable', 'Troppe registrazioni: riprova più tardi.', 429);
        }
        self::prune();
        $p = $req->get_json_params();
        $uris = is_array($p) && isset($p['redirect_uris']) && is_array($p['redirect_uris']) ? array_values(array_slice($p['redirect_uris'], 0, 10)) : [];
        if (!$uris) {
            return self::oerr('invalid_redirect_uri', 'redirect_uris mancante.');
        }
        foreach ($uris as $u) {
            if (!self::uri_ok($u)) {
                return self::oerr('invalid_redirect_uri', 'redirect_uri non ammesso: serve https, oppure http su localhost.');
            }
        }
        $name = is_array($p) && isset($p['client_name']) && is_string($p['client_name']) ? mb_substr(sanitize_text_field($p['client_name']), 0, 120) : '';
        $cid = ZNK_Secret::token(24);
        $wpdb->insert(self::t('cclients'), ['client_id' => $cid, 'name' => $name !== '' ? $name : 'Claude', 'uris' => wp_json_encode($uris), 'created_at' => ZNK_DB::now()]);
        $r = new WP_REST_Response([
            'client_id' => $cid,
            'client_id_issued_at' => time(),
            'client_name' => $name !== '' ? $name : 'Claude',
            'redirect_uris' => $uris,
            'grant_types' => ['authorization_code', 'refresh_token'],
            'response_types' => ['code'],
            'token_endpoint_auth_method' => 'none',
            'scope' => self::SCOPE,
        ], 201);
        $r->header('Cache-Control', 'no-store');
        return $r;
    }

    private static function client($cid)
    {
        global $wpdb;
        if (!is_string($cid) || $cid === '' || strlen($cid) > 64) {
            return null;
        }
        return $wpdb->get_row($wpdb->prepare('SELECT * FROM ' . self::t('cclients') . ' WHERE client_id = %s', $cid));
    }

    // ---------- Autorizzazione ----------

    /** Claude manda qui il browser dell'utente: la richiesta resta in attesa e si apre l'app. */
    public static function authorize($req)
    {
        global $wpdb;
        self::prune();
        $cl = self::client($req->get_param('client_id'));
        $ru = (string) $req->get_param('redirect_uri');
        if (!$cl || !self::uri_match($ru, (array) json_decode($cl->uris, true))) {
            wp_die('Richiesta di collegamento non valida: client o indirizzo di ritorno sconosciuti. Riprova da Claude.', 'ZNoteKeeper', ['response' => 400]);
        }
        $state = (string) $req->get_param('state');
        $back = function ($err, $desc) use ($ru, $state) {
            $r = new WP_REST_Response(null, 302);
            $r->header('Location', add_query_arg(array_filter(['error' => $err, 'error_description' => rawurlencode($desc), 'state' => $state !== '' ? rawurlencode($state) : null]), $ru));
            return $r;
        };
        if ($req->get_param('response_type') !== 'code') {
            return $back('unsupported_response_type', 'Solo response_type=code.');
        }
        $ch = (string) $req->get_param('code_challenge');
        $m = (string) $req->get_param('code_challenge_method');
        if (!preg_match('/^[A-Za-z0-9_-]{43,128}$/', $ch) || $m !== 'S256') {
            return $back('invalid_request', 'Serve PKCE con S256.');
        }
        if (strlen($state) > 2000) {
            return $back('invalid_request', 'state troppo lungo.');
        }
        if (!self::ip_limit('auth', 60, HOUR_IN_SECONDS)) {
            return $back('temporarily_unavailable', 'Troppe richieste: riprova più tardi.');
        }
        $rid = ZNK_Secret::token(24);
        $wpdb->insert(self::t('cgrants'), [
            'client_id' => $cl->client_id,
            'name' => $cl->name,
            'state' => 'req',
            'req_hash' => ZNK_Secret::hash($rid),
            'redirect_uri' => $ru,
            'ostate' => $state,
            'challenge' => $ch,
            'exp' => gmdate('Y-m-d H:i:s', time() + self::REQ_TTL),
            'created_at' => ZNK_DB::now(),
        ]);
        $r = new WP_REST_Response(null, 302);
        $r->header('Location', add_query_arg('claude', $rid, ZNK_App::url('')));
        $r->header('Cache-Control', 'no-store');
        return $r;
    }

    private static function pending($rid)
    {
        global $wpdb;
        if (!is_string($rid) || !preg_match('/^[A-Za-z0-9_-]{20,64}$/', $rid)) {
            return null;
        }
        return $wpdb->get_row($wpdb->prepare('SELECT * FROM ' . self::t('cgrants') . " WHERE req_hash = %s AND state = 'req' AND exp >= %s", ZNK_Secret::hash($rid), ZNK_DB::now()));
    }

    private static function redirect_with($g, array $args)
    {
        if ((string) $g->ostate !== '') {
            $args['state'] = $g->ostate;
        }
        return add_query_arg(array_map('rawurlencode', $args), $g->redirect_uri);
    }

    public static function app_request($req, $ctx)
    {
        $g = self::pending((string) $req->get_param('req'));
        if (!$g) {
            return self::werr('znk_claude_req', 'Richiesta di collegamento scaduta: riprova da Claude.', 404);
        }
        $host = (string) wp_parse_url($g->redirect_uri, PHP_URL_HOST);
        return ['name' => $g->name, 'host' => $host, 'loopback' => self::is_loopback($g->redirect_uri)];
    }

    public static function clean_perms($v)
    {
        $out = [];
        foreach (self::SECTIONS as $s) {
            $x = is_array($v) && isset($v[$s]) ? $v[$s] : '';
            $out[$s] = in_array($x, ['r', 'rw'], true) ? $x : '';
        }
        $out['leadsc'] = $out['leads'] && $out['leadsc'] ? 'r' : '';
        return $out;
    }

    private static function wrap_key($token)
    {
        return hash_hmac('sha256', 'znk-claude|' . $token, ZNK_Secret::key_for('claude'), true);
    }

    /** La chiave dello spazio derivata come nel browser (Space.mkAuth) per controllarla con mk_auth. */
    private static function mk_auth($raw)
    {
        return base64_encode(hash_hkdf('sha256', $raw, 32, 'znk-mk-auth', str_repeat("\0", 32)));
    }

    public static function app_approve($req, $ctx)
    {
        global $wpdb;
        $p = $req->get_json_params();
        $p = is_array($p) ? $p : [];
        $u = $ctx['user'];
        $g = self::pending(isset($p['req']) ? (string) $p['req'] : '');
        if (!$g) {
            return self::werr('znk_claude_req', 'Richiesta di collegamento scaduta: riprova da Claude.', 404);
        }
        $auth = isset($p['auth']) && is_string($p['auth']) ? $p['auth'] : '';
        if ($e = ZNK_Auth::verify_user_secret($u, $auth, $u->pw_auth)) {
            return $e;
        }
        $raw = isset($p['key']) && is_string($p['key']) ? base64_decode($p['key'], true) : false;
        if ($raw === false || strlen($raw) !== 32 || empty($u->mk_auth) || !ZNK_Auth::check_secret(self::mk_auth($raw), $u->mk_auth)) {
            return self::werr('znk_bad', 'Chiave non valida.');
        }
        $perms = self::clean_perms(isset($p['perms']) ? $p['perms'] : null);
        if (!array_filter($perms)) {
            return self::werr('znk_bad', 'Scegli almeno una sezione.');
        }
        $code = ZNK_Secret::token(32);
        $n = $wpdb->query($wpdb->prepare(
            'UPDATE ' . self::t('cgrants') . " SET user_id = %d, perms = %s, state = 'code', req_hash = NULL, code_hash = %s, exp = %s, wk = %s WHERE id = %d AND state = 'req'",
            $u->user_id,
            wp_json_encode($perms),
            ZNK_Secret::hash($code),
            gmdate('Y-m-d H:i:s', time() + self::CODE_TTL),
            ZNK_Secret::encrypt($raw, self::wrap_key($code)),
            $g->id
        ));
        if (!$n) {
            return self::werr('znk_claude_req', 'Richiesta già usata: riprova da Claude.', 409);
        }
        $lab = ['tasks' => 'Attività', 'projects' => 'Progetti', 'meetings' => 'Riunioni', 'notes' => 'Diario', 'leads' => 'CRM, lead e campagne', 'leadsc' => 'CRM, referenti, telefoni ed email dei lead'];
        $list = [];
        foreach ($perms as $k => $v) {
            if ($v) {
                $list[] = '- ' . $lab[$k] . ': ' . ($v === 'rw' ? 'lettura e scrittura' : 'sola lettura');
            }
        }
        ZNK_Users::notify($u->user_id, 'Claude collegato', "Hai collegato Claude («{$g->name}») al tuo spazio ZNoteKeeper:\n" . implode("\n", $list) . "\n\nI segreti restano esclusi. Se non sei stato tu, scollegalo subito da Impostazioni › Claude e cambia la password delle note.");
        return ['redirect' => self::redirect_with($g, ['code' => $code])];
    }

    public static function app_deny($req, $ctx)
    {
        global $wpdb;
        $p = $req->get_json_params();
        $g = self::pending(is_array($p) && isset($p['req']) ? (string) $p['req'] : '');
        if (!$g) {
            return ['redirect' => null];
        }
        $wpdb->delete(self::t('cgrants'), ['id' => $g->id]);
        return ['redirect' => self::redirect_with($g, ['error' => 'access_denied', 'error_description' => 'Collegamento rifiutato.'])];
    }

    // ---------- Token ----------

    /**
     * Emette i token. Se il database non scrive (es. quota piena) risponde 503 e lascia validi quelli vecchi:
     * consegnare token mai salvati farebbe perdere il collegamento.
     */
    private static function issue($grant_id, $raw)
    {
        global $wpdb;
        $at = ZNK_Secret::token(32);
        $rt = ZNK_Secret::token(32);
        $tk = self::t('ctokens');
        $ids = [];
        foreach ([['a', $at, self::AT_TTL], ['r', $rt, self::RT_TTL]] as $n) {
            $ok = $wpdb->insert($tk, ['grant_id' => $grant_id, 'kind' => $n[0], 'hash' => ZNK_Secret::hash($n[1]), 'exp' => gmdate('Y-m-d H:i:s', time() + $n[2]), 'wk' => ZNK_Secret::encrypt($raw, self::wrap_key($n[1]))]);
            if (!$ok) {
                foreach ($ids as $id) {
                    $wpdb->delete($tk, ['id' => $id]);
                }
                return self::oerr('temporarily_unavailable', 'Il sito non riesce a salvare: riprova più tardi.', 503);
            }
            $ids[] = (int) $wpdb->insert_id;
        }
        // Rotazione: i token di rinnovo precedenti valgono ancora due minuti (se la risposta si perde), poi spariscono.
        $soon = gmdate('Y-m-d H:i:s', time() + self::RT_GRACE);
        $wpdb->query($wpdb->prepare("UPDATE $tk SET exp = %s WHERE grant_id = %d AND kind = 'r' AND id < %d AND exp > %s", $soon, $grant_id, $ids[1], $soon));
        $wpdb->query($wpdb->prepare("DELETE FROM $tk WHERE exp < %s", ZNK_DB::now()));
        $r = new WP_REST_Response(['access_token' => $at, 'token_type' => 'Bearer', 'expires_in' => self::AT_TTL, 'refresh_token' => $rt, 'scope' => self::SCOPE], 200);
        $r->header('Cache-Control', 'no-store');
        $r->header('Pragma', 'no-cache');
        return $r;
    }

    public static function token($req)
    {
        global $wpdb;
        $gt = (string) $req->get_param('grant_type');
        $cid = (string) $req->get_param('client_id');
        $gr = self::t('cgrants');
        $tk = self::t('ctokens');
        if ($gt === 'authorization_code') {
            $code = (string) $req->get_param('code');
            $g = $code !== '' ? $wpdb->get_row($wpdb->prepare("SELECT * FROM $gr WHERE code_hash = %s AND state = 'code'", ZNK_Secret::hash($code))) : null;
            if (!$g) {
                return self::oerr('invalid_grant', 'Codice non valido o già usato.');
            }
            // Monouso: il codice si consuma comunque, anche se il resto non torna.
            $took = $wpdb->query($wpdb->prepare("UPDATE $gr SET state = 'on', code_hash = NULL, wk = NULL, exp = NULL, challenge = NULL, ostate = NULL WHERE id = %d AND state = 'code'", $g->id));
            $ver = (string) $req->get_param('code_verifier');
            $ok = $took
                && strtotime($g->exp . ' UTC') >= time()
                && hash_equals($g->client_id, $cid)
                && hash_equals((string) $g->redirect_uri, (string) $req->get_param('redirect_uri'))
                && preg_match('/^[A-Za-z0-9._~-]{43,128}$/', $ver)
                && hash_equals((string) $g->challenge, rtrim(strtr(base64_encode(hash('sha256', $ver, true)), '+/', '-_'), '='));
            $raw = $ok ? ZNK_Secret::decrypt($g->wk, self::wrap_key($code)) : false;
            if ($raw === false || strlen($raw) !== 32) {
                $wpdb->delete($gr, ['id' => $g->id]);
                return self::oerr('invalid_grant', 'Codice scaduto o verifica PKCE non riuscita.');
            }
            return self::issue((int) $g->id, $raw);
        }
        if ($gt === 'refresh_token') {
            $rt = (string) $req->get_param('refresh_token');
            $t = $rt !== '' ? $wpdb->get_row($wpdb->prepare("SELECT * FROM $tk WHERE hash = %s AND kind = 'r' AND exp >= %s", ZNK_Secret::hash($rt), ZNK_DB::now())) : null;
            $g = $t ? $wpdb->get_row($wpdb->prepare("SELECT * FROM $gr WHERE id = %d AND state = 'on'", $t->grant_id)) : null;
            if (!$g || ($cid !== '' && !hash_equals($g->client_id, $cid))) {
                return self::oerr('invalid_grant', 'Token di rinnovo non valido: ricollega ZNoteKeeper.');
            }
            $raw = ZNK_Secret::decrypt($t->wk, self::wrap_key($rt));
            if ($raw === false || strlen($raw) !== 32) {
                return self::oerr('invalid_grant', 'Token di rinnovo non valido: ricollega ZNoteKeeper.');
            }
            return self::issue((int) $g->id, $raw);
        }
        return self::oerr('unsupported_grant_type', 'grant_type non supportato.');
    }

    /** Token di accesso dall'intestazione Authorization (alcuni server la passano solo in altre variabili). */
    public static function bearer($req)
    {
        $h = (string) $req->get_header('authorization');
        if ($h === '') {
            foreach (['HTTP_AUTHORIZATION', 'REDIRECT_HTTP_AUTHORIZATION', 'REDIRECT_REDIRECT_HTTP_AUTHORIZATION'] as $k) {
                if (!empty($_SERVER[$k])) {
                    $h = (string) wp_unslash($_SERVER[$k]);
                    break;
                }
            }
        }
        if ($h === '' && function_exists('apache_request_headers')) {
            foreach ((array) apache_request_headers() as $k => $v) {
                if (strtolower($k) === 'authorization') {
                    $h = (string) $v;
                }
            }
        }
        return preg_match('/^Bearer\s+([A-Za-z0-9._~+\/=-]{20,200})$/i', trim($h), $m) ? $m[1] : '';
    }

    /**
     * Chi sta chiamando: collegamento, utente, permessi e chiave dello spazio aperta per questa richiesta.
     * @return array|null
     */
    public static function context($req)
    {
        global $wpdb;
        $at = self::bearer($req);
        if ($at === '') {
            return null;
        }
        $t = $wpdb->get_row($wpdb->prepare('SELECT * FROM ' . self::t('ctokens') . " WHERE hash = %s AND kind = 'a' AND exp >= %s", ZNK_Secret::hash($at), ZNK_DB::now()));
        $g = $t ? $wpdb->get_row($wpdb->prepare('SELECT * FROM ' . self::t('cgrants') . " WHERE id = %d AND state = 'on'", $t->grant_id)) : null;
        if (!$g) {
            return null;
        }
        $user = ZNK_Users::get($g->user_id);
        if (!$user || !(int) $user->enabled || !get_userdata($g->user_id)) {
            return null;
        }
        $raw = ZNK_Secret::decrypt($t->wk, self::wrap_key($at));
        if ($raw === false || strlen($raw) !== 32) {
            return null;
        }
        return ['grant' => $g, 'user' => $user, 'perms' => self::clean_perms(json_decode((string) $g->perms, true)), 'key' => $raw];
    }

    // ---------- Biglietti per i file (3.27.0) ----------

    /**
     * Gettone temporaneo per inviare ('u') o scaricare ('d') un allegato. Come i token: nel database solo
     * l'impronta; chiave dello spazio e destinazione sono chiuse con il gettone.
     */
    public static function ticket($kind, ZNK_Claude_Data $data, array $p, $ttl)
    {
        global $wpdb;
        self::prune();
        $tok = ZNK_Secret::token(32);
        $ok = $wpdb->insert(self::t('ctokens'), [
            'grant_id' => $data->grant,
            'kind' => $kind,
            'hash' => ZNK_Secret::hash($tok),
            'exp' => gmdate('Y-m-d H:i:s', time() + $ttl),
            'wk' => ZNK_Secret::encrypt(wp_json_encode(['k' => base64_encode($data->raw_key()), 'p' => $p]), self::wrap_key($tok)),
        ]);
        if (!$ok) {
            throw new ZNK_Claude_Err('Il database del sito non accetta scritture (forse è pieno): riprova più tardi.');
        }
        return $tok;
    }

    /** Biglietto valido, con i permessi ATTUALI del collegamento; null se scaduto, usato o scollegato. */
    public static function ticket_open($kind, $tok)
    {
        global $wpdb;
        if (!preg_match('/^[A-Za-z0-9_-]{40,64}$/', $tok)) {
            return null;
        }
        $t = $wpdb->get_row($wpdb->prepare('SELECT * FROM ' . self::t('ctokens') . ' WHERE hash = %s AND kind = %s AND exp >= %s', ZNK_Secret::hash($tok), $kind, ZNK_DB::now()));
        $g = $t ? $wpdb->get_row($wpdb->prepare('SELECT * FROM ' . self::t('cgrants') . " WHERE id = %d AND state = 'on'", $t->grant_id)) : null;
        $user = $g ? ZNK_Users::get($g->user_id) : null;
        if (!$user || !(int) $user->enabled || !get_userdata($g->user_id)) {
            return null;
        }
        $v = json_decode((string) ZNK_Secret::decrypt($t->wk, self::wrap_key($tok)), true);
        $raw = is_array($v) && isset($v['k'], $v['p']) ? base64_decode($v['k'], true) : false;
        if ($raw === false || strlen($raw) !== 32) {
            return null;
        }
        return ['row' => (int) $t->id, 'p' => $v['p'], 'data' => new ZNK_Claude_Data($g->user_id, $raw, self::clean_perms(json_decode((string) $g->perms, true)))];
    }

    public static function ticket_claim($row)
    {
        global $wpdb;
        return (bool) $wpdb->query($wpdb->prepare('UPDATE ' . self::t('ctokens') . " SET kind = 'x' WHERE id = %d AND kind = 'u'", $row));
    }

    public static function ticket_release($row)
    {
        global $wpdb;
        $wpdb->query($wpdb->prepare('UPDATE ' . self::t('ctokens') . " SET kind = 'u' WHERE id = %d AND kind = 'x'", $row));
    }

    public static function ticket_drop($row)
    {
        global $wpdb;
        $wpdb->delete(self::t('ctokens'), ['id' => $row]);
    }

    public static function log($ctx, $tool, $rw, $ok)
    {
        global $wpdb;
        $lg = self::t('clog');
        $uid = (int) $ctx['user']->user_id;
        $wpdb->insert($lg, ['user_id' => $uid, 'grant_id' => (int) $ctx['grant']->id, 'at' => ZNK_DB::now(), 'tool' => substr($tool, 0, 40), 'rw' => $rw === 'w' ? 'w' : 'r', 'ok' => $ok ? 1 : 0]);
        $wpdb->query($wpdb->prepare('UPDATE ' . self::t('cgrants') . ' SET last_used = %s, uses = uses + 1 WHERE id = %d', ZNK_DB::now(), $ctx['grant']->id));
        if (wp_rand(1, 40) === 1) {
            $floor = (int) $wpdb->get_var($wpdb->prepare("SELECT id FROM $lg WHERE user_id = %d ORDER BY id DESC LIMIT 1 OFFSET 1000", $uid));
            if ($floor) {
                $wpdb->query($wpdb->prepare("DELETE FROM $lg WHERE user_id = %d AND id <= %d", $uid, $floor));
            }
        }
    }

    // ---------- Impostazioni › Claude ----------

    private static function revoke($id)
    {
        global $wpdb;
        $wpdb->delete(self::t('ctokens'), ['grant_id' => $id]);
        $wpdb->delete(self::t('cgrants'), ['id' => $id]);
    }

    public static function app_info($req, $ctx)
    {
        global $wpdb;
        $uid = (int) $ctx['user']->user_id;
        $rows = $wpdb->get_results($wpdb->prepare('SELECT * FROM ' . self::t('cgrants') . " WHERE user_id = %d AND state = 'on' ORDER BY id DESC", $uid));
        $grants = [];
        $names = [];
        foreach ($rows as $g) {
            $names[(int) $g->id] = $g->name;
            $grants[] = [
                'id' => (int) $g->id,
                'name' => $g->name,
                'perms' => self::clean_perms(json_decode((string) $g->perms, true)),
                'created' => $g->created_at . 'Z',
                'last_used' => $g->last_used ? $g->last_used . 'Z' : null,
                'uses' => (int) $g->uses,
            ];
        }
        $log = [];
        foreach ($wpdb->get_results($wpdb->prepare('SELECT * FROM ' . self::t('clog') . ' WHERE user_id = %d ORDER BY id DESC LIMIT 100', $uid)) as $l) {
            $log[] = ['at' => $l->at . 'Z', 'tool' => $l->tool, 'rw' => $l->rw, 'ok' => (int) $l->ok === 1, 'grant' => isset($names[(int) $l->grant_id]) ? $names[(int) $l->grant_id] : ''];
        }
        return ['url' => self::mcp_url(), 'grants' => $grants, 'log' => $log, 'tools' => ZNK_Claude_Tools::labels()];
    }

    /**
     * 3.16.0: attività create da Claude prima che il server le marcasse (d.by = 'claude').
     * Il contenuto è cifrato: si riconoscono dall'ora di creazione, che cade nei secondi di una
     * chiamata riuscita di attivita_crea o progetto_salva (il registro tiene le ultime 1000).
     */
    public static function app_made($req, $ctx)
    {
        global $wpdb;
        $uid = (int) $ctx['user']->user_id;
        $it = ZNK_DB::t('items');
        $lg = self::t('clog');
        $ids = $wpdb->get_col($wpdb->prepare(
            "SELECT DISTINCT i.id FROM $it i JOIN $lg l ON l.user_id = i.user_id
             WHERE i.user_id = %d AND i.kind = 'task' AND i.deleted_at IS NULL AND l.ok = 1 AND l.rw = 'w'
               AND l.tool IN ('attivita_crea', 'progetto_salva')
               AND i.created_at BETWEEN DATE_SUB(l.at, INTERVAL 20 SECOND) AND l.at",
            $uid
        ));
        return ['ids' => array_values(array_map('strval', $ids))];
    }

    private static function own($id, $ctx)
    {
        global $wpdb;
        return $wpdb->get_row($wpdb->prepare('SELECT * FROM ' . self::t('cgrants') . " WHERE id = %d AND user_id = %d AND state = 'on'", $id, $ctx['user']->user_id));
    }

    public static function app_perms($req, $ctx)
    {
        global $wpdb;
        $g = self::own((int) $req['id'], $ctx);
        if (!$g) {
            return self::werr('znk_404', 'Collegamento non trovato.', 404);
        }
        $p = $req->get_json_params();
        $p = is_array($p) ? $p : [];
        $perms = self::clean_perms(isset($p['perms']) ? $p['perms'] : null);
        $old = self::clean_perms(json_decode((string) $g->perms, true));
        // Togliere permessi è libero; per aggiungerne serve la password delle note.
        $more = false;
        foreach ($perms as $k => $v) {
            if (strlen($v) > strlen($old[$k])) {
                $more = true;
            }
        }
        if ($more) {
            $auth = isset($p['auth']) && is_string($p['auth']) ? $p['auth'] : '';
            if ($e = ZNK_Auth::verify_user_secret($ctx['user'], $auth, $ctx['user']->pw_auth)) {
                return $e;
            }
        }
        if (!array_filter($perms)) {
            return self::werr('znk_bad', 'Lascia almeno una sezione, oppure scollega.');
        }
        $wpdb->update(self::t('cgrants'), ['perms' => wp_json_encode($perms)], ['id' => $g->id]);
        return ['perms' => $perms];
    }

    public static function app_revoke($req, $ctx)
    {
        $g = self::own((int) $req['id'], $ctx);
        if ($g) {
            self::revoke((int) $g->id);
        }
        return ['ok' => true];
    }
}
