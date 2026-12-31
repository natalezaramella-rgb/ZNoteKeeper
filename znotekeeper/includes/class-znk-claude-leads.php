<?php
if (!defined('ABSPATH')) {
    exit;
}

/**
 * Connettore Claude › Lead e campagne (3.40.0).
 *
 * I dati sono cifrati con la chiave di gruppo del CRM: è nell'elemento personale «crmkey», che si apre con la chiave
 * dello spazio solo durante la richiesta. Letture e scritture passano dagli stessi controlli dell'app (ZNK_Leads),
 * come se le facesse l'utente collegato. In più, per l'AI: i valori restano «da confermare», non coprono mai quelli
 * scritti da una persona (diventano proposte accanto), le righe restano libere, niente qualifiche né eliminazioni.
 */
class ZNK_Claude_Leads
{
    const BASE = [
        'sito' => ['Sito web', 'sel', ['Moderno', 'Datato', 'Assente']], 'lav' => ['Attività svolta', 'txt'], 'dip' => ['Dipendenti', 'sel', ['1-9', '10-49', '50-249', '250+']],
        'ecc' => ['Eccellenze', 'txt'], 'ecom' => ['E-commerce', 'bool'], 'voto' => ['Interesse', 'voto'],
        'ref' => ['Referente', 'txt', [], 1], 'tel' => ['Telefono', 'txt', [], 1], 'mail' => ['Email', 'txt', [], 1], 'note' => ['Note', 'txt', [], 1],
    ];
    const WHY = ['Fuori target', 'Troppo piccola', 'Ha già un fornitore', 'Azienda chiusa', 'Non vuole essere contattata'];
    const STATES = ['todo' => 'da analizzare', 'wip' => 'in analisi', 'done' => 'analizzato', 'prop' => 'scarto proposto', 'qual' => 'qualificato', 'scar' => 'scartato'];
    const FIELDS = ['citta' => 'city', 'provincia' => 'prov', 'indirizzo' => 'addr', 'cap' => 'cap', 'sito' => 'web', 'partita_iva' => 'piva', 'settore' => 'sector'];
    const MAX = 100;

    private $data;
    private $uid;
    private $gk;
    private $rows = [];
    private $people = [];

    // ===================== Strumenti =====================

    public static function defs()
    {
        $s = function ($d, $x = []) {
            return ['type' => 'string', 'description' => $d] + $x;
        };
        $day = 'Data AAAA-MM-GG';
        $camp = $s('Titolo (anche parziale) o id della campagna.');
        $flt = ['type' => 'object', 'description' => 'Filtri, tutti facoltativi e sommati.', 'properties' => [
            'testo' => $s('Parole nel nome, nella città o nel sito.'),
            'stato' => $s('Stato della riga.', ['enum' => array_values(self::STATES)]),
            'in_carico_a' => $s('Nome dell\'agente, oppure «libere».'),
            'gia_lavorati' => ['type' => 'boolean', 'description' => 'true: solo lead già presenti in altre campagne; false: solo nuovi.'],
            'colonne' => ['type' => 'array', 'items' => ['type' => 'object', 'properties' => ['colonna' => $s('Nome della colonna.'), 'valore' => $s('Valore cercato, oppure «vuoto».')], 'required' => ['colonna', 'valore']]],
        ]];
        $val = ['type' => 'array', 'description' => 'Valori trovati.', 'items' => ['type' => 'object', 'properties' => [
            'colonna' => $s('Nome della colonna della campagna.'), 'valore' => $s('Valore. Nelle colonne a scelta deve essere una delle voci previste; nei voti da 1 a 5; Sì o No nelle colonne sì/no.'),
            'fonte' => $s('Indirizzo https della pagina da cui viene il dato. Indicalo sempre, tranne che per un giudizio tuo.'),
        ], 'required' => ['colonna', 'valore']]];
        $lead = ['nome' => $s('Ragione sociale.')];
        foreach (['citta' => 'Città.', 'provincia' => 'Sigla della provincia.', 'indirizzo' => 'Via e numero.', 'cap' => 'CAP.', 'sito' => 'Indirizzo del sito web.', 'partita_iva' => 'Partita IVA, se la trovi: riconosce meglio i doppioni.', 'settore' => 'Settore.'] as $k => $d) {
            $lead[$k] = $s($d);
        }
        return [
            'campagne_elenca' => ['title' => 'Elenca campagne', 'sec' => 'leads', 'rw' => 'r',
                'desc' => 'Campagne di ricerca lead del CRM visibili all\'utente, con date, agenti, avanzamento e colonne da compilare (tipo e voci). Mostra anche l\'elenco comune delle colonne e i nomi degli agenti. Sono ricerche interne fatte a mano, non invii di email.',
                'props' => ['chiuse' => ['type' => 'boolean', 'description' => 'Includi le campagne chiuse (predefinito: sì).']]],
            'campagna_leggi' => ['title' => 'Leggi campagna', 'sec' => 'leads', 'rw' => 'r',
                'desc' => 'Righe di una campagna con i valori raccolti, filtrabili, e le statistiche delle righe filtrate. Per confronti, riassunti e proposte su chi qualificare. I valori «da_confermare» sono vecchi, importati o trovati dall\'AI. Referenti, telefoni ed email compaiono solo se l\'utente lo ha permesso.',
                'props' => ['campagna' => $camp, 'filtri' => $flt, 'solo_statistiche' => ['type' => 'boolean', 'description' => 'Solo i conteggi, senza le righe.'], 'da' => ['type' => 'integer', 'description' => 'Prima riga da restituire (da 0).'], 'quante' => ['type' => 'integer', 'description' => 'Righe da restituire: predefinito 50, massimo 200.']],
                'req' => ['campagna']],
            'campagna_crea' => ['title' => 'Crea campagna', 'sec' => 'leads', 'rw' => 'w',
                'desc' => 'Crea una campagna di ricerca, vuota o a partire dai lead filtrati di una precedente (arrivano con i dati già raccolti, sempre liberi). Poi aggiungi le aziende con lead_aggiungi. Per le colonne usa se possibile quelle dell\'elenco comune, così le campagne si confrontano.',
                'props' => ['titolo' => $s('Titolo.'), 'descrizione' => $s('Che cosa si cerca e perché.'), 'lancio' => $s($day . '; predefinito oggi.'), 'chiusura_prevista' => $s($day . ', facoltativa.'),
                    'agenti' => ['type' => 'array', 'items' => ['type' => 'string'], 'description' => 'Nomi degli agenti che ci lavorano. Se manca: tutta la squadra dell\'utente.'],
                    'colonne' => ['type' => 'array', 'items' => ['type' => 'string'], 'description' => 'Nomi delle colonne dell\'elenco comune. Se manca: quelle di base.'],
                    'colonne_nuove' => ['type' => 'array', 'items' => ['type' => 'object', 'properties' => ['nome' => $s('Nome.'), 'tipo' => $s('Tipo.', ['enum' => ['scelta', 'si_no', 'voto', 'testo']]), 'voci' => ['type' => 'array', 'items' => ['type' => 'string'], 'description' => 'Per il tipo scelta: almeno due.']], 'required' => ['nome', 'tipo']]],
                    'da_campagna' => $s('Titolo o id della campagna da cui prendere i lead.'), 'filtri' => $flt],
                'req' => ['titolo']],
            'lead_aggiungi' => ['title' => 'Aggiungi lead', 'sec' => 'leads', 'rw' => 'w',
                'desc' => 'Aggiunge a una campagna le aziende trovate in una ricerca (fino a ' . self::MAX . ' per volta). I doppioni si riconoscono da partita IVA, sito o nome: chi c\'è già arriva con i dati raccolti in passato. Le righe restano libere e i valori sono da confermare da una persona. Inserisci solo aziende verificate su una fonte, mai inventate.',
                'props' => ['campagna' => $camp, 'aziende' => ['type' => 'array', 'items' => ['type' => 'object', 'properties' => $lead + ['valori' => $val], 'required' => ['nome']]]],
                'req' => ['campagna', 'aziende']],
            'lead_compila' => ['title' => 'Compila lead', 'sec' => 'leads', 'rw' => 'w',
                'desc' => 'Scrive i risultati dello scouting nelle righe di una campagna (fino a ' . self::MAX . ' per volta), con la fonte di ogni dato. Dove una persona ha già scritto, il valore diverso resta come proposta accanto: decide lei. La riga non viene presa in carico.',
                'props' => ['campagna' => $camp, 'righe' => ['type' => 'array', 'items' => ['type' => 'object', 'properties' => ['lead' => $s('Id del lead (da campagna_leggi) o nome esatto.'), 'valori' => $val], 'required' => ['lead', 'valori']]]],
                'req' => ['campagna', 'righe']],
            'lead_proponi_scarto' => ['title' => 'Proponi scarto', 'sec' => 'leads', 'rw' => 'w',
                'desc' => 'Propone di scartare alcuni lead, con il motivo. Decide il responsabile dal suo cruscotto. Non esistono strumenti per qualificare, scartare davvero o eliminare: li usa solo una persona.',
                'props' => ['campagna' => $camp, 'lead' => ['type' => 'array', 'items' => ['type' => 'string'], 'description' => 'Id o nomi esatti dei lead.'], 'motivo' => $s('Motivo.', ['enum' => self::WHY]), 'riprova_dal' => $s($day . ', facoltativa.')],
                'req' => ['campagna', 'lead', 'motivo']],
        ];
    }

