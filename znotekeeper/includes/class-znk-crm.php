<?php
if (!defined('ABSPATH')) {
    exit;
}

/**
 * CRM per agenti: attivazione per utente, organigramma (superiore) e ruolo «gestione catalogo».
 * I dati dei clienti restano cifrati nel browser; qui c'è solo chi può fare cosa.
 */
class ZNK_Crm
{
    const META = 'znk_crm';
    const DB_VERSION = '2';
    const MAX_DATA = 4 * 1024 * 1024;
    /** Tipi condivisi: catalogo (categorie, prodotti, listini), obiettivi, copie per i superiori. */
    const KINDS = ['category', 'product', 'pricelist', 'budget', 'sh', 'camp', 'lead', 'lrow', 'lcol', 'cfile'];

    public static function init()
    {
        add_action('admin_post_znk_crm', [__CLASS__, 'handle_admin']);
        if (get_option('znk_crm_db') !== self::DB_VERSION) {
            self::install();
        }
        add_action('rest_api_init', [__CLASS__, 'routes']);
    }

    public static function install()
    {
        global $wpdb;
        require_once ABSPATH . 'wp-admin/includes/upgrade.php';
        $c = $wpdb->get_charset_collate();
        $k = ZNK_DB::t('crm_keys');
        $s = ZNK_DB::t('crm_shared');
        dbDelta("CREATE TABLE $k (
  user_id BIGINT UNSIGNED NOT NULL,
  pub_enc TEXT NOT NULL,
  gk TEXT NULL,
  updated_at DATETIME NOT NULL,
  PRIMARY KEY  (user_id)
) $c;");
        dbDelta("CREATE TABLE $s (
  id VARCHAR(40) NOT NULL,
  kind VARCHAR(20) NOT NULL,
  owner_id BIGINT UNSIGNED NOT NULL,
  acl TEXT NULL,
  pid VARCHAR(40) NOT NULL DEFAULT '',
  ref VARCHAR(40) NOT NULL DEFAULT '',
  flag TINYINT UNSIGNED NOT NULL DEFAULT 0,
  data LONGTEXT NULL,
  rev INT UNSIGNED NOT NULL DEFAULT 1,
  seq BIGINT UNSIGNED NOT NULL DEFAULT 0,
  deleted TINYINT(1) NOT NULL DEFAULT 0,
  updated_by BIGINT UNSIGNED NOT NULL,
  updated_at DATETIME NOT NULL,
  PRIMARY KEY  (id),
  KEY seq (seq),
  KEY owner_id (owner_id),
  KEY pid (pid),
  KEY ref (ref)
) $c;");
        update_option('znk_crm_db', self::DB_VERSION);
    }

    /** Spazio cancellato: via la sua chiave e le sue copie per i superiori (catalogo e listini restano). */
    public static function delete_user($uid)
    {
        global $wpdb;
        $wpdb->delete(ZNK_DB::t('crm_keys'), ['user_id' => (int) $uid]);
        $wpdb->query($wpdb->prepare('UPDATE ' . ZNK_DB::t('crm_shared') . " SET deleted = 1, data = NULL, seq = %d WHERE owner_id = %d AND kind IN ('sh','budget')", self::next_seq(), (int) $uid));
        delete_user_meta((int) $uid, self::META);
    }

    // ===================== API (dati sempre cifrati nel browser) =====================

    private static function r($route, $methods, $cb)
    {
        register_rest_route(ZNK_REST::NS, $route, [
            'methods' => $methods,
            'callback' => function ($req) use ($cb) {
                $ctx = ZNK_Auth::session_from_request($req);
                if (is_wp_error($ctx)) {
                    return $ctx;
                }
                if (!empty($ctx['device']->scope)) {
                    return new WP_Error('znk_scope', 'Collegamento non valido per il CRM.', ['status' => 403]);
                }
                $uid = (int) $ctx['user']->user_id;
                if (!self::is_on($uid)) {
                    return new WP_Error('znk_crm_off', 'Il CRM non è attivo per il tuo utente.', ['status' => 403]);
                }
                return call_user_func([__CLASS__, $cb], $req, $uid);
            },
            'permission_callback' => '__return_true',
        ]);
    }

