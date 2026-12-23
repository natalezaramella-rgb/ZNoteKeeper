<?php
if (!defined('ABSPATH')) {
    exit;
}

/**
 * Diario condiviso con un link (3.24.0).
 *
 * Il proprietario sceglie un diario e crea un link. Chi ha il link lo apre senza
 * account, in sola lettura oppure (con il link di modifica) anche in scrittura.
 *
 * Come resta riservato:
 * - il browser del proprietario genera una chiave casuale K e ricopia il diario
 *   cifrato con K (AES-256-GCM) in una copia condivisa su questo sito;
 * - K sta solo nel frammento "#" del link, che i browser non mandano mai al sito:
 *   il sito conserva solo testo cifrato e l'impronta SHA-256 dei due gettoni
 *   (lettura: derivato da K; scrittura: un secondo segreto casuale W nel link);
 * - le modifiche degli ospiti restano nella copia condivisa finché l'app del
 *   proprietario, alla prima sincronizzazione, le riporta nel suo diario (cifrato
 *   con la sua chiave). Ciò che un ospite elimina va nel Cestino del proprietario.
 */
class ZNK_Share
{
    const DB_VERSION = '1';
    const MAX_SHARE_BYTES = 209715200; // 200 MB per diario condiviso
    const MAX_ITEM = 15728640; // 15 MB per elemento (allegati e immagini già cifrati in base64)
    const MAX_GUEST_PER_HOUR = 1200; // scritture degli ospiti per ora e per diario
    const MAX_SHARES = 50;

    public static function t($n)
    {
        return ZNK_DB::t($n);
    }

    public static function init()
    {
        if (get_option('znk_share_db') !== self::DB_VERSION) {
            self::install();
        }
        add_action('rest_api_init', [__CLASS__, 'routes']);
        add_action('init', [__CLASS__, 'add_rewrites']);
        add_action('template_redirect', [__CLASS__, 'dispatch'], 0);
    }

    public static function install()
    {
        global $wpdb;
        require_once ABSPATH . 'wp-admin/includes/upgrade.php';
        $c = $wpdb->get_charset_collate();
        $s = self::t('shares');
        $i = self::t('share_items');
        dbDelta("CREATE TABLE $s (
  sid VARCHAR(32) NOT NULL,
  user_id BIGINT UNSIGNED NOT NULL,
  nb_id VARCHAR(40) NOT NULL,
  rhash CHAR(64) NOT NULL,
  whash CHAR(64) NULL,
  seq BIGINT UNSIGNED NOT NULL DEFAULT 0,
  bytes BIGINT UNSIGNED NOT NULL DEFAULT 0,
  g_hour_start DATETIME NULL,
  g_hour_count INT NOT NULL DEFAULT 0,
  last_guest_at DATETIME NULL,
  last_owner_at DATETIME NULL,
  created_at DATETIME NOT NULL,
  PRIMARY KEY  (sid),
  KEY user_nb (user_id,nb_id)
) $c;");
        dbDelta("CREATE TABLE $i (
  sid VARCHAR(32) NOT NULL,
  id VARCHAR(40) NOT NULL,
  seq BIGINT UNSIGNED NOT NULL DEFAULT 0,
  h VARCHAR(64) NOT NULL DEFAULT '',
  by_g TINYINT(1) NOT NULL DEFAULT 0,
  lazy TINYINT(1) NOT NULL DEFAULT 0,
  deleted TINYINT(1) NOT NULL DEFAULT 0,
  size INT UNSIGNED NOT NULL DEFAULT 0,
  data LONGTEXT NULL,
  updated_at DATETIME NOT NULL,
  PRIMARY KEY  (sid,id),
  KEY sid_seq (sid,seq)
) $c;");
        update_option('znk_share_db', self::DB_VERSION);
    }

    public static function drop()
    {
        global $wpdb;
        $wpdb->query('DROP TABLE IF EXISTS ' . self::t('share_items'));
        $wpdb->query('DROP TABLE IF EXISTS ' . self::t('shares'));
        delete_option('znk_share_db');
    }

