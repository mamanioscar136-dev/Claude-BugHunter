<?php
require __DIR__ . '/../src/bootstrap.php';
start_session();
$err = null;
if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    require_post();
    $ip = $_SERVER['REMOTE_ADDR'] ?? '';
    // Freno de fuerza bruta: máx. 5 intentos fallidos por IP en 15 minutos
    $fails = (int)q1("SELECT COUNT(*) n FROM audit_log WHERE action='login_failed' AND ip=? AND created_at > UTC_TIMESTAMP() - INTERVAL 15 MINUTE", [$ip])['n'];
    $u = q1('SELECT * FROM admins WHERE email=? AND is_active=1', [trim((string)$_POST['email'])]);
    if ($fails >= 5) {
        $err = 'Demasiados intentos. Espere 15 minutos.';
    } elseif ($u && password_verify((string)$_POST['password'], $u['password_hash'])) {
        session_regenerate_id(true);
        $_SESSION['admin'] = ['id' => (int)$u['id'], 'email' => $u['email'], 'name' => $u['display_name']];
        ex('UPDATE admins SET last_login_at=UTC_TIMESTAMP() WHERE id=?', [$u['id']]);
        audit('login_ok', 'admins', $u['id']);
        redirect('/index.php');
    } else {
        ex("INSERT INTO audit_log (actor, action, details_json, ip) VALUES ('system','login_failed',?,?)",
           [json_encode(['email' => substr((string)$_POST['email'], 0, 120)]), $ip]);
        $err = 'Credenciales inválidas.';
    }
}
layout_start('Ingreso');
?>
<form method="post" class="card narrow">
  <?= csrf_field() ?>
  <?php if ($err): ?><p class="error"><?= h($err) ?></p><?php endif ?>
  <label>Correo <input type="email" name="email" required autofocus></label>
  <label>Contraseña <input type="password" name="password" required></label>
  <button>Ingresar</button>
</form>
<?php layout_end();
