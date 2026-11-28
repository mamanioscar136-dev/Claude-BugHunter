<?php
// Uso: php bin/create_token.php "ARUTNEV-GM PRO" read|read_write
require __DIR__ . '/../src/bootstrap.php';
if (PHP_SAPI !== 'cli') exit(1);
$name = $argv[1] ?? 'integracion'; $scope = ($argv[2] ?? 'read') === 'read_write' ? 'read_write' : 'read';
$token = 'jp_' . bin2hex(random_bytes(24));
ex('INSERT INTO api_tokens (name, token_hash, scope) VALUES (?,?,?)', [$name, hash('sha256', $token), $scope]);
ex("INSERT INTO audit_log (actor, action, entity, details_json) VALUES ('system','api_token_created','api_tokens',?)", [json_encode(['name' => $name, 'scope' => $scope])]);
echo "Token ($scope) — guárdelo ahora, no se vuelve a mostrar:\n$token\n";
