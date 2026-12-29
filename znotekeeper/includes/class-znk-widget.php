<?php
if (!defined('ABSPATH')) {
    exit;
}

/**
 * Widget Android delle attività (1.15.0).
 *
 * L'app Android è un «dispositivo» con ambito ridotto (scope = 'widget'):
 * - si collega dall'app web già sbloccata, con la password delle note. L'app web
 *   chiude la chiave dello spazio con una chiave di passaggio casuale che va al
 *   telefono solo nel link di collegamento; il sito tiene la chiave chiusa per
 *   15 minuti e la consegna una volta sola. Né il sito né il link da soli la aprono;
 * - con il suo token legge SOLO elenchi e attività (mai pagine, segreti, accessi,
 *   impostazioni) e scrive SOLO attività: spunta come completata e ne crea di
 *   nuove. Non modifica né elimina il contenuto di quelle esistenti;
 * - non riceve mai una sessione di sblocco: le altre chiamate dell'API le sono
 *   negate (ZNK_REST::r e ZNK_Auth::session_from_request).
 * Si scollega da Impostazioni › Dispositivi collegati come ogni altro dispositivo.
 *
 * Orologio (3.38.0): stessa cosa per l'app Wear OS (android-watch/), che si collega con un QR code
 * mostrato dall'orologio; vedi app/js/watch.js.
 *
 * Android Auto (2.7.0): con ?car=1 la stessa app legge anche riunioni, progetti e
 * azioni dei progetti (agenda in auto, «Naviga» verso il luogo, azioni assegnate) e
 * i nomi di taccuini/gruppi/sezioni del Diario; dal 3.7.0 anche appuntamenti, aziende e
 * contatti del CRM (giro del giorno, «Naviga» e «Chiama»); può creare SOLO pagine nuove dentro
 * una sezione esistente (appunti dettati in auto). Mai segreti, accessi, allegati,
 * disegni, impostazioni, né modifiche a pagine, riunioni o progetti esistenti.
 */
class ZNK_Widget
{
    const CLAIM_TTL = 15 * MINUTE_IN_SECONDS;

    public static function init()
    {
        add_action('rest_api_init', [__CLASS__, 'routes']);
    }

    public static function routes()
    {
        $ns = ZNK_REST::NS;
        // Dall'app web sbloccata.
        register_rest_route($ns, '/widget/pair', [
            'methods' => 'POST',
            'callback' => function ($req) {
                $ctx = ZNK_Auth::session_from_request($req);
                return is_wp_error($ctx) ? $ctx : self::pair($req, $ctx);
            },
            'permission_callback' => '__return_true',
        ]);
        // Dall'app Android.
        foreach ([
            ['/widget/claim', 'POST', 'claim'],
            ['/widget/tasks', 'GET', 'tasks'],
            ['/widget/items', 'POST', 'items'],
            ['/widget', 'DELETE', 'unpair'],
        ] as $r) {
            register_rest_route($ns, $r[0], [
                'methods' => $r[1],
                'callback' => function ($req) use ($r) {
                    $ctx = self::ctx($req);
                    return is_wp_error($ctx) ? $ctx : call_user_func([__CLASS__, $r[2]], $req, $ctx);
                },
                'permission_callback' => '__return_true', // il controllo vero è il token del widget
            ]);
        }
    }

    private static function err($code, $msg, $status = 400)
    {
        return new WP_Error($code, $msg, ['status' => $status]);
    }

    private static function ctx($req)
    {
        $ctx = ZNK_Auth::device_from_request($req);
        if (is_wp_error($ctx)) {
            return $ctx;
        }
        if ($ctx['device']->scope !== 'widget') {
            return self::err('znk_scope', 'Chiamata riservata al widget.', 403);
        }
        return $ctx;
    }

    private static function box($v)
    {
        return is_array($v) && isset($v['iv'], $v['ct']) && is_string($v['iv']) && is_string($v['ct'])
            && strlen($v['iv']) <= 40 && strlen($v['ct']) <= 200
            && preg_match('#^[A-Za-z0-9+/=]+$#', $v['iv'] . $v['ct']);
    }

