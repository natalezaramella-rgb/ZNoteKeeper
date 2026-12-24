<?php
// Rimozione del plugin da WordPress: cancella tabelle e opzioni.
if (!defined('WP_UNINSTALL_PLUGIN')) {
    exit;
}
require_once __DIR__ . '/includes/class-znk-db.php';
ZNK_DB::drop_all();
require_once __DIR__ . '/includes/class-znk-access.php';
ZNK_Access::drop();
require_once __DIR__ . '/includes/class-znk-vault.php';
ZNK_Vault::drop();
require_once __DIR__ . '/includes/class-znk-mfa.php';
ZNK_Mfa::drop();
require_once __DIR__ . '/includes/class-znk-claude.php';
ZNK_Claude::drop();
require_once __DIR__ . '/includes/class-znk-share.php';
ZNK_Share::drop();
require_once __DIR__ . '/includes/class-znk-board.php';
ZNK_Board::drop();
foreach (['znk_db_version', 'znk_site_secret', 'znk_mail', 'znk_mail_auth_check', 'znk_mail_rate', 'znk_mail_last_check', 'znk_mail_log', 'znk_vapid', 'znk_rewrite_version', 'znk_gtasks', 'znk_glogin', 'znk_glogin_req', 'znk_db_quota_mb'] as $o) {
    delete_option($o);
}