    public static function run($name, array $a, ZNK_Claude_Data $data)
    {
        $x = new self($data);
        switch ($name) {
            case 'campagne_elenca':
                return $x->t_list($a);
            case 'campagna_leggi':
                return $x->t_read($a);
            case 'campagna_crea':
                return $x->t_create($a);
            case 'lead_aggiungi':
                return $x->t_add($a);
            case 'lead_compila':
                return $x->t_fill($a);
            case 'lead_proponi_scarto':
                return $x->t_discard($a);
        }
        throw new ZNK_Claude_Err('Strumento sconosciuto.');
    }

    private function __construct(ZNK_Claude_Data $data)
    {
        $this->data = $data;
        $this->uid = $data->uid;
        if (!ZNK_Crm::is_on($this->uid)) {
            throw new ZNK_Claude_Err('Il CRM non è attivo per questo utente.');
        }
        $this->gk = $data->crm_key();
        if (!$this->gk) {
            throw new ZNK_Claude_Err('La chiave del CRM non è ancora pronta: apri una volta il CRM in ZNoteKeeper e riprova.');
        }
        foreach (ZNK_Crm::me($this->uid)['people'] as $p) {
            $this->people[(int) $p['id']] = $p['name'];
        }
        $this->load();
    }

    private static function aad($id, $kind)
    {
        return 'znk-crm-v1|' . $id . '|' . $kind;
    }

    private function load()
    {
        global $wpdb;
        ZNK_Leads::reset();
        $this->rows = ['camp' => [], 'lead' => [], 'lrow' => [], 'lcol' => []];
        $bad = 0;
        foreach ($wpdb->get_results('SELECT * FROM ' . ZNK_DB::t('crm_shared') . " WHERE deleted = 0 AND kind IN ('camp','lead','lrow','lcol')") as $r) {
            if (!ZNK_Leads::can_read($this->uid, $r)) {
                continue;
            }
            $b = json_decode((string) $r->data, true);
            $raw = is_array($b) && isset($b['iv'], $b['ct']) ? base64_decode($b['ct'], true) : false;
            $pt = $raw !== false && strlen($raw) > 16 ? openssl_decrypt(substr($raw, 0, -16), 'aes-256-gcm', $this->gk, OPENSSL_RAW_DATA, base64_decode($b['iv']), substr($raw, -16), self::aad($r->id, $r->kind)) : false;
            $d = $pt === false ? null : json_decode($pt, true);
            if (!is_array($d)) {
                $bad++;
                continue;
            }
            $this->rows[$r->kind][$r->id] = ['id' => $r->id, 'kind' => $r->kind, 'owner' => (int) $r->owner_id, 'acl' => ZNK_Leads::ints($r->acl), 'camp' => $r->pid, 'ref' => $r->ref, 'flag' => (int) $r->flag, 'rev' => (int) $r->rev, 'd' => $d];
        }
        if ($bad && !$this->rows['camp']) {
            throw new ZNK_Claude_Err('La chiave del CRM è cambiata: apri il CRM in ZNoteKeeper e riprova.');
        }
        uasort($this->rows['lrow'], function ($a, $b) {
            return (isset($a['d']['i']) ? $a['d']['i'] : 0) <=> (isset($b['d']['i']) ? $b['d']['i'] : 0);
        });
    }

