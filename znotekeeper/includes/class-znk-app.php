<?php
if (!defined('ABSPATH')) {
    exit;
}

/**
 * Pagine dell'app: guscio PWA (/znotekeeper/), service worker, manifest,
 * collegamento del dispositivo (/znotekeeper/pair/) e conferma del recupero
 * via email (/znotekeeper/recover/).
 */
class ZNK_App
{
    const ROUTES = ['app', 'sw', 'manifest', 'pair', 'recover', 'google', 'microsoft', 'login'];

    public static function init()
    {
        add_action('init', [__CLASS__, 'add_rewrites']);
        add_filter('query_vars', function ($v) {
            $v[] = 'znk';
            return $v;
        });
        add_action('template_redirect', [__CLASS__, 'dispatch'], 0);
        // Rigenera le regole quando cambia la versione del plugin.
        add_action('init', function () {
            if (get_option('znk_rewrite_version') !== ZNK_VERSION) {
                flush_rewrite_rules(false);
                update_option('znk_rewrite_version', ZNK_VERSION);
            }
        }, 99);
        // Voce "ZNoteKeeper" nella barra di amministrazione per gli utenti abilitati.
        add_action('admin_bar_menu', function ($bar) {
            if (is_user_logged_in() && ZNK_Users::is_enabled(get_current_user_id())) {
                $bar->add_node(['id' => 'znotekeeper', 'title' => 'ZNoteKeeper', 'href' => self::url('')]);
            }
        }, 80);
    }

    public static function add_rewrites()
    {
        add_rewrite_rule('^znotekeeper/?$', 'index.php?znk=app', 'top');
        add_rewrite_rule('^znotekeeper/sw\.js$', 'index.php?znk=sw', 'top');
        add_rewrite_rule('^znotekeeper/manifest\.webmanifest$', 'index.php?znk=manifest', 'top');
        add_rewrite_rule('^znotekeeper/pair/?$', 'index.php?znk=pair', 'top');
        add_rewrite_rule('^znotekeeper/recover/?$', 'index.php?znk=recover', 'top');
        add_rewrite_rule('^znotekeeper/google/?$', 'index.php?znk=google', 'top');
        add_rewrite_rule('^znotekeeper/microsoft/?$', 'index.php?znk=microsoft', 'top');
        add_rewrite_rule('^znotekeeper/login/?$', 'index.php?znk=login', 'top');
    }

    public static function pretty()
    {
        return (bool) get_option('permalink_structure');
    }

    /** URL di una pagina dell'app ('' = app, 'pair/', 'recover/', 'sw.js', 'manifest.webmanifest'). */
    public static function url($path)
    {
        if (self::pretty()) {
            return home_url('/znotekeeper/' . $path);
        }
        $map = ['' => 'app', 'pair/' => 'pair', 'recover/' => 'recover', 'google/' => 'google', 'microsoft/' => 'microsoft', 'login/' => 'login', 'sw.js' => 'sw', 'manifest.webmanifest' => 'manifest'];
        return add_query_arg('znk', isset($map[$path]) ? $map[$path] : 'app', home_url('/'));
    }

    public static function dispatch()
    {
        $r = get_query_var('znk');
        if (!$r || !in_array($r, self::ROUTES, true)) {
            return;
        }
        call_user_func([__CLASS__, 'route_' . $r]);
        exit;
    }

