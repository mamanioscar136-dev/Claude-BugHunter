<?php
require __DIR__ . '/../src/bootstrap.php';
require_login();
$base = realpath(env('STORAGE_DIR', '/data/storage'));
if (isset($_GET['shot'])) {
    $r = q1('SELECT screenshot_path p FROM human_interventions WHERE id=?', [(int)$_GET['shot']]); $mime = 'image/png'; $name = 'captura.png';
} else {
    $r = q1('SELECT file_path p, mime_type, original_name FROM attachments WHERE id=?', [(int)($_GET['id'] ?? 0)]);
    $mime = $r['mime_type'] ?? 'application/octet-stream'; $name = $r['original_name'] ?? 'archivo';
}
$path = $r ? realpath($base . '/' . $r['p']) : false;
if (!$path || !$base || !str_starts_with($path, $base . DIRECTORY_SEPARATOR) || !is_file($path)) { http_response_code(404); exit('No encontrado'); }
$inline = in_array($mime, ['image/jpeg', 'image/png', 'image/webp', 'image/gif'], true) && empty($_GET['dl']);
header('Content-Type: ' . ($inline ? $mime : 'application/octet-stream'));
header('X-Content-Type-Options: nosniff');
header("Content-Security-Policy: default-src 'none'; sandbox");
header('Content-Disposition: ' . ($inline ? 'inline' : 'attachment') . '; filename="' . preg_replace('/[^A-Za-z0-9._-]/', '_', $name) . '"');
header('Content-Length: ' . filesize($path));
readfile($path);