    /** Scrive attraverso i controlli dell'app. $list: elementi come in $rows, con 'rev' per quelli esistenti. */
    private function put(array $list)
    {
        $res = [];
        foreach (array_chunk($list, 200) as $part) {
            $items = [];
            foreach ($part as $x) {
                $d = $x['d'];
                // In PHP un oggetto vuoto diventa []: nell'app questi campi devono restare oggetti.
                foreach (['v', 'p', 'snap'] as $k) {
                    if (isset($d[$k])) {
                        $d[$k] = (object) $d[$k];
                    }
                }
                $iv = random_bytes(12);
                $tag = '';
                $ct = openssl_encrypt(wp_json_encode($d, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES), 'aes-256-gcm', $this->gk, OPENSSL_RAW_DATA, $iv, $tag, self::aad($x['id'], $x['kind']), 16);
                $it = ['id' => $x['id'], 'kind' => $x['kind'], 'data' => wp_json_encode(['iv' => base64_encode($iv), 'ct' => base64_encode($ct . $tag)], JSON_UNESCAPED_SLASHES)];
                if (!empty($x['rev'])) {
                    $it['base_rev'] = $x['rev'];
                }
                if (in_array($x['kind'], ['camp', 'lrow'], true)) {
                    $it += ['acl' => $x['acl'], 'flag' => $x['flag'], 'parent' => isset($x['camp']) ? $x['camp'] : '', 'ref' => isset($x['ref']) ? $x['ref'] : ''];
                }
                $items[] = $it;
            }
            foreach (ZNK_Crm::put_items($this->uid, $items) as $r) {
                $res[$r['id']] = isset($r['error']) ? $r['error'] : true;
            }
        }
        return $res;
    }

    private static function why($e)
    {
        $m = ['znk_taken' => 'riga in carico a un altro agente', 'znk_forbidden' => 'non modificabile dall\'utente collegato', 'znk_closed' => 'campagna chiusa', 'znk_exists' => 'già nella campagna', 'znk_conflict' => 'modificato in questo momento: riprova'];
        return isset($m[$e]) ? $m[$e] : 'non salvato';
    }

    // ===================== Lettura =====================

    private static function norm($s)
    {
        return trim(mb_strtolower(remove_accents((string) $s)));
    }

    private static function str($a, $k, $max = 300)
    {
        return isset($a[$k]) && (is_string($a[$k]) || is_numeric($a[$k])) ? mb_substr(trim(sanitize_textarea_field((string) $a[$k])), 0, $max) : '';
    }

    private static function today()
    {
        return wp_date('Y-m-d');
    }

    private static function day($a, $k)
    {
        $v = self::str($a, $k, 10);
        if ($v !== '' && (!preg_match('/^(\d{4})-(\d\d)-(\d\d)$/', $v, $m) || !checkdate((int) $m[2], (int) $m[3], (int) $m[1]))) {
            throw new ZNK_Claude_Err("Data non valida in «{$k}»: usa AAAA-MM-GG.");
        }
        return $v;
    }

    private function name($uid)
    {
        return isset($this->people[$uid]) ? $this->people[$uid] : 'Utente ' . $uid;
    }

    /** Tutte le colonne: [id => ['n','t','o','opt']]. */
    private function cols()
    {
        $out = [];
        foreach (self::BASE as $id => $c) {
            $out[$id] = ['n' => $c[0], 't' => $c[1], 'o' => isset($c[2]) ? $c[2] : [], 'opt' => !empty($c[3])];
        }
        foreach ($this->rows['lcol'] as $id => $x) {
            $out[$id] = ['n' => (string) $x['d']['n'], 't' => (string) $x['d']['t'], 'o' => isset($x['d']['o']) ? (array) $x['d']['o'] : [], 'opt' => !empty($x['d']['opt'])];
        }
        return $out;
    }

    private function camp_cols(array $c)
    {
        $all = $this->cols();
        $out = [];
        foreach (isset($c['d']['cols']) ? (array) $c['d']['cols'] : [] as $k) {
            if (isset($all[$k])) {
                $out[$k] = $all[$k];
            }
        }
        return $out;
    }

    /** Colonne con dati di persone: si leggono solo con il permesso a parte. */
    private function hidden($id, array $col)
    {
        return !$this->data->can('leadsc') && (in_array($id, ['ref', 'tel', 'mail'], true) || preg_match('/telefon|cellular|\bcell\b|mobile|e-?mail|\bpec\b|referent|contatt|titolare/', self::norm($col['n'])));
    }

    private static function options(array $c)
    {
        return $c['t'] === 'sel' ? $c['o'] : ($c['t'] === 'bool' ? ['Sì', 'No'] : ($c['t'] === 'voto' ? ['1', '2', '3', '4', '5'] : []));
    }

    private function find_col($name, array $cols)
    {
        $q = self::norm($name);
        foreach ($cols as $id => $c) {
            if ($id === $name || self::norm($c['n']) === $q) {
                return $id;
            }
        }
        return null;
    }

    private function find_camp($q, $open = false)
    {
        $q = trim((string) $q);
        $hit = [];
        if (isset($this->rows['camp'][$q])) {
            $hit = [$this->rows['camp'][$q]];
        } else {
            foreach ([true, false] as $exact) {
                foreach ($this->rows['camp'] as $c) {
                    $t = self::norm($c['d']['t']);
                    if ($q !== '' && ($exact ? $t === self::norm($q) : mb_strpos($t, self::norm($q)) !== false)) {
                        $hit[] = $c;
                    }
                }
                if ($hit) {
                    break;
                }
            }
        }
        if (count($hit) !== 1) {
            $l = array_map(function ($c) {
                return '«' . $c['d']['t'] . '» (' . $c['id'] . ')';
            }, $hit ? $hit : array_values($this->rows['camp']));
            throw new ZNK_Claude_Err(($hit ? 'Più campagne corrispondono: ' : 'Campagna non trovata. Campagne: ') . ($l ? implode(', ', array_slice($l, 0, 30)) : 'nessuna') . '.');
        }
        if ($open && $hit[0]['flag']) {
            throw new ZNK_Claude_Err('La campagna è chiusa: non si modifica più.');
        }
        return $hit[0];
    }