    private static function security_headers()
    {
        header('X-Content-Type-Options: nosniff');
        header('Referrer-Policy: no-referrer');
        header('X-Frame-Options: DENY');
        header('Permissions-Policy: camera=(), microphone=(), geolocation=()');
        header("Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data: https://maps.googleapis.com; connect-src 'self' https://tasks.googleapis.com https://maps.googleapis.com https://routes.googleapis.com https://www.googleapis.com https://graph.microsoft.com; worker-src 'self'; manifest-src 'self'; font-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
    }

    public static function asset($rel)
    {
        return ZNK_URL . 'app/' . $rel . '?v=' . ZNK_VERSION;
    }

    public static function assets()
    {
        return [
            'app.css',
            'vendor/marked.umd.js',
            'vendor/purify.min.js',
            'vendor/turndown.browser.umd.js',
            'vendor/turndown-plugin-gfm.js',
            'js/main.js', 'js/db.js', 'js/crypto.js', 'js/api.js', 'js/store.js', 'js/ui.js', 'js/md.js',
            'js/editor.js', 'js/draw.js', 'js/notes.js', 'js/tasks.js', 'js/search.js', 'js/settings.js',
            'js/lock.js', 'js/zip.js', 'js/datepicker.js', 'js/icons.js', 'js/mailin.js', 'js/transfer.js', 'js/onenote.js', 'js/ctx.js', 'js/access.js', 'js/secrets.js', 'js/vault.js', 'js/share.js', 'js/mfa.js', 'js/zlock.js', 'js/ntree.js', 'js/struct.js', 'js/attach.js', 'js/gtasks.js', 'js/projects.js', 'js/tagcolor.js', 'js/meet.js', 'js/giro.js', 'js/tags.js', 'js/tagsugg.js', 'js/claude.js', 'js/watch.js', 'js/people.js', 'js/pick.js', 'js/crm.js', 'js/crm-core.js', 'js/crm-people.js', 'js/crm-import.js', 'js/sheet.js', 'js/crm-shared.js', 'js/crm-catalog.js', 'js/crm-sales.js', 'js/crm-trip.js', 'js/crm-cal.js', 'js/crm-team.js', 'js/crm-leads.js', 'js/crm-leads-core.js', 'js/nbshare.js', 'js/sharekey.js', 'js/board.js', 'js/boardkey.js', 'js/calfeeds.js', 'js/calics.js', 'vendor/ical.min.js', 'vault.css', 'meet.css', 'crm.css',
            'icons/logo.svg', 'icons/logo-light.svg', 'icons/favicon.svg', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/maskable-512.png', 'icons/badge-96.png',
        ];
    }

    private static function config()
    {
        return [
            'version' => ZNK_VERSION,
            'rest' => esc_url_raw(rest_url('znk/v1/')),
            'app' => self::url(''),
            'pair' => self::url('pair/'),
            'google' => self::url('google/'),
            'microsoft' => self::url('microsoft/'),
            'sw' => self::url('sw.js'),
            'assets' => ZNK_URL . 'app/',
            'site' => wp_specialchars_decode(get_bloginfo('name'), ENT_QUOTES),
            'home' => home_url('/'),
        ];
    }

    private static function head($title, $extra = '')
    {
        $theme = ZNK_Style::accent();
        $style = ZNK_Style::app_css();
        echo '<!doctype html><html lang="it"><head><meta charset="utf-8">';
        echo '<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover,interactive-widget=resizes-content">';
        echo '<title>' . esc_html($title) . '</title>';
        echo '<meta name="theme-color" content="' . $theme . '">';
        echo '<meta name="robots" content="noindex,nofollow">';
        echo '<meta name="apple-mobile-web-app-capable" content="yes"><meta name="mobile-web-app-capable" content="yes">';
        echo '<meta name="apple-mobile-web-app-title" content="ZNote"><meta name="apple-mobile-web-app-status-bar-style" content="default">';
        echo '<link rel="manifest" href="' . esc_url(self::url('manifest.webmanifest')) . '">';
        echo '<link rel="icon" href="' . esc_url(self::asset('icons/favicon.ico')) . '" sizes="32x32">';
        echo '<link rel="icon" href="' . esc_url(self::asset('icons/favicon.svg')) . '" type="image/svg+xml">';
        echo '<link rel="icon" href="' . esc_url(self::asset('icons/icon-32.png')) . '" sizes="32x32" type="image/png">';
        echo '<link rel="apple-touch-icon" href="' . esc_url(self::asset('icons/apple-touch-icon.png')) . '">';
        echo '<meta name="msapplication-TileColor" content="#0A0C10"><meta name="msapplication-TileImage" content="' . esc_url(self::asset('icons/icon-144.png')) . '">';
        echo '<link rel="stylesheet" href="' . esc_url(self::asset('app.css')) . '">';
        echo '<link rel="stylesheet" href="' . esc_url(self::asset('vault.css')) . '">';
        echo '<link rel="stylesheet" href="' . esc_url(self::asset('meet.css')) . '">';
        echo '<link rel="stylesheet" href="' . esc_url(self::asset('crm.css')) . '">';
        if ($style !== '') {
            // aspetto del sito (colori e caratteri del tema): valori già validati da ZNK_Style
            echo '<style id="znk-style">' . str_replace('</', '<\\/', $style) . '</style>';
        }
        echo $extra;
        echo '<script type="application/json" id="znk-config">' . wp_json_encode(self::config(), JSON_HEX_TAG | JSON_HEX_AMP) . '</script>';
        echo '</head>';
    }

    /** HTML del guscio: sempre uguale per una versione, così il service worker ne conosce l'impronta. */
    private static function shell_html()
    {
        ob_start();
        self::head('ZNoteKeeper');
        echo '<body><div id="app" class="app"><div class="boot"><div class="logo">ZN</div><p>Caricamento…</p></div></div>';
        foreach (['vendor/marked.umd.js', 'vendor/purify.min.js', 'vendor/turndown.browser.umd.js', 'vendor/turndown-plugin-gfm.js'] as $v) {
            echo '<script src="' . esc_url(self::asset($v)) . '"></script>';
        }
        echo '<script type="module" src="' . esc_url(self::asset('js/main.js')) . '"></script>';
        echo '</body></html>';
        return ob_get_clean();
    }

    public static function route_app()
    {
        nocache_headers();
        self::security_headers();
        header('Content-Type: text/html; charset=utf-8');
        echo self::shell_html();
    }

    /**
     * Impronte SHA-256 dei file dell'app, per percorso. Il service worker usa una
     * copia in cache solo se l'impronta coincide: uno script di un'altra pagina del
     * sito (stessa origine) potrebbe altrimenti sostituire i file in cache e
     * restare nascosto nell'app anche dopo.
     */
    private static function hashes()
    {
        $out = [];
        $base = wp_parse_url(ZNK_URL . 'app/', PHP_URL_PATH);
        $dir = ZNK_DIR . 'app/';
        $it = new RecursiveIteratorIterator(new RecursiveDirectoryIterator($dir, FilesystemIterator::SKIP_DOTS));
        foreach ($it as $f) {
            if (!$f->isFile() || !preg_match('/\.(js|css|png|svg|ico|webmanifest)$/', $f->getFilename())) {
                continue;
            }
            $rel = str_replace('\\', '/', substr($f->getPathname(), strlen($dir)));
            if ($rel === 'sw-body.js') {
                continue;
            }
            $out[$base . $rel] = base64_encode(hash_file('sha256', $f->getPathname(), true));
        }
        return $out;
    }

    public static function route_manifest()
    {
        header('Content-Type: application/manifest+json; charset=utf-8');
        header('Cache-Control: public, max-age=3600');
        $start = self::url('');
        echo wp_json_encode([
            'name' => 'ZNoteKeeper',
            'short_name' => 'ZNote',
            'description' => 'Diario e attività riservati',
            'id' => $start,
            'start_url' => $start,
            'scope' => self::pretty() ? home_url('/znotekeeper/') : home_url('/'),
            'display' => 'standalone',
            'display_override' => ['window-controls-overlay', 'standalone'],
            'orientation' => 'any',
            'background_color' => ZNK_Style::background(),
            'theme_color' => ZNK_Style::accent(),
            'lang' => 'it',
            'icons' => array_merge(
                array_map(function ($n) {
                    return ['src' => self::asset("icons/icon-$n.png"), 'sizes' => "{$n}x{$n}", 'type' => 'image/png', 'purpose' => 'any'];
                }, [48, 72, 96, 144, 192, 256, 512]),
                [
                    ['src' => self::asset('icons/logo.svg'), 'sizes' => 'any', 'type' => 'image/svg+xml', 'purpose' => 'any'],
                    ['src' => self::asset('icons/maskable-192.png'), 'sizes' => '192x192', 'type' => 'image/png', 'purpose' => 'maskable'],
                    ['src' => self::asset('icons/maskable-512.png'), 'sizes' => '512x512', 'type' => 'image/png', 'purpose' => 'maskable'],
                ]
            ),
            'shortcuts' => [
                ['name' => 'Nuova pagina', 'url' => add_query_arg('do', 'new-page', $start)],
                ['name' => 'Nuova attività', 'url' => add_query_arg('do', 'new-task', $start)],
                ['name' => 'Cerca', 'url' => add_query_arg('do', 'search', $start)],
            ],
        ], JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
    }

    public static function route_sw()
    {
        header('Content-Type: application/javascript; charset=utf-8');
        header('Cache-Control: no-cache');
        header('Service-Worker-Allowed: ' . (self::pretty() ? wp_parse_url(home_url('/znotekeeper/'), PHP_URL_PATH) : '/'));
        $assets = array_map([__CLASS__, 'asset'], self::assets());
        $cfg = [
            'version' => ZNK_VERSION,
            'shell' => self::url(''),
            'assets' => $assets,
            'icon' => self::asset('icons/icon-192.png'),
            'badge' => self::asset('icons/badge-96.png'),
            'hashes' => self::hashes(),
            'shell_hash' => base64_encode(hash('sha256', self::shell_html(), true)),
        ];
        echo 'const ZNK = ' . wp_json_encode($cfg, JSON_UNESCAPED_SLASHES) . ";\n";
        readfile(ZNK_DIR . 'app/sw-body.js');
    }

    public static function route_pair()
    {
        nocache_headers();
        if (!is_user_logged_in()) {
            wp_safe_redirect(self::login_url(self::current_url()));
            exit;
        }
        self::security_headers();
        header('Content-Type: text/html; charset=utf-8');
        $uid = get_current_user_id();
        $u = wp_get_current_user();
        $enabled = ZNK_Users::is_enabled($uid);
        self::head('Collega dispositivo · ZNoteKeeper', '<script type="application/json" id="znk-pair">' . wp_json_encode([
            'nonce' => wp_create_nonce('wp_rest'),
            'enabled' => $enabled,
            'name' => ZNK_Users::name($u),
        ], JSON_HEX_TAG | JSON_HEX_AMP) . '</script>');
        echo '<body><div class="app"><section class="screen lock"><div class="logo">ZN</div>';
        if ($enabled) {
            echo '<h2>Collego questo dispositivo</h2><p id="msg">Un attimo…</p>';
        } else {
            echo '<h2>Accesso non abilitato</h2><p>Il tuo utente <b>' . esc_html($u->user_login) . '</b> non è abilitato a ZNoteKeeper. Chiedi all\'amministratore del sito di abilitarlo da Utenti › ZNoteKeeper.</p>';
            echo '<a class="btn ghost" href="' . esc_url(home_url('/')) . '">Torna al sito</a>';
        }
        echo '</section></div><script type="module" src="' . esc_url(self::asset('js/pair.js')) . '"></script></body></html>';
    }

    private static function current_url()
    {
        $req = isset($_SERVER['REQUEST_URI']) ? wp_unslash($_SERVER['REQUEST_URI']) : '/';
        return home_url($req);
    }

    /** Pagina di accesso dell'app; $google = avvia subito l'accesso con Google. */
    public static function login_url($redirect = '', $google = false)
    {
        $args = [];
        if ($google) {
            $args['google'] = '1';
        }
        if ($redirect !== '') {
            $args['redirect_to'] = rawurlencode($redirect);
        }
        return add_query_arg($args, self::url('login/'));
    }

    private static function client_ip_key()
    {
        $ip = isset($_SERVER['REMOTE_ADDR']) ? (string) $_SERVER['REMOTE_ADDR'] : '';
        return 'znk_lf_' . substr(hash('sha256', $ip . '|' . wp_salt('auth')), 0, 32);
    }

    /** L'utente ha un'altra verifica in due passaggi di WordPress (plugin WP 2FA): va fatta sulla pagina del sito. */
    private static function has_wp_2fa($user)
    {
        $m = get_user_meta($user->ID, 'wp_2fa_enabled_methods', true);
        return !empty($m) || (bool) apply_filters('znk_login_needs_wp_login', false, $user);
    }

    /** WP 2FA è attivo e chiede il codice da sé, sulla pagina in cui è avvenuto l'accesso. */
    private static function wp_2fa_ready()
    {
        return has_action('wp_login', ['WP2FA\\Authenticator\\Login', 'wp_login']) !== false;
    }

    /**
     * Pagina di accesso di ZNoteKeeper (/znotekeeper/login/): nome utente e
     * password del sito e «Accedi con Google», nello stile dell'app, senza
     * passare dalla pagina di accesso di WordPress.
     * Chi ha la verifica in due passaggi del sito (plugin WP 2FA) scrive il
     * codice subito dopo, su questo stesso indirizzo.
     * La verifica in due passaggi di ZNoteKeeper resta allo sblocco dello
     * spazio, solo per chi l'ha attivata.
     */
    public static function route_login()
    {
        nocache_headers();
        $redirect = isset($_REQUEST['redirect_to']) ? wp_validate_redirect(wp_unslash($_REQUEST['redirect_to']), '') : '';
        if ($redirect === '') {
            $redirect = self::url('pair/');
        }
        if (!empty($_GET['google'])) {
            $_GET['redirect_to'] = $redirect;
            ZNK_GLogin::start();
            exit;
        }
        if (is_user_logged_in() && $_SERVER['REQUEST_METHOD'] !== 'POST') {
            wp_safe_redirect($redirect);
            exit;
        }
        $err = '';
        $login = '';
        if ($_SERVER['REQUEST_METHOD'] === 'POST') {
            $login = isset($_POST['log']) ? sanitize_user(wp_unslash($_POST['log'])) : '';
            $pass = isset($_POST['pwd']) ? (string) wp_unslash($_POST['pwd']) : '';
            $tok = isset($_POST['lt']) ? (string) $_POST['lt'] : '';
            $ck = isset($_COOKIE['znk_lt']) ? (string) $_COOKIE['znk_lt'] : '';
            $key = self::client_ip_key();
            $fails = (int) get_transient($key);
            if ($ck === '' || !hash_equals($ck, $tok)) {
                $err = 'La pagina è scaduta: riprova.';
            } elseif ($fails >= 10) {
                $err = 'Troppi tentativi errati: riprova tra un quarto d\'ora.';
            } elseif ($login === '' || $pass === '') {
                $err = 'Inserisci nome utente (o email) e password.';
            } elseif (substr($login, -14) === ' (ZNoteKeeper)') {
                // Il gestore di password del browser ha proposto la voce salvata allo sblocco delle note.
                $login = substr($login, 0, -14);
                $err = 'Il browser ha inserito la password delle note: qui serve quella del sito.';
            } else {
                // wp_authenticate passa dai filtri del sito (limiti ai tentativi di altri plugin compresi).
                $user = wp_authenticate($login, $pass);
                if (is_wp_error($user)) {
                    set_transient($key, $fails + 1, 15 * MINUTE_IN_SECONDS);
                    $code = $user->get_error_code();
                    $err = in_array($code, ['invalid_username', 'invalid_email', 'incorrect_password', 'empty_username', 'empty_password'], true)
                        ? 'Nome utente o password non corretti.'
                        : wp_strip_all_tags($user->get_error_message());
                } elseif (self::has_wp_2fa($user) && !self::wp_2fa_ready()) {
                    // Un'altra verifica in due passaggi che non sa lavorare da qui: si completa sulla pagina di WordPress.
                    wp_safe_redirect(add_query_arg('redirect_to', rawurlencode($redirect), wp_login_url()));
                    exit;
                } else {
                    delete_transient($key);
                    wp_set_auth_cookie($user->ID, !empty($_POST['rememberme']), is_ssl());
                    wp_set_current_user($user->ID);
                    // Con WP 2FA l'esecuzione finisce qui: annulla la sessione appena aperta e mostra la richiesta del codice.
                    do_action('wp_login', $user->user_login, $user);
                    wp_safe_redirect($redirect);
                    exit;
                }
            }
        }
        $lt = ZNK_Secret::token(16);
        setcookie('znk_lt', $lt, ['expires' => 0, 'path' => COOKIEPATH ? COOKIEPATH : '/', 'secure' => is_ssl(), 'httponly' => true, 'samesite' => 'Strict']);
        self::security_headers();
        header('Content-Type: text/html; charset=utf-8');
        $site = wp_specialchars_decode(get_bloginfo('name'), ENT_QUOTES);
        self::head('Accedi · ZNoteKeeper');
        echo '<body><div class="app"><section class="screen lock full znk-login">';
        echo '<div class="logo">ZN</div><h2>ZNoteKeeper</h2><p>Il diario riservato di ' . esc_html($site) . '. Accedi per collegare questo dispositivo.</p>';
        if (ZNK_GLogin::is_on()) {
            echo '<a class="btn ghost gbtn" href="' . esc_url(self::login_url($redirect, true)) . '">';
            echo '<svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9 3.5l6.7-6.7C35.6 2.4 30.2 0 24 0 14.6 0 6.6 5.4 2.6 13.3l7.8 6C12.3 13.6 17.7 9.5 24 9.5z"/><path fill="#4285F4" d="M46.1 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.4c-.5 2.9-2.2 5.3-4.6 6.9l7.5 5.8c4.4-4 6.8-10 6.8-17.2z"/><path fill="#FBBC05" d="M10.4 28.7c-.5-1.4-.8-3-.8-4.7s.3-3.2.8-4.7l-7.8-6C.9 16.6 0 20.2 0 24s.9 7.4 2.6 10.7l7.8-6z"/><path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.5-5.8c-2.1 1.4-4.8 2.3-8.4 2.3-6.3 0-11.7-4.1-13.6-9.8l-7.8 6C6.6 42.6 14.6 48 24 48z"/></svg>';
            echo 'Accedi con Google</a>';
            echo '<div class="or"><span>oppure</span></div>';
        }
        echo '<form method="post" action="' . esc_url(self::url('login/')) . '" autocomplete="on">';
        echo '<input type="hidden" name="lt" value="' . esc_attr($lt) . '"><input type="hidden" name="redirect_to" value="' . esc_attr($redirect) . '">';
        echo '<input class="field-in" name="log" type="text" placeholder="Nome utente o email" autocomplete="username" autocapitalize="off" spellcheck="false" required value="' . esc_attr($login) . '" aria-label="Nome utente o email">';
        echo '<input class="field-in" name="pwd" type="password" placeholder="Password del sito" autocomplete="current-password" required aria-label="Password del sito">';
        echo '<label class="check-line remember"><input type="checkbox" name="rememberme" value="1"> <span>Resta collegato</span></label>';
        echo '<button class="btn primary" type="submit">Accedi</button>';
        echo '<div class="err" role="alert">' . esc_html($err) . '</div></form>';
        echo '<a class="forgot" href="' . esc_url(wp_lostpassword_url(self::url(''))) . '">Password dimenticata?</a>';
        echo '<div class="tiny">Dopo l\'accesso le note si aprono con la tua password delle note, che conosci solo tu.</div>';
        echo '</section></div>';
        echo '<style>.znk-login .gbtn{background:#fff;color:#1f1f1f;border-color:#dadce0;margin-bottom:4px}.znk-login .or{display:flex;align-items:center;gap:12px;color:var(--muted);font-size:13px;margin:14px 0}.znk-login .or:before,.znk-login .or:after{content:"";flex:1;height:1px;background:var(--line)}.znk-login .err:empty{display:none}.znk-login .err{color:var(--danger);font-size:14px;margin-top:4px}.znk-login .forgot{display:inline-block;margin-top:14px}.znk-login .remember{justify-content:flex-start;text-align:left}</style>';
        echo '</body></html>';
    }

    public static function route_google()
    {
        ZNK_GTasks::route_callback();
    }

    public static function route_microsoft()
    {
        ZNK_Cal::route_callback();
    }

    public static function route_recover()
    {
        nocache_headers();
        if (!is_user_logged_in()) {
            wp_safe_redirect(self::login_url(self::current_url()));
            exit;
        }
        self::security_headers();
        header('Content-Type: text/html; charset=utf-8');
        self::head('Recupero accesso · ZNoteKeeper', '<script type="application/json" id="znk-pair">' . wp_json_encode([
            'nonce' => wp_create_nonce('wp_rest'),
            'mode' => 'recover',
        ], JSON_HEX_TAG | JSON_HEX_AMP) . '</script>');
        echo '<body><div class="app"><section class="screen lock"><div class="logo">ZN</div><h2>Recupero dell\'accesso</h2><p id="msg">Verifico il link…</p>';
        echo '<a class="btn ghost" id="go" href="' . esc_url(self::url('')) . '" hidden>Apri ZNoteKeeper</a>';
        echo '</section></div><script type="module" src="' . esc_url(self::asset('js/pair.js')) . '"></script></body></html>';
    }
}
