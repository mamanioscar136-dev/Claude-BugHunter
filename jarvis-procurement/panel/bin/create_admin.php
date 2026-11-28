<?php
// Uso: php bin/create_admin.php correo@dominio "Nombre"   (la contraseña se pide por consola)
require __DIR__ . '/../src/bootstrap.php';
if (PHP_SAPI !== 'cli') exit(1);
[$_, $email, $name] = $argv + [null, null, 'Administrador'];
if (!$email) { fwrite(STDERR, "Uso: php bin/create_admin.php correo \"Nombre\"\n"); exit(1); }
fwrite(STDOUT, 'Contraseña (mín. 12 caracteres): ');
system('stty -echo 2>/dev/null'); $pw = trim((string)fgets(STDIN)); system('stty echo 2>/dev/null'); echo "\n";
if (strlen($pw) < 12) { fwrite(STDERR, "Contraseña demasiado corta.\n"); exit(1); }
ex('INSERT INTO admins (email, display_name, password_hash) VALUES (?,?,?) ON DUPLICATE KEY UPDATE password_hash=VALUES(password_hash), display_name=VALUES(display_name)',
   [$email, $name, password_hash($pw, PASSWORD_DEFAULT)]);
ex("INSERT INTO audit_log (actor, action, entity, details_json) VALUES ('system','admin_created_or_reset','admins',?)", [json_encode(['email' => $email])]);
echo "Administrador listo: $email\n";