    private function rows_of($cid)
    {
        return array_filter($this->rows['lrow'], function ($r) use ($cid) {
            return $r['camp'] === $cid;
        });
    }

    private function values(array $c, array $r)
    {
        if ($c['flag'] && isset($r['d']['snap'])) {
            return (array) $r['d']['snap'];
        }
        return isset($this->rows['lead'][$r['ref']]['d']['v']) ? (array) $this->rows['lead'][$r['ref']]['d']['v'] : [];
    }

    private static function stale(array $c, $x)
    {
        return !$c['flag'] && $x && (string) $x['x'] !== '' && (!empty($x['ai']) || !empty($x['im']) || ((isset($x['c']) ? $x['c'] : '') !== $c['id'] && (string) (isset($x['d']) ? $x['d'] : '') <= (string) $c['d']['start']));
    }

    private function state(array $c, array $r)
    {
        if ($r['flag']) {
            return ['', 'prop', 'qual', 'scar'][$r['flag']];
        }
        if (!empty($r['d']['man'])) {
            return 'done';
        }
        $v = $this->values($c, $r);
        $ok = $n = 0;
        foreach ($this->camp_cols($c) as $k => $col) {
            if ($col['opt']) {
                continue;
            }
            $n++;
            if (isset($v[$k]) && (string) $v[$k]['x'] !== '' && !self::stale($c, $v[$k])) {
                $ok++;
            }
        }
        return $ok && $ok >= $n ? 'done' : ($ok || $r['acl'] ? 'wip' : 'todo');
    }

    /** Campagne in cui il lead è già passato (anche quelle annotate che l'utente non vede). */
    private function history($ref)
    {
        $h = [];
        foreach ($this->rows['lrow'] as $r) {
            if ($r['ref'] !== $ref) {
                continue;
            }
            foreach (isset($r['d']['prev']) ? $r['d']['prev'] : [] as $p) {
                $h += [$p['id'] => $p];
            }
            $c = $this->rows['camp'][$r['camp']];
            $h[$c['id']] = ['id' => $c['id'], 't' => $c['d']['t'], 'start' => $c['d']['start'], 'who' => $r['flag'] === 2 && !empty($r['d']['an']) ? $r['d']['an'] : (isset($r['acl'][0]) ? $r['acl'][0] : 0), 'st' => $this->state($c, $r)];
        }
        return array_values($h);
    }

    private function filter(array $c, $f)
    {
        $f = is_array($f) ? $f : [];
        $cols = $this->camp_cols($c);
        $want = [];
        foreach (isset($f['colonne']) && is_array($f['colonne']) ? $f['colonne'] : [] as $x) {
            $k = $this->find_col(self::str($x, 'colonna'), $cols);
            if (!$k || $this->hidden($k, $cols[$k])) {
                throw new ZNK_Claude_Err('Colonna non disponibile nei filtri: «' . self::str($x, 'colonna') . '».');
            }
            $want[] = [$k, self::norm(self::str($x, 'valore')), (bool) self::options($cols[$k])];
        }
        $st = array_search(self::str($f, 'stato'), self::STATES, true);
        $who = self::norm(self::str($f, 'in_carico_a'));
        $uid = $who !== '' && $who !== 'libere' ? $this->person($who) : 0;
        $q = array_filter(preg_split('/\s+/', self::norm(self::str($f, 'testo'))));
        return array_filter($this->rows_of($c['id']), function ($r) use ($c, $f, $want, $st, $who, $uid, $q) {
            $l = isset($this->rows['lead'][$r['ref']]) ? $this->rows['lead'][$r['ref']]['d'] : [];
            $hay = self::norm(implode(' ', array_map(function ($k) use ($l) {
                return isset($l[$k]) ? $l[$k] : '';
            }, ['n', 'city', 'prov', 'web'])));
            foreach ($q as $w) {
                if (mb_strpos($hay, $w) === false) {
                    return false;
                }
            }
            if (($st && $this->state($c, $r) !== $st) || ($who === 'libere' && $r['acl']) || ($uid && !in_array($uid, $r['acl'], true))) {
                return false;
            }
            if (isset($f['gia_lavorati']) && is_bool($f['gia_lavorati']) && (count($this->history($r['ref'])) > 1) !== $f['gia_lavorati']) {
                return false;
            }
            $v = $this->values($c, $r);
            foreach ($want as $w) {
                $x = isset($v[$w[0]]) ? self::norm($v[$w[0]]['x']) : '';
                if ($w[1] === 'vuoto' ? $x !== '' : ($w[2] ? $x !== $w[1] : mb_strpos($x, $w[1]) === false)) {
                    return false;
                }
            }
            return true;
        });
    }

    private function person($name)
    {
        $q = self::norm($name);
        if ($q === 'io') {
            return $this->uid;
        }
        $hit = array_keys(array_filter($this->people, function ($n) use ($q) {
            return self::norm($n) === $q;
        }));
        if (!$hit) {
            $hit = array_keys(array_filter($this->people, function ($n) use ($q) {
                return $q !== '' && mb_strpos(self::norm($n), $q) !== false;
            }));
        }
        if (count($hit) !== 1) {
            throw new ZNK_Claude_Err('Agente non riconosciuto: «' . $name . '». Agenti: ' . implode(', ', $this->people) . '.');
        }
        return $hit[0];
    }

    private function describe(array $cols)
    {
        $out = [];
        foreach ($cols as $c) {
            $o = self::options($c);
            $out[] = ['nome' => $c['n'], 'tipo' => ['sel' => 'scelta', 'bool' => 'si_no', 'voto' => 'voto', 'txt' => 'testo'][$c['t']]] + ($o ? ['voci' => $o] : []) + ($c['opt'] ? ['facoltativa' => true] : []);
        }
        return $out;
    }