    public static function routes()
    {
        self::r('/crm/keys', 'GET', 'keys_get');
        self::r('/crm/keys/pub', 'POST', 'keys_pub');
        self::r('/crm/keys/init', 'POST', 'keys_init');
        self::r('/crm/keys/grant', 'POST', 'keys_grant');
        self::r('/crm/shared', 'GET', 'shared_get');
        self::r('/crm/shared', 'POST', 'shared_put');
        self::r('/crm/shared/item', 'GET', 'item_get');
        self::r('/crm/assign', 'POST', 'assign');
    }

    private static function err($code, $msg, $status = 400)
    {
        return new WP_Error($code, $msg, ['status' => $status]);
    }

    private static function json($req)
    {
        $p = $req->get_json_params();
        return is_array($p) ? $p : [];
    }

    public static function is_cat($uid)
    {
        return self::get($uid)['cat'] || user_can((int) $uid, 'manage_options');
    }

    private static function valid_box($b)
    {
        return is_array($b) && isset($b['iv'], $b['ct']) && is_string($b['iv']) && is_string($b['ct']) && strlen($b['ct']) < 4096 && (!isset($b['e']) || (is_string($b['e']) && strlen($b['e']) < 400));
    }

    public static function keys_get($req, $uid)
    {
        global $wpdb;
        $rows = $wpdb->get_results('SELECT user_id, pub_enc, gk FROM ' . ZNK_DB::t('crm_keys'), OBJECT_K);
        $members = [];
        foreach (array_keys(self::members()) as $id) {
            $r = isset($rows[$id]) ? $rows[$id] : null;
            $members[] = ['id' => $id, 'pub' => $r ? $r->pub_enc : null, 'has' => $r && $r->gk ? true : false];
        }
        $mine = isset($rows[$uid]) ? $rows[$uid] : null;
        $any = false;
        foreach ($rows as $r) {
            if ($r->gk) {
                $any = true;
                break;
            }
        }
        return ['uid' => $uid, 'pub' => $mine ? $mine->pub_enc : null, 'gk' => $mine && $mine->gk ? json_decode($mine->gk, true) : null, 'any' => $any, 'members' => $members];
    }

    public static function keys_pub($req, $uid)
    {
        global $wpdb;
        $p = self::json($req);
        $pub = isset($p['pub']) && is_string($p['pub']) && strlen($p['pub']) < 400 ? $p['pub'] : '';
        if (!$pub || base64_decode($pub, true) === false) {
            return self::err('znk_bad', 'Chiave non valida.');
        }
        $t = ZNK_DB::t('crm_keys');
        $cur = $wpdb->get_row($wpdb->prepare("SELECT pub_enc FROM $t WHERE user_id = %d", $uid));
        if ($cur && $cur->pub_enc === $pub) {
            return ['ok' => true];
        }
        // Chiave nuova (altro dispositivo o dati azzerati): la chiave di gruppo va riconsegnata da un collega.
        $wpdb->replace($t, ['user_id' => $uid, 'pub_enc' => $pub, 'gk' => null, 'updated_at' => ZNK_DB::now()]);
        return ['ok' => true];
    }

    public static function keys_init($req, $uid)
    {
        global $wpdb;
        $p = self::json($req);
        $t = ZNK_DB::t('crm_keys');
        if ((int) $wpdb->get_var("SELECT COUNT(*) FROM $t WHERE gk IS NOT NULL")) {
            return self::err('znk_exists', 'La chiave del CRM esiste già: attendi che un collega te la consegni.', 409);
        }
        if (!self::valid_box(isset($p['gk']) ? $p['gk'] : null)) {
            return self::err('znk_bad', 'Chiave non valida.');
        }
        $n = $wpdb->update($t, ['gk' => wp_json_encode($p['gk']), 'updated_at' => ZNK_DB::now()], ['user_id' => $uid]);
        return $n ? ['ok' => true] : self::err('znk_bad', 'Prima pubblica la tua chiave.');
    }

