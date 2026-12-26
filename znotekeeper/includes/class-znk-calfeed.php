<?php
if (!defined('ABSPATH')) {
    exit;
}

/**
 * Calendari Google e Microsoft dentro le Attività (3.33.0), senza applicazioni da registrare.
 *
 * - Lettura: dal link di condivisione del calendario in formato iCal. Google e Microsoft non lasciano leggere
 *   quei file da un'altra pagina web, quindi il sito fa da ponte: scarica il file e lo passa al browser, senza
 *   salvare né il link né gli appuntamenti. I link stanno cifrati tra i dati dell'utente (elemento 'calfeeds').
 *   Si accettano solo gli indirizzi dei calendari di Google e Microsoft: il ponte non apre altri siti.
 * - Scrittura: i link sono di sola lettura, quindi un appuntamento nuovo parte come invito per email (iCalendar)
 *   alla casella del calendario. Modifica e annullamento sono lo stesso invito con lo stesso UID.
 */
class ZNK_CalFeed
{
    const MAX_BYTES = 8388608;
    const MAX_PER_HOUR = 60;

    private static function err($code, $msg, $status = 400)
    {
        return new WP_Error($code, $msg, ['status' => $status]);
    }

    /** Il link è di un calendario iCal di Google o Microsoft? Restituisce l'indirizzo https pulito, o ''. */
    public static function clean_url($url)
    {
        $url = preg_replace('#^webcals?://#i', 'https://', trim((string) $url));
        if (strlen($url) > 2000 || preg_match('/[\s\x00-\x1f"<>\\\\]/', $url)) {
            return '';
        }
        $p = wp_parse_url($url);
        if (!is_array($p) || strtolower($p['scheme'] ?? '') !== 'https' || isset($p['user']) || isset($p['pass']) || (isset($p['port']) && (int) $p['port'] !== 443)) {
            return '';
        }
        $host = strtolower($p['host'] ?? '');
        $path = $p['path'] ?? '';
        $google = in_array($host, ['calendar.google.com', 'www.google.com'], true) && strpos($path, '/calendar/ical/') === 0;
        $ms = in_array($host, ['outlook.live.com', 'outlook.office365.com', 'outlook.office.com', 'outlook.cloud.microsoft'], true) && strpos($path, '/owa/') === 0;
        if ((!$google && !$ms) || !preg_match('/\.ics$/i', $path)) {
            return '';
        }
        return 'https://' . $host . $path . (isset($p['query']) ? '?' . $p['query'] : '');
    }

    /** POST /cal/feed {url}: scarica il calendario e lo restituisce. Il link viaggia nel corpo, così non resta nei registri del sito. */
    public static function feed($req)
    {
        $p = $req->get_json_params();
        $url = self::clean_url(is_array($p) && isset($p['url']) && is_string($p['url']) ? $p['url'] : '');
        if ($url === '') {
            return self::err('znk_cal_url', 'Il link non è di un calendario Google o Microsoft in formato iCal (.ics).');
        }
        for ($i = 0; $i < 4; $i++) {
            $r = wp_safe_remote_get($url, [
                'timeout' => 25,
                'redirection' => 0, // i rinvii si seguono a mano, solo verso indirizzi ammessi
                'limit_response_size' => self::MAX_BYTES + 1,
                'headers' => ['Accept' => 'text/calendar, */*;q=0.1'],
                'user-agent' => 'Mozilla/5.0 (compatible; ZNoteKeeper)',
            ]);
            if (is_wp_error($r)) {
                return self::err('znk_cal_net', 'Il calendario non risponde: riprovo tra poco.', 502);
            }
            $code = (int) wp_remote_retrieve_response_code($r);
            if ($code < 300 || $code >= 400) {
                break;
            }
            $loc = wp_remote_retrieve_header($r, 'location');
            $url = is_string($loc) ? self::clean_url(WP_Http::make_absolute_url($loc, $url)) : '';
            if ($url === '') {
                return self::err('znk_cal_gone', 'Il link non porta più al calendario: controlla che la condivisione sia ancora attiva.');
            }
        }
        if (in_array($code, [400, 401, 403, 404, 410], true)) {
            return self::err('znk_cal_gone', 'Il calendario non è più disponibile a questo link: forse la condivisione è stata tolta o il link è stato rigenerato.');
        }
        if ($code !== 200) {
            return self::err('znk_cal_net', 'Il calendario ha risposto con un errore (' . $code . '): riprovo tra poco.', 502);
        }
        $body = (string) wp_remote_retrieve_body($r);
        if (strlen($body) > self::MAX_BYTES) {
            return self::err('znk_cal_big', 'Il calendario è troppo grande (oltre 8 MB).');
        }
        if (strpos(substr(ltrim($body, "\xEF\xBB\xBF \r\n"), 0, 200), 'BEGIN:VCALENDAR') !== 0) {
            return self::err('znk_cal_bad', 'A quel link non c\'è un calendario iCal.');
        }
        return ['ics' => wp_check_invalid_utf8($body, true)];
    }

