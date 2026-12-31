<?php
if (!defined('ABSPATH')) {
    exit;
}

/**
 * CRM › Lead e campagne: chi può vedere e scrivere gli elementi condivisi delle campagne.
 *
 * Tipi (tabella crm_shared, contenuto cifrato con la chiave di gruppo del CRM):
 *  camp  campagna; owner = chi l'ha lanciata, acl = agenti che ci lavorano, flag 1 = chiusa
 *  lead  azienda da contattare, una sola volta anche se passa in più campagne (dati e valori delle colonne)
 *  lrow  riga di una campagna: pid = campagna, ref = lead, acl = [agente che l'ha in carico],
 *        flag 0 in lavorazione, 1 scarto proposto, 2 qualificato (acl = agente del prospect), 3 scartato
 *  lcol  colonna di analisi dell'elenco comune
 *  cfile file caricato in una campagna (pid); non viaggia con la sincronizzazione, si scarica a richiesta
 *
 * In chiaro ci sono solo gli id, chi ha in carico la riga e lo stato: servono al sito per far rispettare le regole.
 */
class ZNK_Leads
{
    const KINDS = ['camp', 'lead', 'lrow', 'lcol', 'cfile'];

    private static $scope = [];

    public static function reset()
    {
        self::$scope = [];
    }

    public static function is_admin($uid)
    {
        return user_can((int) $uid, 'manage_options');
    }

    /** Può lanciare campagne chi ha una squadra, chi non ha superiori e gli amministratori. */
    public static function can_create($uid)
    {
        return self::is_admin($uid) || !ZNK_Crm::get($uid)['boss'] || (bool) ZNK_Crm::team($uid);
    }

    public static function ints($json)
    {
        $a = is_array($json) ? $json : json_decode((string) $json, true);
        return is_array($a) ? array_values(array_map('intval', $a)) : [];
    }

    /** Campagne visibili a $uid: [id => ['m' => gestisce, 'acl' => [...], 'owner' => n, 'closed' => bool]]. */
    public static function camps($uid)
    {
        global $wpdb;
        $uid = (int) $uid;
        if (isset(self::$scope[$uid]['camps'])) {
            return self::$scope[$uid]['camps'];
        }
        $team = ZNK_Crm::team($uid);
        $adm = self::is_admin($uid);
        $out = [];
        foreach ($wpdb->get_results('SELECT id, owner_id, acl, flag FROM ' . ZNK_DB::t('crm_shared') . " WHERE kind = 'camp' AND deleted = 0") as $r) {
            $own = (int) $r->owner_id;
            $m = $adm || $own === $uid || in_array($own, $team, true);
            $acl = self::ints($r->acl);
            if ($m || in_array($uid, $acl, true)) {
                $out[$r->id] = ['m' => $m, 'acl' => $acl, 'owner' => $own, 'closed' => (int) $r->flag === 1];
            }
        }
        return self::$scope[$uid]['camps'] = $out;
    }

    /** Lead presenti nelle campagne visibili a $uid: [id => true]. */
    private static function lead_set($uid)
    {
        global $wpdb;
        $uid = (int) $uid;
        if (isset(self::$scope[$uid]['leads'])) {
            return self::$scope[$uid]['leads'];
        }
        $out = [];
        $ids = array_keys(self::camps($uid));
        if ($ids) {
            $in = implode(',', array_fill(0, count($ids), '%s'));
            foreach ($wpdb->get_col($wpdb->prepare('SELECT DISTINCT ref FROM ' . ZNK_DB::t('crm_shared') . " WHERE kind = 'lrow' AND deleted = 0 AND pid IN ($in)", $ids)) as $x) {
                $out[$x] = true;
            }
        }
        return self::$scope[$uid]['leads'] = $out;
    }

    public static function can_read($uid, $r)
    {
        switch ($r->kind) {
            case 'lcol':
                return true;
            case 'camp':
                return isset(self::camps($uid)[$r->id]);
            case 'lrow':
            case 'cfile':
                return isset(self::camps($uid)[$r->pid]);
            case 'lead':
                return (int) $r->owner_id === (int) $uid || isset(self::lead_set($uid)[$r->id]);
        }
        return false;
    }