    public static function keys_grant($req, $uid)
    {
        global $wpdb;
        $t = ZNK_DB::t('crm_keys');
        if (!$wpdb->get_var($wpdb->prepare("SELECT gk FROM $t WHERE user_id = %d", $uid))) {
            return self::err('znk_nokey', 'Non hai ancora la chiave del CRM.', 403);
        }
        $p = self::json($req);
        $members = self::members();
        $done = 0;
        foreach (array_slice(isset($p['grants']) && is_array($p['grants']) ? $p['grants'] : [], 0, 200) as $g) {
            $to = isset($g['uid']) ? (int) $g['uid'] : 0;
            if (!$to || !isset($members[$to]) || !self::valid_box(isset($g['gk']) ? $g['gk'] : null) || !isset($g['pub'])) {
                continue;
            }
            // Solo a chi non ce l'ha, e solo per la chiave pubblica che il browser ha usato.
            $done += (int) $wpdb->query($wpdb->prepare("UPDATE $t SET gk = %s, updated_at = %s WHERE user_id = %d AND gk IS NULL AND pub_enc = %s", wp_json_encode($g['gk']), ZNK_DB::now(), $to, (string) $g['pub']));
        }
        return ['granted' => $done];
    }

    /** Chi può leggere un elemento condiviso. */
    private static function can_read($uid, $r, $team = null, $cat = null)
    {
        $cat = $cat === null ? self::is_cat($uid) : $cat;
        $team = $team === null ? self::team($uid) : $team;
        $acl = $r->acl ? json_decode($r->acl, true) : [];
        $acl = is_array($acl) ? array_map('intval', $acl) : [];
        switch ($r->kind) {
            case 'category':
            case 'product':
                return true;
            case 'pricelist':
                return $cat || in_array($uid, $acl, true) || (bool) array_intersect($acl, $team);
            case 'budget':
                return (int) $r->owner_id === $uid || in_array($uid, $acl, true) || (bool) array_intersect($acl, $team);
            case 'sh':
                return (int) $r->owner_id === $uid || in_array((int) $r->owner_id, $team, true);
        }
        return ZNK_Leads::can_read($uid, $r);
    }

    public static function shared_get($req, $uid)
    {
        global $wpdb;
        $t = ZNK_DB::t('crm_shared');
        $since = max(0, (int) $req->get_param('since'));
        $team = self::team($uid);
        $cat = self::is_cat($uid);
        $rows = $wpdb->get_results($wpdb->prepare("SELECT id, kind, owner_id, acl, pid, ref, flag, data, rev, seq, deleted, updated_by, updated_at FROM $t WHERE seq > %d AND kind <> 'cfile' ORDER BY seq LIMIT 3000", $since));
        $out = [];
        $max = $since;
        foreach ($rows as $r) {
            $max = max($max, (int) $r->seq);
            if (!$r->deleted && !self::can_read($uid, $r, $team, $cat)) {
                continue;
            }
            $out[] = ['id' => $r->id, 'kind' => $r->kind, 'owner' => (int) $r->owner_id, 'acl' => $r->acl ? json_decode($r->acl, true) : [], 'parent' => $r->pid, 'ref' => $r->ref, 'flag' => (int) $r->flag, 'data' => $r->deleted ? null : $r->data, 'rev' => (int) $r->rev, 'deleted' => (bool) $r->deleted, 'by' => (int) $r->updated_by, 'at' => $r->updated_at . 'Z'];
        }
        // Elenco completo di ciò che si può vedere ora (per togliere ciò che non è più assegnato).
        $alive = [];
        foreach ($wpdb->get_results("SELECT id, kind, owner_id, acl, pid, ref FROM $t WHERE deleted = 0 AND kind <> 'cfile' ORDER BY id") as $r) {
            if (self::can_read($uid, $r, $team, $cat)) {
                $alive[] = $r->id;
            }
        }
        $ah = md5(implode(',', $alive));
        $res = ['items' => $out, 'seq' => $max, 'more' => count($rows) === 3000, 'ah' => $ah];
        if ((string) $req->get_param('ah') !== $ah) {
            $res['alive'] = $alive;
        }
        return $res;
    }

