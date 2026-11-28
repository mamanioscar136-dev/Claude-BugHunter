<?php
// Solo para desarrollo local: php -S 127.0.0.1:8099 -t public public/router_dev.php  (en producción se usa Apache)
if (PHP_SAPI !== 'cli-server') { http_response_code(404); exit; }
$p = parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH);
if (preg_match('#^/api(/|$)#', $p)) { require __DIR__ . '/api/index.php'; return true; }
return false;