    private function t_list(array $a)
    {
        $out = [];
        foreach ($this->rows['camp'] as $c) {
            if ($c['flag'] && isset($a['chiuse']) && $a['chiuse'] === false) {
                continue;
            }
            $st = array_fill_keys(self::STATES, 0);
            foreach ($rs = $this->rows_of($c['id']) as $r) {
                $st[self::STATES[$this->state($c, $r)]]++;
            }
            $out[] = array_filter(['id' => $c['id'], 'titolo' => $c['d']['t'], 'descrizione' => isset($c['d']['desc']) ? $c['d']['desc'] : '', 'stato' => $c['flag'] ? 'chiusa' : 'in corso', 'lancio' => $c['d']['start'], 'chiusura_prevista' => isset($c['d']['end']) ? $c['d']['end'] : '', 'agenti' => array_map([$this, 'name'], $c['acl'])])
                + ['righe' => count($rs), 'stati' => $st, 'colonne' => $this->describe($this->camp_cols($c))];
        }
        usort($out, function ($x, $y) {
            return strcmp($y['lancio'], $x['lancio']);
        });
        return ['campagne' => $out, 'elenco_comune_colonne' => $this->describe($this->cols()), 'agenti' => array_values($this->people), 'puo_creare_campagne' => ZNK_Leads::can_create($this->uid)];
    }

    private function t_read(array $a)
    {
        $c = $this->find_camp(self::str($a, 'campagna'));
        $cols = $this->camp_cols($c);
        $rs = $this->filter($c, isset($a['filtri']) ? $a['filtri'] : []);
        $stat = ['stati' => array_fill_keys(self::STATES, 0), 'agenti' => [], 'motivi_scarto' => []];
        foreach ($rs as $r) {
            $stat['stati'][self::STATES[$this->state($c, $r)]]++;
            $w = $r['acl'] ? $this->name($r['acl'][0]) : 'libere';
            $stat['agenti'][$w] = (isset($stat['agenti'][$w]) ? $stat['agenti'][$w] : 0) + 1;
            if (($r['flag'] & 1) && !empty($r['d']['why'])) {
                $stat['motivi_scarto'][$r['d']['why']] = (isset($stat['motivi_scarto'][$r['d']['why']]) ? $stat['motivi_scarto'][$r['d']['why']] : 0) + 1;
            }
        }
        foreach ($cols as $k => $col) {
            if ($this->hidden($k, $col)) {
                continue;
            }
            $n = [];
            $o = self::options($col);
            foreach ($rs as $r) {
                $v = $this->values($c, $r);
                $x = isset($v[$k]) ? (string) $v[$k]['x'] : '';
                $x = $x === '' ? 'vuoto' : ($o ? $x : 'compilato');
                $n[$x] = (isset($n[$x]) ? $n[$x] : 0) + 1;
            }
            $stat['colonne'][$col['n']] = (object) $n;
        }
        $res = ['id' => $c['id'], 'titolo' => $c['d']['t'], 'stato' => $c['flag'] ? 'chiusa' : 'in corso', 'righe_totali' => count($this->rows_of($c['id'])), 'righe_filtrate' => count($rs), 'statistiche' => array_map(function ($x) {
            return (object) $x;
        }, $stat)];
        $hid = array_filter($cols, function ($col, $k) {
            return $this->hidden($k, $col);
        }, ARRAY_FILTER_USE_BOTH);
        if ($hid) {
            $res['colonne_escluse'] = array_column($hid, 'n');
        }
        if (!empty($a['solo_statistiche'])) {
            return $res;
        }
        $from = max(0, isset($a['da']) ? (int) $a['da'] : 0);
        $len = min(200, max(1, isset($a['quante']) ? (int) $a['quante'] : 50));
        $res['righe'] = [];
        foreach (array_slice($rs, $from, $len) as $r) {
            $l = isset($this->rows['lead'][$r['ref']]) ? $this->rows['lead'][$r['ref']]['d'] : ['n' => '?'];
            $o = ['id' => $r['ref'], 'nome' => $l['n']];
            foreach (self::FIELDS as $it => $k) {
                if (!empty($l[$k])) {
                    $o[$it] = $l[$k];
                }
            }
            $o['stato'] = self::STATES[$this->state($c, $r)];
            $o['in_carico_a'] = $r['acl'] ? $this->name($r['acl'][0]) : null;
            if (count($h = $this->history($r['ref'])) > 1) {
                $o['altre_campagne'] = array_values(array_filter(array_map(function ($p) use ($c) {
                    return $p['id'] === $c['id'] ? null : $p['t'] . ' (' . $p['start'] . '): ' . (isset(self::STATES[$p['st']]) ? self::STATES[$p['st']] : '');
                }, $h)));
            }
            if ($r['flag'] & 1) {
                $o['motivo_scarto'] = isset($r['d']['why']) ? $r['d']['why'] : '';
                if (!empty($r['d']['re'])) {
                    $o['riprova_dal'] = $r['d']['re'];
                }
            }
            if ($r['flag'] === 2) {
                $o['contattato'] = !empty($r['d']['hit']) ? $r['d']['hit']['d'] : false;
            }
            $v = $this->values($c, $r);
            $o['valori'] = [];
            foreach ($cols as $k => $col) {
                if (!isset($v[$k]) || (string) $v[$k]['x'] === '' || $this->hidden($k, $col)) {
                    continue;
                }
                $y = ['valore' => $v[$k]['x'], 'del' => isset($v[$k]['d']) ? $v[$k]['d'] : ''];
                if (self::stale($c, $v[$k])) {
                    $y['da_confermare'] = true;
                }
                if (!empty($v[$k]['src'])) {
                    $y['fonte'] = $v[$k]['src'];
                }
                $o['valori'][$col['n']] = $y;
            }
            $o['valori'] = (object) $o['valori'];
            $res['righe'][] = $o;
        }
        if ($from + $len < count($rs)) {
            $res['prossima_da'] = $from + $len;
        }
        return $res;
    }