    /** Un file archiviato in una campagna (cifrato): si scarica solo quando serve. */
    public static function item_get($req, $uid)
    {
        global $wpdb;
        $r = $wpdb->get_row($wpdb->prepare('SELECT * FROM ' . ZNK_DB::t('crm_shared') . " WHERE id = %s AND kind = 'cfile' AND deleted = 0", (string) $req->get_param('id')));
        if (!$r || !self::can_read($uid, $r)) {
            return self::err('znk_not_found', 'File non trovato.', 404);
        }
        return ['id' => $r->id, 'kind' => $r->kind, 'data' => $r->data];
    }

    private static function next_seq()
    {
        global $wpdb;
        $t = ZNK_DB::t('crm_shared');
        return 1 + (int) $wpdb->get_var("SELECT COALESCE(MAX(seq),0) FROM $t");
    }

    /** Scrive uno o più elementi: [{id, kind, data, acl?, deleted?, base_rev?}]. */
    public static function shared_put($req, $uid)
    {
        $p = self::json($req);
        return ['results' => self::put_items($uid, isset($p['items']) && is_array($p['items']) ? $p['items'] : [])];
    }

    /** Scrive in fila (una richiesta alla volta), così i numeri di sequenza e le prese in carico non si accavallano. */
    public static function put_items($uid, array $items)
    {
        global $wpdb;
        $lock = 'znkcrm' . md5(DB_NAME . ZNK_DB::t('crm_shared'));
        $got = $wpdb->get_var($wpdb->prepare('SELECT GET_LOCK(%s, 15)', $lock));
        try {
            return self::put_locked((int) $uid, $items);
        } finally {
            if ($got) {
                $wpdb->get_var($wpdb->prepare('SELECT RELEASE_LOCK(%s)', $lock));
            }
        }
    }