    // ---------- invito per email ----------

    private static function text($v, $max)
    {
        $v = is_string($v) ? wp_check_invalid_utf8($v, true) : '';
        $v = trim(preg_replace('/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/', '', str_replace(["\r\n", "\r"], "\n", $v)));
        return function_exists('mb_substr') ? mb_substr($v, 0, $max) : substr($v, 0, $max);
    }

    private static function ics_text($v)
    {
        return str_replace(['\\', ';', ',', "\n"], ['\\\\', '\\;', '\\,', '\\n'], $v);
    }

    /** Righe di al massimo 75 byte, senza spezzare i caratteri UTF-8. */
    private static function fold($line)
    {
        $out = '';
        $n = 0;
        foreach (preg_split('//u', $line, -1, PREG_SPLIT_NO_EMPTY) as $ch) {
            if ($n + strlen($ch) > 74) {
                $out .= "\r\n ";
                $n = 1;
            }
            $out .= $ch;
            $n += strlen($ch);
        }
        return $out;
    }

    public static function build_ics($e, $organizer, $name)
    {
        $cancel = $e['method'] === 'CANCEL';
        $cn = '"' . str_replace(['"', "\n"], ['', ' '], $name) . '"';
        $l = ['BEGIN:VCALENDAR', 'PRODID:-//Zaramella//ZNoteKeeper//IT', 'VERSION:2.0', 'CALSCALE:GREGORIAN', 'METHOD:' . $e['method'], 'BEGIN:VEVENT'];
        $l[] = 'UID:' . $e['uid'];
        $l[] = 'SEQUENCE:' . $e['seq'];
        $l[] = 'DTSTAMP:' . gmdate('Ymd\THis\Z');
        if ($e['all']) {
            $l[] = 'DTSTART;VALUE=DATE:' . $e['start'];
            $l[] = 'DTEND;VALUE=DATE:' . $e['end'];
        } else {
            $l[] = 'DTSTART:' . $e['start'];
            $l[] = 'DTEND:' . $e['end'];
        }
        $l[] = 'SUMMARY:' . self::ics_text($e['title']);
        if ($e['place'] !== '') {
            $l[] = 'LOCATION:' . self::ics_text($e['place']);
        }
        if ($e['desc'] !== '') {
            $l[] = 'DESCRIPTION:' . self::ics_text($e['desc']);
        }
        $l[] = 'ORGANIZER;CN=' . $cn . ':mailto:' . $organizer;
        $l[] = 'ATTENDEE;CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=FALSE;CN="' . $e['to'] . '":mailto:' . $e['to'];
        $l[] = 'STATUS:' . ($cancel ? 'CANCELLED' : 'CONFIRMED');
        $l[] = 'TRANSP:OPAQUE';
        $l[] = 'END:VEVENT';
        $l[] = 'END:VCALENDAR';
        return implode("\r\n", array_map([__CLASS__, 'fold'], $l)) . "\r\n";
    }