    // ===================== Riconoscimento (come finder() in crm-leads-core.js) =====================

    private static function k_piva($v)
    {
        $x = preg_replace('/^IT(?=\d{11}$)/', '', preg_replace('/[^A-Z0-9]/', '', strtoupper((string) $v)));
        return strlen($x) >= 8 ? $x : '';
    }

    private static function k_web($v)
    {
        $x = preg_split('#[/?\#]#', preg_replace('#^www\.#', '', preg_replace('#^https?://#', '', mb_strtolower(trim((string) $v)))))[0];
        return preg_match('/^[^\s@]+\.[a-z]{2,}$/', $x) && !preg_match('/(^|\.)(facebook|instagram|linkedin|google|paginegialle|youtube)\./', $x) ? $x : '';
    }

    private static function k_name($v)
    {
        $x = preg_replace('/[^a-z0-9]+/', ' ', preg_replace("/[.']/", '', self::norm($v)));
        $x = preg_replace('/\b(srls|srl|spa|snc|sas|ss|soc coop|societa|unipersonale|a socio unico|di)\b/', ' ', $x);
        $w = preg_split('/\s+/', trim($x), -1, PREG_SPLIT_NO_EMPTY);
        sort($w, SORT_STRING);
        return implode(' ', $w);
    }

    private $ix = null;

    private function index(array $l)
    {
        foreach (['p' => self::k_piva(isset($l['d']['piva']) ? $l['d']['piva'] : ''), 'w' => self::k_web(isset($l['d']['web']) ? $l['d']['web'] : ''), 'n' => self::k_name($l['d']['n'])] as $t => $k) {
            if ($k !== '') {
                $this->ix[$t . $k] = $l['id'];
            }
        }
    }

    private function match(array $o)
    {
        if ($this->ix === null) {
            $this->ix = [];
            foreach ($this->rows['lead'] as $l) {
                $this->index($l);
            }
        }
        $p = self::k_piva(isset($o['piva']) ? $o['piva'] : '');
        if ($p !== '' && isset($this->ix['p' . $p])) {
            return $this->ix['p' . $p];
        }
        foreach (['w' . self::k_web(isset($o['web']) ? $o['web'] : ''), 'n' . self::k_name($o['n'])] as $k) {
            if (strlen($k) > 1 && isset($this->ix[$k])) {
                $q = $this->rows['lead'][$this->ix[$k]]['d'];
                $q = self::k_piva(isset($q['piva']) ? $q['piva'] : '');
                if ($p === '' || $q === '' || $p === $q) {
                    return $this->ix[$k];
                }
            }
        }
        return null;
    }

    // ===================== Scrittura =====================

    /** Porta un valore sulle voci della colonna; null = non ammesso. */
    private static function fit($id, array $col, $v)
    {
        $o = self::options($col);
        if (!$o) {
            return $v;
        }
        foreach ($o as $x) {
            if (self::norm($x) === self::norm($v)) {
                return $x;
            }
        }
        if ($id === 'dip' && preg_match('/^\d[\d.\s]*$/', $v)) {
            $n = (int) preg_replace('/\D/', '', $v);
            return $n < 10 ? '1-9' : ($n < 50 ? '10-49' : ($n < 250 ? '50-249' : '250+'));
        }
        return null;
    }

    /** Valori dell'AI dentro un lead: nuovi se il campo è vuoto o era dell'AI, altrimenti proposta accanto. */
    private function apply(array &$l, array $c, array $cols, $vals, array &$rep)
    {
        $n = 0;
        foreach (is_array($vals) ? array_slice($vals, 0, 60) : [] as $x) {
            $k = is_array($x) ? $this->find_col(self::str($x, 'colonna'), $cols) : null;
            $v = is_array($x) ? self::str($x, 'valore', 1000) : '';
            if (!$k) {
                $rep['colonne_sconosciute'][self::str((array) $x, 'colonna')] = true;
                continue;
            }
            if ($v === '') {
                continue;
            }
            $v = self::fit($k, $cols[$k], $v);
            if ($v === null) {
                $rep['valori_non_ammessi'][] = $l['d']['n'] . ', ' . $cols[$k]['n'] . ': «' . self::str($x, 'valore', 60) . '» (voci: ' . implode(', ', self::options($cols[$k])) . ')';
                continue;
            }
            $src = esc_url_raw(self::str($x, 'fonte', 600), ['http', 'https']);
            $new = ['x' => (string) $v, 'd' => self::today(), 'by' => $this->uid, 'c' => $c['id'], 'ai' => 1] + ($src ? ['src' => $src] : []);
            $old = isset($l['d']['v'][$k]) ? $l['d']['v'][$k] : null;
            if (!$old || (string) $old['x'] === '' || !empty($old['ai'])) {
                $l['d']['v'][$k] = $new;
                $rep['scritti']++;
            } elseif (self::norm($old['x']) !== self::norm($v)) {
                $l['d']['p'][$k] = ['x' => (string) $v, 'd' => self::today()] + ($src ? ['src' => $src] : []);
                $rep['proposti']++;
            } else {
                continue;
            }
            $n++;
            if (!$src) {
                $rep['senza_fonte']++;
            }
        }
        return $n;
    }

    private static function report(array $rep)
    {
        if (isset($rep['colonne_sconosciute'])) {
            $rep['colonne_sconosciute'] = array_keys($rep['colonne_sconosciute']);
        }
        return array_filter($rep, function ($v) {
            return $v !== [] && $v !== 0;
        });
    }