    private static function put_locked($uid, array $items)
    {
        global $wpdb;
        $t = ZNK_DB::t('crm_shared');
        ZNK_Leads::reset();
        $cat = self::is_cat($uid);
        $team = self::team($uid);
        $members = self::members();
        $res = [];
        foreach (array_slice($items, 0, 300) as $it) {
            $id = isset($it['id']) && is_string($it['id']) && preg_match('/^[A-Za-z0-9_-]{1,40}$/', $it['id']) ? $it['id'] : '';
            $kind = isset($it['kind']) && in_array($it['kind'], self::KINDS, true) ? $it['kind'] : '';
            $del = !empty($it['deleted']);
            $data = isset($it['data']) && is_string($it['data']) ? $it['data'] : '';
            if (!$id || !$kind || (!$del && ($data === '' || strlen($data) > self::MAX_DATA))) {
                $res[] = ['id' => $id, 'error' => 'znk_bad'];
                continue;
            }
            $cur = $wpdb->get_row($wpdb->prepare("SELECT * FROM $t WHERE id = %s", $id));
            if ($cur && $cur->kind !== $kind) {
                $res[] = ['id' => $id, 'error' => 'znk_kind'];
                continue;
            }
            $acl = isset($it['acl']) && is_array($it['acl']) ? array_values(array_unique(array_filter(array_map('intval', $it['acl']), function ($x) use ($members) {
                return isset($members[$x]);
            }))) : null;
            // Permessi di scrittura.
            $ok = false;
            if (in_array($kind, ['category', 'product', 'pricelist'], true)) {
                $ok = $cat;
            } elseif ($kind === 'budget') {
                // Il superiore scrive gli obiettivi dei suoi; l'acl è l'agente.
                $target = $acl !== null ? $acl : ($cur ? (array) json_decode($cur->acl, true) : []);
                $ok = $target && !array_diff(array_map('intval', $target), $team) && (!$cur || (int) $cur->owner_id === $uid || !array_diff(array_map('intval', (array) json_decode($cur->acl, true)), $team));
                $ok = $ok || user_can($uid, 'manage_options');
            } elseif ($kind === 'sh') {
                $ok = !$cur || (int) $cur->owner_id === $uid;
                $acl = null;
            } elseif (in_array($kind, ZNK_Leads::KINDS, true)) {
                $lid = function ($k) use ($it) {
                    return isset($it[$k]) && is_string($it[$k]) && preg_match('/^[A-Za-z0-9_-]{1,40}$/', $it[$k]) ? $it[$k] : '';
                };
                $n = ['id' => $id, 'kind' => $kind, 'parent' => $cur ? $cur->pid : $lid('parent'), 'ref' => $cur ? $cur->ref : $lid('ref'), 'flag' => isset($it['flag']) ? (int) $it['flag'] : null, 'acl' => $acl, 'del' => $del];
                $why = ZNK_Leads::check($uid, $cur, $n);
                if ($why !== true) {
                    $res[] = ['id' => $id, 'error' => $why];
                    continue;
                }
                $ok = true;
            }
            if (!$ok) {
                $res[] = ['id' => $id, 'error' => 'znk_forbidden'];
                continue;
            }
            if ($cur && isset($it['base_rev']) && (int) $it['base_rev'] !== (int) $cur->rev && empty($it['force'])) {
                $res[] = ['id' => $id, 'error' => 'znk_conflict', 'rev' => (int) $cur->rev];
                continue;
            }
            $row = [
                'kind' => $kind,
                'data' => $del ? null : $data,
                'deleted' => $del ? 1 : 0,
                'seq' => self::next_seq(),
                'updated_by' => $uid,
                'updated_at' => ZNK_DB::now(),
            ];
            if ($acl !== null) {
                $row['acl'] = wp_json_encode($acl);
            }
            $lead = in_array($kind, ZNK_Leads::KINDS, true);
            if ($lead && $n['flag'] !== null) {
                $row['flag'] = $n['flag'];
            }
            if ($cur) {
                $row['rev'] = (int) $cur->rev + 1;
                $done = $wpdb->update($t, $row, ['id' => $id]);
            } else {
                if ($lead) {
                    $row['pid'] = $n['parent'];
                    $row['ref'] = $n['ref'];
                }
                $row['id'] = $id;
                $row['owner_id'] = $uid;
                $row['rev'] = 1;
                if (!isset($row['acl'])) {
                    $row['acl'] = '[]';
                }
                $done = $wpdb->insert($t, $row);
            }
            if ($done === false) {
                $res[] = ['id' => $id, 'error' => 'znk_db'];
                continue;
            }
            if ($lead) {
                ZNK_Leads::after($cur, $n);
            }
            $res[] = ['id' => $id, 'rev' => $row['rev'], 'seq' => $row['seq']];
        }
        return $res;
    }

    /** Assegna un listino agli agenti (gestione catalogo: chiunque; superiore: solo i suoi). */
    public static function assign($req, $uid)
    {
        global $wpdb;
        $t = ZNK_DB::t('crm_shared');
        $p = self::json($req);
        $id = isset($p['id']) && is_string($p['id']) ? $p['id'] : '';
        $cur = $wpdb->get_row($wpdb->prepare("SELECT * FROM $t WHERE id = %s AND kind = 'pricelist' AND deleted = 0", $id));
        if (!$cur) {
            return self::err('znk_not_found', 'Listino non trovato.', 404);
        }
        $want = array_values(array_unique(array_map('intval', isset($p['uids']) && is_array($p['uids']) ? $p['uids'] : [])));
        $members = self::members();
        $want = array_values(array_filter($want, function ($x) use ($members) {
            return isset($members[$x]);
        }));
        $old = array_map('intval', (array) json_decode($cur->acl, true));
        if (!self::is_cat($uid)) {
            $team = self::team($uid);
            if (!self::can_read($uid, $cur, $team, false)) {
                return self::err('znk_forbidden', 'Non puoi assegnare questo listino.', 403);
            }
            // Il superiore cambia solo i suoi: gli altri restano come sono.
            $keep = array_diff($old, $team);
            $want = array_values(array_unique(array_merge($keep, array_intersect($want, $team))));
        }
        sort($want);
        $wpdb->update($t, ['acl' => wp_json_encode($want), 'seq' => self::next_seq(), 'updated_at' => ZNK_DB::now()], ['id' => $id]);
        return ['acl' => $want];
    }