    /** POST /cal/invite: manda (o aggiorna, o annulla) un appuntamento alla casella del calendario. Il sito non conserva nulla. */
    public static function invite($req, $ctx)
    {
        $p = $req->get_json_params();
        $p = is_array($p) ? $p : [];
        $uid = (int) $ctx['user']->user_id;
        $all = !empty($p['all']);
        $e = [
            'method' => ($p['method'] ?? '') === 'cancel' ? 'CANCEL' : 'REQUEST',
            'to' => is_string($p['to'] ?? null) ? trim($p['to']) : '',
            'uid' => is_string($p['uid'] ?? null) ? $p['uid'] : '',
            'seq' => max(0, min(100000, (int) ($p['seq'] ?? 0))),
            'title' => str_replace("\n", ' ', self::text($p['title'] ?? '', 250)),
            'place' => str_replace("\n", ' ', self::text($p['place'] ?? '', 500)),
            'desc' => self::text($p['desc'] ?? '', 5000),
            'start' => is_string($p['start'] ?? null) ? $p['start'] : '',
            'end' => is_string($p['end'] ?? null) ? $p['end'] : '',
            'all' => $all,
        ];
        if (strlen($e['to']) > 190 || !is_email($e['to']) || preg_match('/["\\\\,;:<>\s]/', $e['to'])) {
            return self::err('znk_bad_email', 'L\'indirizzo email del calendario non è valido.');
        }
        if (!preg_match('/^[a-z0-9-]{8,60}@znotekeeper$/', $e['uid']) || $e['title'] === '') {
            return self::err('znk_bad', 'Mancano i dati dell\'appuntamento.');
        }
        $re = $all ? '/^\d{8}$/' : '/^\d{8}T\d{6}Z$/';
        if (!preg_match($re, $e['start']) || !preg_match($re, $e['end']) || strcmp($e['end'], $e['start']) <= 0) {
            return self::err('znk_bad', 'La fine deve essere dopo l\'inizio.');
        }
        $rk = 'znk_calinv_rate_' . $uid;
        $n = (int) get_transient($rk);
        if ($n >= self::MAX_PER_HOUR) {
            return self::err('znk_wait', 'Hai inviato troppi appuntamenti nell\'ultima ora. Riprova più tardi.', 429);
        }
        $wp = get_userdata($uid);
        $name = $wp ? str_replace(['"', "\r", "\n"], '', ZNK_Users::name($wp)) : 'ZNoteKeeper';
        $from = '';
        // L'organizzatore deve essere lo stesso indirizzo che spedisce, altrimenti Google e Outlook scartano l'invito.
        $hook = function ($m) use ($e, $name, &$from) {
            $from = $m->From;
            $ics = self::build_ics($e, $from, $name);
            $m->AltBody = self::plain($e);
            $m->Ical = $ics;
            $m->addStringAttachment($ics, 'invite.ics', 'base64', 'application/ics');
        };
        $name_filter = function () use ($name) {
            return $name . ' (ZNoteKeeper)';
        };
        add_action('phpmailer_init', $hook, 9999);
        add_filter('wp_mail_from_name', $name_filter, 999);
        $subj = ($e['method'] === 'CANCEL' ? 'Annullato: ' : ($e['seq'] > 0 ? 'Aggiornato: ' : 'Appuntamento: ')) . $e['title'];
        $ok = wp_mail($e['to'], $subj, '<!doctype html><html><head><meta charset="utf-8"></head><body>' . nl2br(esc_html(self::plain($e))) . '</body></html>', ['Content-Type: text/html; charset=UTF-8']);
        remove_action('phpmailer_init', $hook, 9999);
        remove_filter('wp_mail_from_name', $name_filter, 999);
        // L'oggetto delle email di WordPress è condiviso: l'invito non deve finire nell'email successiva.
        if (isset($GLOBALS['phpmailer']) && is_object($GLOBALS['phpmailer']) && property_exists($GLOBALS['phpmailer'], 'Ical')) {
            $GLOBALS['phpmailer']->Ical = '';
            $GLOBALS['phpmailer']->clearAttachments();
        }
        if (!$ok) {
            return self::err('znk_mail_fail', 'Il sito non è riuscito a spedire l\'email. Controlla la configurazione email di WordPress.', 502);
        }
        set_transient($rk, $n + 1, HOUR_IN_SECONDS);
        return ['ok' => true, 'from' => $from];
    }

    private static function plain($e)
    {
        $t = $e['title'];
        if ($e['place'] !== '') {
            $t .= "\nDove: " . $e['place'];
        }
        return $t . ($e['desc'] !== '' ? "\n\n" . $e['desc'] : '') . "\n\nInviato da ZNoteKeeper.";
    }
}