    private function t_create(array $a)
    {
        if (!ZNK_Leads::can_create($this->uid)) {
            throw new ZNK_Claude_Err('L\'utente collegato non può lanciare campagne: le crea il responsabile.');
        }
        $t = self::str($a, 'titolo', 120);
        if ($t === '') {
            throw new ZNK_Claude_Err('Manca il titolo.');
        }
        foreach ($this->rows['camp'] as $c) {
            if (!$c['flag'] && self::norm($c['d']['t']) === self::norm($t)) {
                throw new ZNK_Claude_Err('Esiste già una campagna aperta con questo titolo (' . $c['id'] . '): usa lead_aggiungi, oppure scegli un altro titolo.');
            }
        }
        $start = self::day($a, 'lancio') ?: self::today();
        $end = self::day($a, 'chiusura_prevista');
        if ($end && $end < $start) {
            throw new ZNK_Claude_Err('La chiusura prevista è prima del lancio.');
        }
        $from = self::str($a, 'da_campagna') !== '' ? $this->find_camp(self::str($a, 'da_campagna')) : null;
        $src = $from ? $this->filter($from, isset($a['filtri']) ? $a['filtri'] : []) : [];
        $may = ZNK_Leads::is_admin($this->uid) ? array_keys($this->people) : array_merge([$this->uid], ZNK_Crm::team($this->uid));
        if (!empty($a['agenti']) && is_array($a['agenti'])) {
            $ag = array_values(array_unique(array_map(function ($n) {
                return $this->person((string) $n);
            }, array_filter($a['agenti'], 'is_string'))));
            if ($no = array_diff($ag, $may)) {
                throw new ZNK_Claude_Err('Non fa parte della squadra: ' . implode(', ', array_map([$this, 'name'], $no)) . '.');
            }
        } else {
            $ag = ZNK_Crm::team($this->uid) ?: [$this->uid];
        }
        $all = $this->cols();
        $cols = [];
        $put = [];
        foreach (isset($a['colonne']) && is_array($a['colonne']) ? $a['colonne'] : [] as $n) {
            $k = $this->find_col((string) $n, $all);
            if (!$k) {
                throw new ZNK_Claude_Err('Colonna non trovata: «' . (string) $n . '». Elenco comune: ' . implode(', ', array_column($all, 'n')) . '. Per crearne una usa colonne_nuove.');
            }
            $cols[] = $k;
        }
        if (!$cols) {
            $cols = $from ? (array) $from['d']['cols'] : array_keys(self::BASE);
        }
        foreach (array_slice(isset($a['colonne_nuove']) && is_array($a['colonne_nuove']) ? $a['colonne_nuove'] : [], 0, 20) as $x) {
            $n = self::str($x, 'nome', 60);
            if ($n === '') {
                continue;
            }
            if ($k = $this->find_col($n, $all)) {
                $cols[] = $k;
                continue;
            }
            $ty = ['scelta' => 'sel', 'si_no' => 'bool', 'voto' => 'voto', 'testo' => 'txt'];
            $ty = isset($ty[self::str($x, 'tipo')]) ? $ty[self::str($x, 'tipo')] : 'txt';
            $o = array_values(array_unique(array_filter(array_map(function ($y) {
                return is_string($y) ? mb_substr(sanitize_text_field($y), 0, 60) : '';
            }, isset($x['voci']) && is_array($x['voci']) ? $x['voci'] : []))));
            if ($ty === 'sel' && count($o) < 2) {
                throw new ZNK_Claude_Err("La colonna a scelta «{$n}» ha bisogno di almeno due voci.");
            }
            $id = 'lc-' . substr(ZNK_Claude_Data::uuid(), 0, 24);
            $put[] = ['id' => $id, 'kind' => 'lcol', 'd' => ['n' => $n, 't' => $ty] + ($ty === 'sel' ? ['o' => $o] : [])];
            $all[$id] = ['n' => $n, 't' => $ty, 'o' => $o, 'opt' => false];
            $cols[] = $id;
        }
        $cid = 'cp-' . ZNK_Claude_Data::uuid();
        $put[] = ['id' => $cid, 'kind' => 'camp', 'acl' => $ag, 'flag' => 0, 'd' => ['t' => $t, 'desc' => self::str($a, 'descrizione', 2000), 'start' => $start, 'end' => $end, 'idle' => 7, 'cols' => array_values(array_unique($cols)), 'files' => [], 'ai' => 1]];
        $i = (int) (microtime(true) * 1000);
        foreach ($src as $r) {
            $put[] = ['id' => 'lr-' . ZNK_Claude_Data::uuid(), 'kind' => 'lrow', 'camp' => $cid, 'ref' => $r['ref'], 'acl' => [], 'flag' => 0, 'd' => ['i' => $i++, 'prev' => $this->history($r['ref'])]];
        }
        $res = $this->put($put);
        if ($res[$cid] !== true) {
            throw new ZNK_Claude_Err('Campagna non creata: ' . self::why($res[$cid]) . '.');
        }
        return ['id' => $cid, 'titolo' => $t, 'agenti' => array_map([$this, 'name'], $ag), 'colonne' => $this->describe(array_intersect_key($all, array_flip($cols))), 'lead_ripresi' => count($src)];
    }

    private static function batch($a, $k)
    {
        $l = isset($a[$k]) && is_array($a[$k]) ? array_values(array_filter($a[$k], 'is_array')) : [];
        if (!$l) {
            throw new ZNK_Claude_Err("Manca «{$k}».");
        }
        if (count($l) > self::MAX) {
            throw new ZNK_Claude_Err('Al massimo ' . self::MAX . ' per volta: dividi in più chiamate.');
        }
        return $l;
    }