    /**
     * Permesso di scrittura. $cur = riga attuale o null; $n = ['id','kind','parent','ref','flag','acl','del'].
     * Restituisce true oppure un codice di errore. Può correggere $n (acl ammessi).
     */
    public static function check($uid, $cur, array &$n)
    {
        $uid = (int) $uid;
        $camps = self::camps($uid);
        switch ($n['kind']) {
            case 'lcol':
                return self::can_create($uid) ? true : 'znk_forbidden';

            case 'camp':
                if ($cur && !$cur->deleted) {
                    if (empty($camps[$cur->id]['m'])) {
                        return 'znk_forbidden';
                    }
                } elseif ($cur || !self::can_create($uid)) {
                    return 'znk_forbidden';
                }
                if ($n['acl'] !== null) {
                    $may = array_merge(ZNK_Crm::team($uid), [$uid], $cur ? self::ints($cur->acl) : []);
                    if (!self::is_admin($uid) && array_diff($n['acl'], $may)) {
                        return 'znk_forbidden';
                    }
                }
                $n['flag'] = $n['flag'] === null ? null : ($n['flag'] ? 1 : 0);
                return true;

            case 'cfile':
                $c = isset($camps[$n['parent']]) ? $camps[$n['parent']] : null;
                return $c && $c['m'] ? true : 'znk_forbidden';

            case 'lead':
                if ($n['del']) {
                    return 'znk_forbidden'; // un lead sparisce solo con l'ultima campagna che lo contiene
                }
                return self::may_lead($uid, $cur) ? true : 'znk_forbidden';

            case 'lrow':
                return self::check_row($uid, $cur, $n, $camps);
        }
        return 'znk_forbidden';
    }

    private static function check_row($uid, $cur, array &$n, array $camps)
    {
        global $wpdb;
        $c = isset($camps[$n['parent']]) ? $camps[$n['parent']] : null;
        if (!$c || ($cur && $cur->deleted)) {
            return 'znk_forbidden';
        }
        $was = $cur ? self::ints($cur->acl) : [];
        $wasf = $cur ? (int) $cur->flag : 0;
        $acl = $n['acl'] === null ? $was : $n['acl'];
        $flag = $n['flag'] === null ? $wasf : (int) $n['flag'];
        if ($flag < 0 || $flag > 3 || count($acl) > 1 || ($flag === 2 && !$acl)) {
            return 'znk_bad';
        }
        if ($acl !== $was && array_diff($acl, array_merge($c['acl'], [$c['owner']]))) {
            return 'znk_forbidden';
        }
        // Esito del primo contatto: lo scrive l'agente del prospect, anche a campagna chiusa, senza toccare altro.
        if ($cur && $wasf === 2 && $flag === 2 && $acl === $was && !$n['del'] && in_array($uid, $was, true)) {
            return true;
        }
        if ($c['closed']) {
            return 'znk_closed';
        }
        if (!$cur) {
            $t = ZNK_DB::t('crm_shared');
            $lead = $wpdb->get_row($wpdb->prepare("SELECT * FROM $t WHERE id = %s AND kind = 'lead' AND deleted = 0", $n['ref']));
            if (!$lead || !self::can_read($uid, $lead)) {
                return 'znk_bad';
            }
            if ($wpdb->get_var($wpdb->prepare("SELECT id FROM $t WHERE kind = 'lrow' AND deleted = 0 AND pid = %s AND ref = %s", $n['parent'], $n['ref']))) {
                return 'znk_exists';
            }
        }
        if ($c['m']) {
            return true;
        }
        // Agente: solo righe libere o sue, non ancora decise dal responsabile; non qualifica, non scarta, non elimina.
        if ($n['del'] || $flag > 1 || $wasf > 1 || ($was && !in_array($uid, $was, true))) {
            return $was && !in_array($uid, $was, true) ? 'znk_taken' : 'znk_forbidden';
        }
        return true;
    }