    /** @return array{on:bool,boss:int,cat:bool} */
    public static function get($uid)
    {
        $m = get_user_meta((int) $uid, self::META, true);
        $m = is_array($m) ? $m : [];
        return ['on' => !empty($m['on']), 'boss' => isset($m['boss']) ? (int) $m['boss'] : 0, 'cat' => !empty($m['cat'])];
    }

    public static function is_on($uid)
    {
        return self::get($uid)['on'] && ZNK_Users::is_enabled($uid);
    }

    /** Tutti gli utenti con il CRM acceso: [id => conf]. */
    public static function members()
    {
        global $wpdb;
        $ids = $wpdb->get_col($wpdb->prepare("SELECT user_id FROM {$wpdb->usermeta} WHERE meta_key = %s", self::META));
        $out = [];
        foreach ($ids as $id) {
            $c = self::get($id);
            if ($c['on'] && ZNK_Users::is_enabled($id)) {
                $out[(int) $id] = $c;
            }
        }
        return $out;
    }

    /** Sottoposti diretti e indiretti di $uid (senza cicli). */
    public static function team($uid)
    {
        $all = self::members();
        $out = [];
        $q = [(int) $uid];
        while ($q) {
            $b = array_shift($q);
            foreach ($all as $id => $c) {
                if ($c['boss'] === $b && $id !== (int) $uid && !isset($out[$id])) {
                    $out[$id] = $c;
                    $q[] = $id;
                }
            }
        }
        return array_keys($out);
    }

    /** Catena dei superiori di $uid. */
    public static function bosses($uid)
    {
        $out = [];
        $c = self::get($uid);
        while ($c['boss'] && !in_array($c['boss'], $out, true) && $c['boss'] !== (int) $uid) {
            $out[] = $c['boss'];
            $c = self::get($c['boss']);
        }
        return $out;
    }

    /** Informazioni per l'app. */
    public static function me($uid)
    {
        $c = self::get($uid);
        if (!$c['on']) {
            return null;
        }
        $all = self::members();
        $people = [];
        foreach ($all as $id => $m) {
            $wp = get_userdata($id);
            if ($wp) {
                $people[] = ['id' => $id, 'name' => ZNK_Users::name($wp), 'boss' => $m['boss'], 'cat' => $m['cat']];
            }
        }
        return [
            'id' => (int) $uid,
            'boss' => $c['boss'],
            'cat' => $c['cat'] || user_can($uid, 'manage_options'),
            'team' => self::team($uid),
            'admin' => user_can($uid, 'manage_options'),
            'camp' => ZNK_Leads::can_create($uid),
            'people' => $people,
            'maps' => (string) get_option('znk_crm_maps_key', ''),
            'cal' => ['google' => ZNK_GTasks::client_id(), 'ms' => ZNK_Cal::client()],
        ];
    }

    public static function handle_admin()
    {
        if (!current_user_can('manage_options')) {
            wp_die('Non autorizzato.');
        }
        check_admin_referer('znk_crm');
        if (isset($_POST['maps_key'])) {
            $k = trim(sanitize_text_field(wp_unslash($_POST['maps_key'])));
            update_option('znk_crm_maps_key', preg_match('/^[A-Za-z0-9_-]{20,60}$/', $k) ? $k : '', false);
        }
        ZNK_Cal::handle_admin();
        $rows = isset($_POST['crm']) && is_array($_POST['crm']) ? wp_unslash($_POST['crm']) : [];
        foreach ($rows as $uid => $r) {
            $uid = (int) $uid;
            if (!get_userdata($uid)) {
                continue;
            }
            $boss = isset($r['boss']) ? (int) $r['boss'] : 0;
            if ($boss === $uid) {
                $boss = 0;
            }
            update_user_meta($uid, self::META, ['on' => !empty($r['on']) ? 1 : 0, 'boss' => $boss, 'cat' => !empty($r['cat']) ? 1 : 0]);
        }
        // Niente cicli: chi finirebbe sotto se stesso perde il superiore.
        foreach (array_keys($rows) as $uid) {
            $seen = [];
            $c = self::get($uid);
            $b = $c['boss'];
            while ($b) {
                if ($b === (int) $uid || isset($seen[$b])) {
                    update_user_meta((int) $uid, self::META, ['on' => $c['on'] ? 1 : 0, 'boss' => 0, 'cat' => $c['cat'] ? 1 : 0]);
                    break;
                }
                $seen[$b] = 1;
                $b = self::get($b)['boss'];
            }
        }
        wp_safe_redirect(add_query_arg(['page' => 'znotekeeper', 'tab' => 'crm', 'znk_msg' => 'crmsaved'], admin_url('users.php')));
        exit;
    }