    public static function pair($req, $ctx)
    {
        global $wpdb;
        $p = $req->get_json_params();
        $p = is_array($p) ? $p : [];
        $auth = isset($p['auth']) && is_string($p['auth']) ? $p['auth'] : '';
        if ($e = ZNK_Auth::verify_user_secret($ctx['user'], $auth, $ctx['user']->pw_auth)) {
            return $e;
        }
        if (!isset($p['wrapped']) || !self::box($p['wrapped'])) {
            return self::err('znk_bad', 'Dati non validi.');
        }
        // Orologio (3.38.0): ha scelto lui il token e nel QR code ne ha messo solo l'impronta; il token non passa dal telefono.
        $watch = isset($p['watch']) && is_string($p['watch']) ? $p['watch'] : '';
        if ($watch !== '' && !preg_match('/^[0-9a-f]{64}$/', $watch)) {
            return self::err('znk_bad', 'Dati non validi.');
        }
        if ($watch !== '' && $wpdb->get_var($wpdb->prepare('SELECT id FROM ' . ZNK_DB::t('devices') . ' WHERE token_hash = %s', $watch))) {
            return self::err('znk_bad', 'Questo codice è già stato usato: sull\'orologio creane uno nuovo.', 409);
        }
        $name = isset($p['name']) && is_string($p['name']) ? $p['name'] : '';
        $name = ($watch !== '' ? 'Galaxy Watch' : 'Widget Android') . ($name !== '' ? ' · ' . mb_substr(sanitize_text_field($name), 0, 60) : '');
        $tok = ZNK_Auth::create_device($ctx['user']->user_id, $name);
        $id = (int) $wpdb->insert_id;
        $wpdb->update(ZNK_DB::t('devices'), [
            'scope' => 'widget',
            'token_hash' => $watch !== '' ? $watch : ZNK_Secret::hash($tok),
            'wkey' => wp_json_encode(['w' => ['iv' => $p['wrapped']['iv'], 'ct' => $p['wrapped']['ct']], 'exp' => time() + self::CLAIM_TTL]),
        ], ['id' => $id]);
        $what = $watch !== '' ? 'orologio' : 'widget Android';
        ZNK_Users::notify($ctx['user']->user_id, $what . ' collegato', "È stato collegato un $what alle tue attività. Se non sei stato tu, scollegalo da Impostazioni › Sicurezza › Dispositivi collegati.");
        return $watch !== '' ? ['ok' => true] : ['token' => $tok];
    }

    /** Una volta sola, entro 15 minuti: la chiave dello spazio chiusa con la chiave di passaggio. */
    public static function claim($req, $ctx)
    {
        global $wpdb;
        $dev = $ctx['device'];
        $w = $dev->wkey ? json_decode($dev->wkey, true) : null;
        $wpdb->update(ZNK_DB::t('devices'), ['wkey' => null], ['id' => $dev->id]);
        if (!is_array($w) || empty($w['w']) || (int) $w['exp'] < time()) {
            $wpdb->delete(ZNK_DB::t('devices'), ['id' => $dev->id]);
            return self::err('znk_no_device', 'Collegamento scaduto o già usato: ripeti il collegamento da ZNoteKeeper › Impostazioni.', 401);
        }
        $u = get_userdata($dev->user_id);
        return ['wrapped' => $w['w'], 'name' => $u ? ZNK_Users::name($u) : ''];
    }

    private static function pending($ctx)
    {
        return !empty($ctx['device']->wkey);
    }

    public static function tasks($req, $ctx)
    {
        global $wpdb;
        if (self::pending($ctx)) {
            return self::err('znk_bad', 'Collegamento non completato.', 409);
        }
        $u = $ctx['user'];
        $t = ZNK_DB::t('items');
        $kinds = $req->get_param('car') ? "'list','task','meeting','project','pact','notebook','group','section','appt','company','contact'" : "'list','task'";
        $rows = $wpdb->get_results($wpdb->prepare("SELECT * FROM $t WHERE user_id = %d AND purged = 0 AND deleted_at IS NULL AND kind IN ($kinds)", $u->user_id));
        $items = [];
        foreach ($rows as $r) {
            $items[] = ZNK_REST::out_item($r);
        }
        return ['seq' => (int) $u->seq, 'items' => $items];
    }