    /** I dati di un lead li cambia chi gestisce una sua campagna aperta o chi ha la riga (libera o propria). */
    private static function may_lead($uid, $cur)
    {
        global $wpdb;
        $camps = self::camps($uid);
        if (!$cur) {
            if (self::can_create($uid)) {
                return true;
            }
            foreach ($camps as $c) {
                if (!$c['closed']) {
                    return true;
                }
            }
            return false;
        }
        if ($cur->deleted) {
            return false;
        }
        $rows = $wpdb->get_results($wpdb->prepare('SELECT pid, acl, flag FROM ' . ZNK_DB::t('crm_shared') . " WHERE kind = 'lrow' AND deleted = 0 AND ref = %s", $cur->id));
        if (!$rows) {
            return (int) $cur->owner_id === (int) $uid;
        }
        foreach ($rows as $r) {
            $c = isset($camps[$r->pid]) ? $camps[$r->pid] : null;
            if (!$c || $c['closed']) {
                continue;
            }
            $acl = self::ints($r->acl);
            if ($c['m'] || ((int) $r->flag < 2 && (!$acl || in_array((int) $uid, $acl, true)))) {
                return true;
            }
        }
        return false;
    }

    /** Dopo una scrittura riuscita: rimette in coda ciò che altri possono vedere solo da ora, e pulisce. */
    public static function after($cur, array $n)
    {
        global $wpdb;
        $t = ZNK_DB::t('crm_shared');
        if ($n['kind'] === 'lrow') {
            if (!$cur) {
                self::bump('id = %s', [$n['ref']]);
            }
            if ($n['del']) {
                self::orphans([$cur ? $cur->ref : $n['ref']]);
            }
            foreach (self::$scope as &$s) {
                unset($s['leads']);
            }
            unset($s);
        }
        if ($n['kind'] === 'camp') {
            if ($cur && $n['del']) {
                $refs = $wpdb->get_col($wpdb->prepare("SELECT ref FROM $t WHERE kind = 'lrow' AND deleted = 0 AND pid = %s", $n['id']));
                $wpdb->query($wpdb->prepare("UPDATE $t SET deleted = 1, data = NULL WHERE pid = %s AND kind IN ('lrow','cfile')", $n['id']));
                self::bump("pid = %s AND kind = 'lrow'", [$n['id']]);
                self::orphans($refs);
            } elseif ($cur && $n['acl'] !== null && self::ints($cur->acl) !== $n['acl']) {
                self::bump("kind = 'lrow' AND deleted = 0 AND pid = %s", [$n['id']]);
                $refs = $wpdb->get_col($wpdb->prepare("SELECT ref FROM $t WHERE kind = 'lrow' AND deleted = 0 AND pid = %s", $n['id']));
                foreach (array_chunk($refs, 500) as $x) {
                    self::bump('id IN (' . implode(',', array_fill(0, count($x), '%s')) . ')', $x);
                }
            }
            self::reset();
        }
    }

    /** Lead rimasti senza nessuna campagna: si eliminano. */
    private static function orphans(array $refs)
    {
        global $wpdb;
        $t = ZNK_DB::t('crm_shared');
        foreach (array_chunk(array_values(array_unique($refs)), 500) as $x) {
            $in = implode(',', array_fill(0, count($x), '%s'));
            $keep = $wpdb->get_col($wpdb->prepare("SELECT DISTINCT ref FROM $t WHERE kind = 'lrow' AND deleted = 0 AND ref IN ($in)", $x));
            $gone = array_values(array_diff($x, $keep));
            if ($gone) {
                $in = implode(',', array_fill(0, count($gone), '%s'));
                $wpdb->query($wpdb->prepare("UPDATE $t SET deleted = 1, data = NULL WHERE kind = 'lead' AND id IN ($in)", $gone));
                self::bump("kind = 'lead' AND id IN ($in)", $gone);
            }
        }
    }

    /** Numeri di sequenza nuovi e tutti diversi: la sincronizzazione legge a pagine per seq. */
    private static function bump($where, array $args)
    {
        global $wpdb;
        $t = ZNK_DB::t('crm_shared');
        $wpdb->query($wpdb->prepare('SET @znk_s := %d', (int) $wpdb->get_var("SELECT COALESCE(MAX(seq),0) FROM $t")));
        $wpdb->query($wpdb->prepare("UPDATE $t SET seq = (@znk_s := @znk_s + 1) WHERE $where", $args));
    }
}