    public static function admin_tab()
    {
        global $wpdb;
        $rows = $wpdb->get_results('SELECT user_id FROM ' . ZNK_DB::t('users') . ' WHERE enabled = 1', OBJECT_K);
        $users = array_values(array_filter(get_users(['orderby' => 'display_name', 'number' => 500]), function ($u) use ($rows) {
            return isset($rows[$u->ID]);
        }));
        echo '<p>Il CRM per agenti si accende per singolo utente. <b>Superiore</b> costruisce l\'organigramma: chi sta sopra vede appuntamenti, visite e opportunità dei sottoposti e dà loro obiettivi e listini. <b>Gestione catalogo</b> può modificare prodotti e listini (gli amministratori possono sempre).</p>';
        if (!$users) {
            echo '<p>Prima abilita qualche utente a ZNoteKeeper nella scheda Utenti.</p>';
            return;
        }
        echo '<form method="post" action="' . esc_url(admin_url('admin-post.php')) . '">';
        wp_nonce_field('znk_crm');
        echo '<input type="hidden" name="action" value="znk_crm">';
        echo '<table class="widefat striped" style="max-width:900px"><thead><tr><th>Utente</th><th>CRM</th><th>Superiore</th><th>Gestione catalogo</th></tr></thead><tbody>';
        foreach ($users as $u) {
            $c = self::get($u->ID);
            $id = (int) $u->ID;
            echo '<tr><td><strong>' . esc_html(ZNK_Users::name($u)) . '</strong><br><span class="description">' . esc_html($u->user_login) . '</span></td>';
            echo '<td><input type="hidden" name="crm[' . $id . '][x]" value="1"><label><input type="checkbox" name="crm[' . $id . '][on]" value="1"' . checked($c['on'], true, false) . '> Attivo</label></td>';
            echo '<td><select name="crm[' . $id . '][boss]"><option value="0">— nessuno —</option>';
            foreach ($users as $o) {
                if ($o->ID !== $u->ID) {
                    echo '<option value="' . (int) $o->ID . '"' . selected($c['boss'], (int) $o->ID, false) . '>' . esc_html(ZNK_Users::name($o)) . '</option>';
                }
            }
            echo '</select></td>';
            echo '<td><label><input type="checkbox" name="crm[' . $id . '][cat]" value="1"' . checked($c['cat'], true, false) . '> Sì</label></td></tr>';
        }
        echo '</tbody></table>';
        $mk = (string) get_option('znk_crm_maps_key', '');
        echo '<h2>Google Maps (mappa e giri)</h2><p>Facoltativa. Serve per posizionare i clienti, calcolare il giro più breve e mostrare la mappa. Senza chiave il giro si apre comunque in Google Maps, nell\'ordine scelto dall\'agente.</p>';
        echo '<p>In Google Cloud attiva <b>Geocoding API</b>, <b>Routes API</b> e <b>Maps Static API</b>, crea una chiave API e limitala ai siti web <code>' . esc_html(home_url('/*')) . '</code> e a quelle tre API. Gli indirizzi dei clienti vanno a Google direttamente dal browser dell\'agente, non passano dal sito.</p>';
        echo '<p><input class="regular-text" name="maps_key" value="' . esc_attr($mk) . '" placeholder="AIza…" autocomplete="off"></p>';
        ZNK_Cal::admin_html();
        echo '<p><button class="button button-primary">Salva</button></p></form>';
    }
}