    /** Attività: spunta (completata / da fare) e creazione di nuove. Pagine: solo nuove, dentro una sezione (appunti dall'auto). */
    public static function items($req, $ctx)
    {
        global $wpdb;
        if (self::pending($ctx)) {
            return self::err('znk_bad', 'Collegamento non completato.', 409);
        }
        $uid = (int) $ctx['user']->user_id;
        $t = ZNK_DB::t('items');
        $p = $req->get_json_params();
        $ops = is_array($p) && isset($p['ops']) && is_array($p['ops']) ? array_slice($p['ops'], 0, 50) : [];
        $out = [];
        $made = [];
        foreach ($ops as $op) {
            if (!is_array($op) || empty($op['id']) || !is_string($op['id'])) {
                continue;
            }
            $id = $op['id'];
            $cur = $wpdb->get_row($wpdb->prepare("SELECT kind, deleted_at, purged FROM $t WHERE user_id = %d AND id = %s", $uid, $id));
            $page = isset($op['kind']) && $op['kind'] === 'page';
            $clean = ['kind' => $page ? 'page' : 'task'];
            if ($cur && $page) {
                $out[] = ['id' => $id, 'error' => 'znk_scope', 'message' => 'Non consentito.'];
                continue;
            }
            if ($page) {
                $par = isset($op['parent_id']) && is_string($op['parent_id']) ? $op['parent_id'] : '';
                $pk = $par !== '' ? $wpdb->get_var($wpdb->prepare("SELECT kind FROM $t WHERE user_id = %d AND id = %s AND purged = 0 AND deleted_at IS NULL", $uid, $par)) : null;
                if ($pk !== 'section' || !isset($op['data']) || !is_string($op['data']) || strpos($op['data'], 'v1.') !== 0 || strlen($op['data']) > 200000) {
                    $out[] = ['id' => $id, 'error' => 'znk_bad', 'message' => 'Dati non validi.'];
                    continue;
                }
                $clean['parent_id'] = $par;
                $clean['data'] = $op['data'];
                if (isset($op['sort']) && is_numeric($op['sort'])) {
                    $clean['sort'] = $op['sort'];
                }
            } elseif ($cur) {
                if ($cur->kind !== 'task' || $cur->deleted_at || (int) $cur->purged) {
                    $out[] = ['id' => $id, 'error' => 'znk_scope', 'message' => 'Non consentito.'];
                    continue;
                }
                if (!array_key_exists('completed', $op)) {
                    $out[] = ['id' => $id, 'error' => 'znk_bad', 'message' => 'Non consentito.'];
                    continue;
                }
                $clean['completed'] = !empty($op['completed']);
                $clean['force'] = true;
            } else {
                $par = isset($op['parent_id']) && is_string($op['parent_id']) ? $op['parent_id'] : '';
                $pk = $par !== '' ? (isset($made[$par]) ? 'task' : $wpdb->get_var($wpdb->prepare("SELECT kind FROM $t WHERE user_id = %d AND id = %s AND purged = 0 AND deleted_at IS NULL", $uid, $par))) : null;
                if (!in_array($pk, ['list', 'task'], true) || !isset($op['data']) || !is_string($op['data']) || strpos($op['data'], 'v1.') !== 0 || strlen($op['data']) > 200000) {
                    $out[] = ['id' => $id, 'error' => 'znk_bad', 'message' => 'Dati non validi.'];
                    continue;
                }
                foreach (['parent_id', 'sort', 'due_at', 'remind_at', 'data'] as $k) {
                    if (array_key_exists($k, $op)) {
                        $clean[$k] = $op[$k];
                    }
                }
                $clean['completed'] = false;
            }
            $r = ZNK_REST::write_item($uid, $id, $clean);
            if (is_wp_error($r)) {
                $out[] = ['id' => $id, 'error' => $r->get_error_code(), 'message' => $r->get_error_message()];
            } else {
                if (!$cur) {
                    $made[$id] = true;
                }
                $out[] = $r;
            }
        }
        return ['results' => $out];
    }

    public static function unpair($req, $ctx)
    {
        global $wpdb;
        $wpdb->delete(ZNK_DB::t('devices'), ['id' => $ctx['device']->id]);
        return ['ok' => true];
    }
}