    public static function delete_user($uid)
    {
        global $wpdb;
        $sids = $wpdb->get_col($wpdb->prepare('SELECT sid FROM ' . self::t('shares') . ' WHERE user_id = %d', $uid));
        foreach ($sids as $sid) {
            self::delete_share($sid);
        }
    }

    private static function delete_share($sid)
    {
        global $wpdb;
        $wpdb->delete(self::t('share_items'), ['sid' => $sid]);
        $wpdb->delete(self::t('shares'), ['sid' => $sid]);
    }

    // ===================== Pagina pubblica =====================

    public static function add_rewrites()
    {
        add_rewrite_rule('^znotekeeper/condiviso/?$', 'index.php?znk=shared', 'top');
    }

    public static function page_url()
    {
        return ZNK_App::pretty() ? home_url('/znotekeeper/condiviso/') : add_query_arg('znk', 'shared', home_url('/'));
    }

    public static function dispatch()
    {
        if (get_query_var('znk') !== 'shared') {
            return;
        }
        nocache_headers();
        $site = wp_specialchars_decode(get_bloginfo('name'), ENT_QUOTES);
        $u = function ($rel) {
            return ZNK_URL . 'app/' . $rel . '?v=' . ZNK_VERSION;
        };
        // L'editor dell'app usa store.js: in questa pagina lo sostituisce share-store.js (mappa degli import).
        $base = (string) wp_parse_url(ZNK_URL, PHP_URL_PATH);
        $map = wp_json_encode(['imports' => [$base . 'app/js/store.js' => $base . 'app/share/share-store.js?v=' . ZNK_VERSION]], JSON_UNESCAPED_SLASHES);
        $mh = base64_encode(hash('sha256', $map, true));
        header('Content-Type: text/html; charset=utf-8');
        header('X-Content-Type-Options: nosniff');
        header('Referrer-Policy: no-referrer');
        header('X-Frame-Options: DENY');
        header('X-Robots-Tag: noindex, nofollow');
        header('Permissions-Policy: camera=(), microphone=(), geolocation=()');
        header("Content-Security-Policy: default-src 'self'; script-src 'self' 'sha256-" . $mh . "'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
        $cfg = ['rest' => esc_url_raw(rest_url('znk/v1/')), 'site' => $site, 'version' => ZNK_VERSION];
        $style = ZNK_Style::app_css();
        echo '<!doctype html><html lang="it"><head><meta charset="utf-8">';
        echo '<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover,interactive-widget=resizes-content">';
        echo '<meta name="robots" content="noindex,nofollow"><meta name="referrer" content="no-referrer">';
        echo '<title>Diario condiviso · ' . esc_html($site) . '</title>';
        echo '<link rel="icon" href="' . esc_url($u('icons/favicon.svg')) . '" type="image/svg+xml">';
        echo '<link rel="stylesheet" href="' . esc_url($u('app.css')) . '">';
        echo '<link rel="stylesheet" href="' . esc_url($u('share/share.css')) . '">';
        if ($style !== '') {
            echo '<style id="znk-style">' . str_replace('</', '<\\/', $style) . '</style>';
        }
        echo '<script type="importmap">' . $map . '</script>';
        echo '<script type="application/json" id="znk-config">' . wp_json_encode($cfg, JSON_HEX_TAG | JSON_HEX_AMP) . '</script>';
        echo '</head><body class="shared-nb"><div id="app" class="app"><div class="boot"><div class="logo">ZN</div><p>Apro il diario condiviso…</p></div></div>';
        echo '<div id="overlay"></div><div id="toastRoot" class="toast-root"></div>';
        echo '<noscript><p style="padding:20px">Per aprire il diario serve JavaScript attivo.</p></noscript>';
        foreach (['vendor/marked.umd.js', 'vendor/purify.min.js', 'vendor/turndown.browser.umd.js', 'vendor/turndown-plugin-gfm.js'] as $v) {
            echo '<script src="' . esc_url($u($v)) . '"></script>';
        }
        echo '<script type="module" src="' . esc_url($u('share/share-view.js')) . '"></script>';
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
            ['/share', 'GET', 'o_list'],
            ['/share', 'POST', 'o_create'],
            ['/share/(?P<sid>[A-Za-z0-9_-]{16,32})/write', 'POST', 'o_write'],
            ['/share/(?P<sid>[A-Za-z0-9_-]{16,32})', 'DELETE', 'o_delete'],
            ['/share/(?P<sid>[A-Za-z0-9_-]{16,32})/state', 'GET', 'o_state'],
            ['/share/(?P<sid>[A-Za-z0-9_-]{16,32})/item', 'POST', 'o_item'],
            ['/share/(?P<sid>[A-Za-z0-9_-]{16,32})/put', 'POST', 'o_put'],
            ['/share/(?P<sid>[A-Za-z0-9_-]{16,32})/ack', 'POST', 'o_ack'],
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
                    return call_user_func([$c, $r[2]], $req, (int) $ctx['user']->user_id);
                },
            ]);
        }
        // ospiti: gettoni del link nelle intestazioni
        foreach (['sync' => 'g_sync', 'item' => 'g_item', 'put' => 'g_put'] as $p => $m) {
            register_rest_route($ns, '/shared/' . $p, [
                'methods' => 'POST',
                'permission_callback' => $pub,
                'callback' => [$c, $m],
            ]);
        }
    }

    private static function err($code, $msg, $status = 400)
    {
        return new WP_Error($code, $msg, ['status' => $status]);
    }

    private static function body($req)
    {
        $p = $req->get_json_params();
        return is_array($p) ? $p : [];
    }

    private static function valid_id($id)
    {
        return is_string($id) && preg_match('/^[A-Za-z0-9_-]{1,40}$/', $id);
    }

    private static function valid_hash($h)
    {
        return is_string($h) && preg_match('/^[a-f0-9]{64}$/', $h);
    }

    private static function share($sid)
    {
        global $wpdb;
        return $wpdb->get_row($wpdb->prepare('SELECT * FROM ' . self::t('shares') . ' WHERE sid = %s', $sid));
    }

    private static function own($req, $uid)
    {
        $sid = (string) $req['sid'];
        $s = self::share($sid);
        if (!$s || (int) $s->user_id !== $uid) {
            return self::err('znk_not_found', 'Condivisione non trovata.', 404);
        }
        return $s;
    }

    private static function next_seq($sid)
    {
        global $wpdb;
        $t = self::t('shares');
        $wpdb->query($wpdb->prepare("UPDATE $t SET seq = LAST_INSERT_ID(seq + 1) WHERE sid = %s", $sid));
        return (int) $wpdb->get_var('SELECT LAST_INSERT_ID()');
    }

    private static function out_share($s)
    {
        global $wpdb;
        $n = (int) $wpdb->get_var($wpdb->prepare('SELECT COUNT(*) FROM ' . self::t('share_items') . ' WHERE sid = %s AND deleted = 0', $s->sid));
        $g = (int) $wpdb->get_var($wpdb->prepare('SELECT COUNT(*) FROM ' . self::t('share_items') . ' WHERE sid = %s AND by_g = 1', $s->sid));
        return [
            'sid' => $s->sid,
            'nb_id' => $s->nb_id,
            'write' => !empty($s->whash),
            'items' => $n,
            'pending' => $g,
            'bytes' => (int) $s->bytes,
            'created_at' => $s->created_at . 'Z',
            'last_guest_at' => $s->last_guest_at ? $s->last_guest_at . 'Z' : null,
            'last_owner_at' => $s->last_owner_at ? $s->last_owner_at . 'Z' : null,
        ];
    }

    // ---------- proprietario ----------

    public static function o_list($req, $uid)
    {
        global $wpdb;
        $rows = $wpdb->get_results($wpdb->prepare('SELECT * FROM ' . self::t('shares') . ' WHERE user_id = %d ORDER BY created_at', $uid));
        return ['shares' => array_map([__CLASS__, 'out_share'], $rows), 'url' => self::page_url()];
    }

    public static function o_create($req, $uid)
    {
        global $wpdb;
        $p = self::body($req);
        $nb = isset($p['nb_id']) ? $p['nb_id'] : '';
        $rh = isset($p['rhash']) ? $p['rhash'] : '';
        $wh = isset($p['whash']) ? $p['whash'] : null;
        if (!self::valid_id($nb) || !self::valid_hash($rh) || ($wh !== null && !self::valid_hash($wh))) {
            return self::err('znk_bad', 'Dati della condivisione non validi.');
        }
        $n = (int) $wpdb->get_var($wpdb->prepare('SELECT COUNT(*) FROM ' . self::t('shares') . ' WHERE user_id = %d', $uid));
        if ($n >= self::MAX_SHARES) {
            return self::err('znk_limit', 'Hai già troppi diari condivisi.');
        }
        // un solo link per diario: uno nuovo sostituisce il precedente
        $old = $wpdb->get_col($wpdb->prepare('SELECT sid FROM ' . self::t('shares') . ' WHERE user_id = %d AND nb_id = %s', $uid, $nb));
        foreach ($old as $sid) {
            self::delete_share($sid);
        }
        $sid = rtrim(strtr(base64_encode(random_bytes(16)), '+/', '-_'), '=');
        $wpdb->insert(self::t('shares'), [
            'sid' => $sid, 'user_id' => $uid, 'nb_id' => $nb, 'rhash' => $rh, 'whash' => $wh,
            'seq' => 0, 'bytes' => 0, 'created_at' => ZNK_DB::now(),
        ]);
        return ['sid' => $sid, 'url' => self::page_url(), 'share' => self::out_share(self::share($sid))];
    }

    public static function o_write($req, $uid)
    {
        global $wpdb;
        $s = self::own($req, $uid);
        if (is_wp_error($s)) {
            return $s;
        }
        $p = self::body($req);
        $wh = isset($p['whash']) ? $p['whash'] : null;
        if ($wh !== null && !self::valid_hash($wh)) {
            return self::err('znk_bad', 'Gettone non valido.');
        }
        $wpdb->update(self::t('shares'), ['whash' => $wh], ['sid' => $s->sid]);
        return ['share' => self::out_share(self::share($s->sid))];
    }

    public static function o_delete($req, $uid)
    {
        $s = self::own($req, $uid);
        if (is_wp_error($s)) {
            return $s;
        }
        self::delete_share($s->sid);
        return ['deleted' => true];
    }

    /** Stato della copia condivisa: impronte di tutti gli elementi e i dati di quelli cambiati dagli ospiti. */
    public static function o_state($req, $uid)
    {
        global $wpdb;
        $s = self::own($req, $uid);
        if (is_wp_error($s)) {
            return $s;
        }
        $rows = $wpdb->get_results($wpdb->prepare('SELECT id, seq, h, by_g, lazy, deleted, size, IF(by_g = 1 AND lazy = 0, data, NULL) AS data FROM ' . self::t('share_items') . ' WHERE sid = %s', $s->sid));
        $wpdb->update(self::t('shares'), ['last_owner_at' => ZNK_DB::now()], ['sid' => $s->sid]);
        return ['seq' => (int) $s->seq, 'items' => array_map(function ($r) {
            return ['id' => $r->id, 'seq' => (int) $r->seq, 'h' => $r->h, 'g' => (int) $r->by_g, 'lazy' => (int) $r->lazy, 'del' => (int) $r->deleted, 'size' => (int) $r->size, 'data' => $r->data];
        }, $rows)];
    }

    public static function o_item($req, $uid)
    {
        $s = self::own($req, $uid);
        if (is_wp_error($s)) {
            return $s;
        }
        return self::item_data($s, self::body($req));
    }

    public static function o_put($req, $uid)
    {
        $s = self::own($req, $uid);
        if (is_wp_error($s)) {
            return $s;
        }
        $p = self::body($req);
        return self::apply_ops($s, isset($p['ops']) ? $p['ops'] : null, false);
    }

    /** Il proprietario ha riportato nel suo diario le modifiche degli ospiti. */
    public static function o_ack($req, $uid)
    {
        global $wpdb;
        $s = self::own($req, $uid);
        if (is_wp_error($s)) {
            return $s;
        }
        $p = self::body($req);
        $list = isset($p['ids']) && is_array($p['ids']) ? array_slice($p['ids'], 0, 2000) : [];
        $n = 0;
        foreach ($list as $a) {
            if (!is_array($a) || !self::valid_id($a['id'] ?? '')) {
                continue;
            }
            $n += (int) $wpdb->query($wpdb->prepare('UPDATE ' . self::t('share_items') . ' SET by_g = 0 WHERE sid = %s AND id = %s AND seq = %d', $s->sid, $a['id'], (int) ($a['seq'] ?? 0)));
        }
        return ['acked' => $n];
    }

    // ---------- ospiti ----------

    /** Riconosce il link: X-ZNK-Share = "<sid>.<gettone di lettura>", X-ZNK-Share-W = gettone di scrittura. */
    private static function guest($req, $write = false)
    {
        $h = (string) $req->get_header('x_znk_share');
        if (!preg_match('/^([A-Za-z0-9_-]{16,32})\.([A-Za-z0-9_-]{43})$/', $h, $m)) {
            return self::err('znk_share_bad', 'Link non valido.', 401);
        }
        $s = self::share($m[1]);
        if (!$s || !hash_equals($s->rhash, hash('sha256', $m[2]))) {
            return self::err('znk_share_gone', 'Questo link non è più attivo: chiedi un link nuovo a chi te l\'ha mandato.', 404);
        }
        if (!ZNK_Users::is_enabled((int) $s->user_id)) {
            return self::err('znk_share_gone', 'Questo diario non è più condiviso.', 404);
        }
        $w = (string) $req->get_header('x_znk_share_w');
        $can = !empty($s->whash) && preg_match('/^[A-Za-z0-9_-]{43}$/', $w) && hash_equals($s->whash, hash('sha256', $w));
        if ($write && !$can) {
            return self::err('znk_share_ro', 'Questo link permette solo di leggere.', 403);
        }
        $s->can_write = $can;
        return $s;
    }

    public static function g_sync($req)
    {
        global $wpdb;
        $s = self::guest($req);
        if (is_wp_error($s)) {
            return $s;
        }
        $p = self::body($req);
        $since = max(0, (int) ($p['since'] ?? 0));
        $rows = $wpdb->get_results($wpdb->prepare('SELECT id, seq, h, lazy, deleted, size, IF(lazy = 1, NULL, data) AS data FROM ' . self::t('share_items') . ' WHERE sid = %s AND seq > %d' . ($since ? '' : ' AND deleted = 0') . ' ORDER BY seq', $s->sid, $since));
        return [
            'write' => (bool) $s->can_write,
            'seq' => (int) $s->seq,
            'full' => $since === 0,
            'items' => array_map(function ($r) {
                return ['id' => $r->id, 'seq' => (int) $r->seq, 'h' => $r->h, 'lazy' => (int) $r->lazy, 'del' => (int) $r->deleted, 'size' => (int) $r->size, 'data' => $r->data];
            }, $rows),
        ];
    }

    public static function g_item($req)
    {
        $s = self::guest($req);
        if (is_wp_error($s)) {
            return $s;
        }
        return self::item_data($s, self::body($req));
    }

    public static function g_put($req)
    {
        global $wpdb;
        $s = self::guest($req, true);
        if (is_wp_error($s)) {
            return $s;
        }
        $p = self::body($req);
        $ops = isset($p['ops']) && is_array($p['ops']) ? $p['ops'] : null;
        // limite di scritture per ora
        $now = time();
        $start = $s->g_hour_start ? strtotime($s->g_hour_start . ' UTC') : 0;
        $count = ($now - $start) < HOUR_IN_SECONDS ? (int) $s->g_hour_count : 0;
        if ($count + count((array) $ops) > self::MAX_GUEST_PER_HOUR) {
            return self::err('znk_share_limit', 'Troppe modifiche in poco tempo: riprova tra qualche minuto.', 429);
        }
        $wpdb->update(self::t('shares'), [
            'g_hour_start' => $count ? $s->g_hour_start : ZNK_DB::now(),
            'g_hour_count' => $count + count((array) $ops),
            'last_guest_at' => ZNK_DB::now(),
        ], ['sid' => $s->sid]);
        return self::apply_ops($s, $ops, true);
    }

    // ---------- comune ----------

    private static function item_data($s, $p)
    {
        global $wpdb;
        $id = $p['id'] ?? '';
        if (!self::valid_id($id)) {
            return self::err('znk_bad', 'Elemento non valido.');
        }
        $r = $wpdb->get_row($wpdb->prepare('SELECT id, seq, data, deleted FROM ' . self::t('share_items') . ' WHERE sid = %s AND id = %s', $s->sid, $id));
        if (!$r || $r->deleted) {
            return self::err('znk_not_found', 'Elemento non trovato.', 404);
        }
        return ['id' => $r->id, 'seq' => (int) $r->seq, 'data' => $r->data];
    }

    /**
     * Scrive elementi nella copia condivisa. Ogni operazione: id, h (impronta HMAC fatta con K),
     * data (cifrato), lazy, del, if_seq (facoltativo: scrive solo se l'elemento è ancora a quella versione).
     */
    private static function apply_ops($s, $ops, $guest)
    {
        global $wpdb;
        if (!is_array($ops) || count($ops) > 500) {
            return self::err('znk_bad', 'Operazioni non valide.');
        }
        $t = self::t('share_items');
        $done = [];
        $skipped = [];
        $bytes = (int) $s->bytes;
        foreach ($ops as $o) {
            if (!is_array($o) || !self::valid_id($o['id'] ?? '')) {
                continue;
            }
            $id = $o['id'];
            $del = !empty($o['del']);
            $data = $del ? null : ($o['data'] ?? '');
            $h = $o['h'] ?? '';
            if (!$del && (!is_string($data) || $data === '' || strlen($data) > self::MAX_ITEM || !preg_match('/^[a-z0-9]{1,3}\.[A-Za-z0-9+\/=]+$/', $data))) {
                $skipped[] = $id;
                continue;
            }
            if (!is_string($h) || !preg_match('/^[A-Za-z0-9_-]{0,64}$/', $h)) {
                $skipped[] = $id;
                continue;
            }
            $cur = $wpdb->get_row($wpdb->prepare("SELECT seq, size, by_g, deleted FROM $t WHERE sid = %s AND id = %s", $s->sid, $id));
            if (array_key_exists('if_seq', $o) && $o['if_seq'] !== null && (int) $o['if_seq'] !== ($cur ? (int) $cur->seq : 0)) {
                $skipped[] = $id;
                continue;
            }
            if ($del && (!$cur || $cur->deleted)) {
                continue;
            }
            $size = $del ? 0 : strlen($data);
            $nb = $bytes - ($cur ? (int) $cur->size : 0) + $size;
            if ($nb > self::MAX_SHARE_BYTES) {
                return self::err('znk_share_full', 'Il diario condiviso ha raggiunto lo spazio massimo (200 MB).', 413);
            }
            $bytes = $nb;
            $seq = self::next_seq($s->sid);
            $row = [
                'seq' => $seq, 'h' => $h, 'by_g' => $guest ? 1 : 0, 'lazy' => !empty($o['lazy']) ? 1 : 0,
                'deleted' => $del ? 1 : 0, 'size' => $size, 'data' => $data, 'updated_at' => ZNK_DB::now(),
            ];
            if ($cur) {
                $wpdb->update($t, $row, ['sid' => $s->sid, 'id' => $id]);
            } else {
                $wpdb->insert($t, $row + ['sid' => $s->sid, 'id' => $id]);
            }
            $done[] = ['id' => $id, 'seq' => $seq];
        }
        $wpdb->update(self::t('shares'), ['bytes' => $bytes], ['sid' => $s->sid]);
        return ['done' => $done, 'skipped' => $skipped];
    }
}