    private function t_add(array $a)
    {
        $c = $this->find_camp(self::str($a, 'campagna'), true);
        $cols = $this->camp_cols($c);
        $rep = ['nuovi' => 0, 'gia_conosciuti' => 0, 'gia_nella_campagna' => 0, 'scritti' => 0, 'proposti' => 0, 'senza_fonte' => 0];
        $here = array_fill_keys(array_column($this->rows_of($c['id']), 'ref'), true);
        $lead = $rows = [];
        $ids = [];
        $i = (int) (microtime(true) * 1000);
        foreach (self::batch($a, 'aziende') as $x) {
            $d = ['n' => self::str($x, 'nome', 200)];
            if ($d['n'] === '') {
                $rep['senza_nome'] = (isset($rep['senza_nome']) ? $rep['senza_nome'] : 0) + 1;
                continue;
            }
            foreach (self::FIELDS as $it => $k) {
                if (($v = self::str($x, $it, 200)) !== '') {
                    $d[$k] = $v;
                }
            }
            $id = $this->match($d);
            $prev = [];
            if ($id) {
                $l = $this->rows['lead'][$id];
                if (isset($here[$id])) {
                    $rep['gia_nella_campagna']++;
                } else {
                    $rep['gia_conosciuti']++;
                    $prev = $this->history($id);
                }
                $add = array_diff_key($d, array_filter($l['d']));
                $l['d'] = $add + $l['d'];
                foreach ($add as $k => $v) {
                    $l['d'][$k] = $v;
                }
                if ($this->apply($l, $c, $cols, isset($x['valori']) ? $x['valori'] : [], $rep) || $add) {
                    $lead[$id] = $l;
                }
            } else {
                $id = 'ld-' . ZNK_Claude_Data::uuid();
                $l = ['id' => $id, 'kind' => 'lead', 'rev' => 0, 'd' => $d + ['v' => []]];
                $this->apply($l, $c, $cols, isset($x['valori']) ? $x['valori'] : [], $rep);
                $rep['nuovi']++;
                $lead[$id] = $l;
            }
            $this->rows['lead'][$id] = $l;
            $this->index($l);
            if (!isset($here[$id])) {
                $here[$id] = true;
                $rows[$id] = ['id' => 'lr-' . ZNK_Claude_Data::uuid(), 'kind' => 'lrow', 'camp' => $c['id'], 'ref' => $id, 'acl' => [], 'flag' => 0, 'd' => ['i' => $i++] + ($prev ? ['prev' => $prev] : [])];
            }
            $ids[$id] = $l['d']['n'];
        }
        // Prima i lead nuovi con la loro riga, poi le modifiche a quelli già in campagna.
        $res = $this->put(array_merge(array_values(array_filter($lead, function ($l) {
            return !$l['rev'];
        })), array_values($rows), array_values(array_filter($lead, function ($l) {
            return $l['rev'];
        }))));
        $rep['non_salvati'] = $this->failed($res, $lead + array_column($rows, null, 'id'), $ids);
        return ['campagna' => $c['d']['t']] + self::report($rep) + ['lead' => array_map(function ($id, $n) {
            return ['id' => $id, 'nome' => $n];
        }, array_keys($ids), $ids)];
    }

    private function failed(array $res, array $items, array $names)
    {
        $out = [];
        foreach ($res as $id => $e) {
            if ($e !== true) {
                $ref = isset($items[$id]) && $items[$id]['kind'] === 'lrow' ? $items[$id]['ref'] : $id;
                $out[] = (isset($names[$ref]) ? $names[$ref] : $ref) . ': ' . self::why($e);
            }
        }
        return $out;
    }

    /** Riga di una campagna per id del lead o nome. */
    private function find_row(array $c, $q)
    {
        $k = self::k_name($q);
        foreach ($this->rows_of($c['id']) as $r) {
            if ($r['ref'] === $q || (isset($this->rows['lead'][$r['ref']]) && $k !== '' && self::k_name($this->rows['lead'][$r['ref']]['d']['n']) === $k)) {
                return $r;
            }
        }
        return null;
    }

    private function t_fill(array $a)
    {
        $c = $this->find_camp(self::str($a, 'campagna'), true);
        $cols = $this->camp_cols($c);
        $in = self::batch($a, 'righe');
        // Se qualcuno scrive nello stesso momento si rilegge e si riprova.
        for ($try = 0; $try < 3; $try++) {
            $rep = ['scritti' => 0, 'proposti' => 0, 'senza_fonte' => 0, 'non_trovati' => [], 'non_salvati' => []];
            $lead = $names = [];
            foreach ($in as $x) {
                $r = $this->find_row($c, self::str($x, 'lead'));
                if (!$r || !isset($this->rows['lead'][$r['ref']])) {
                    $rep['non_trovati'][] = self::str($x, 'lead');
                    continue;
                }
                $l = isset($lead[$r['ref']]) ? $lead[$r['ref']] : $this->rows['lead'][$r['ref']];
                if ($r['flag'] > 1) {
                    $rep['non_salvati'][] = $l['d']['n'] . ': riga già ' . self::STATES[$this->state($c, $r)];
                    continue;
                }
                if ($this->apply($l, $c, $cols, isset($x['valori']) ? $x['valori'] : [], $rep)) {
                    $lead[$l['id']] = $l;
                    $names[$l['id']] = $l['d']['n'];
                }
            }
            $res = $lead ? $this->put(array_values($lead)) : [];
            if (!in_array('znk_conflict', $res, true)) {
                break;
            }
            $this->load();
        }
        $rep['non_salvati'] = array_merge($rep['non_salvati'], $this->failed($res, $lead, $names));
        return ['campagna' => $c['d']['t'], 'righe_aggiornate' => count(array_keys($res, true, true))] + self::report($rep);
    }

    private function t_discard(array $a)
    {
        $c = $this->find_camp(self::str($a, 'campagna'), true);
        $why = self::str($a, 'motivo');
        if (!in_array($why, self::WHY, true)) {
            throw new ZNK_Claude_Err('Motivo non valido. Scegli tra: ' . implode(', ', self::WHY) . '.');
        }
        $re = self::day($a, 'riprova_dal');
        $put = $names = $miss = $no = [];
        foreach (array_slice(isset($a['lead']) && is_array($a['lead']) ? $a['lead'] : [], 0, self::MAX) as $q) {
            $r = is_string($q) ? $this->find_row($c, $q) : null;
            if (!$r) {
                $miss[] = is_string($q) ? $q : '?';
                continue;
            }
            $n = $this->rows['lead'][$r['ref']]['d']['n'];
            if ($r['flag']) {
                $no[] = $n . ': riga già in stato «' . self::STATES[$this->state($c, $r)] . '»';
                continue;
            }
            $r['flag'] = 1;
            $r['d'] = ['why' => $why, 're' => $re, 'by' => $this->uid, 'pd' => self::today(), 'ai' => 1] + $r['d'];
            $put[$r['id']] = $r;
            $names[$r['ref']] = $n;
        }
        $res = $put ? $this->put(array_values($put)) : [];
        return ['proposti' => count(array_keys($res, true, true)), 'nota' => 'Decide il responsabile in CRM › Scarti da confermare.'] + self::report(['non_trovati' => $miss, 'non_proposti' => array_merge($no, $this->failed($res, $put, $names))]);
    }
}
