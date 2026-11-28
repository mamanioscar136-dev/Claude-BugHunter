<?php
require __DIR__ . '/../src/bootstrap.php';
$admin = require_login();
const REASON_ES = ['captcha' => 'CAPTCHA', 'login_required' => 'Inicio de sesión requerido', 'mfa' => 'Verificación MFA',
    'unexpected_page' => 'Página inesperada / selectores', 'authorization_needed' => 'Requiere su autorización',
    'policy_block' => 'Bloqueado por política', 'fraud_risk' => 'RIESGO DE FRAUDE', 'platform_limit' => 'Función no disponible'];
if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    require_post();
    $iid = (int)$_POST['iid']; $i = q1('SELECT * FROM human_interventions WHERE id=?', [$iid]);
    if ($i && $i['status'] === 'open') {
        $res = $_POST['action'] === 'resolve' ? 'resolved' : 'dismissed';
        ex('UPDATE human_interventions SET status=?, resolved_by=?, resolution_note=?, resolved_at=UTC_TIMESTAMP() WHERE id=?',
           [$res, $admin['id'], trim((string)$_POST['note']) ?: null, $iid]);
        if ($res === 'resolved' && $i['task_id']) {
            // Reanudar la tarea suspendida (p. ej. tras resolver CAPTCHA/login por noVNC)
            ex("UPDATE tasks SET status='pending', run_after=UTC_TIMESTAMP(), attempts=0 WHERE id=? AND status='waiting_human'", [$i['task_id']]);
        }
        if ($i['project_id']) ex("UPDATE research_projects SET status='negotiating' WHERE id=? AND status='waiting_human'", [$i['project_id']]);
        audit('intervention_' . $res, 'human_interventions', $iid, ['note' => $_POST['note'] ?? '']);
    }
    redirect('/interventions.php');
}
$rows = q("SELECT * FROM human_interventions ORDER BY status='open' DESC, id DESC LIMIT 200");
layout_start('Intervenciones humanas');
?>
<div class="card"><p><b>CAPTCHA / login / MFA:</b> el agente nunca los evade. Conéctese al navegador del VPS con
<code>ssh -L 6080:127.0.0.1:6080 usuario@su-vps</code> y abra <code>http://localhost:6080/vnc.html</code>, resuelva usted el control y luego marque "Resuelto": la tarea se reanuda.</p></div>
<?php foreach ($rows as $i): ?>
<div class="card <?= $i['status'] === 'open' ? 'open' : 'muted' ?>" id="i<?= $i['id'] ?>">
<p><b><?= h(REASON_ES[$i['reason']] ?? $i['reason']) ?></b> · #<?= $i['id'] ?> · <?= h($i['created_at']) ?> UTC · <?= h($i['status']) ?>
<?php if ($i['project_id']): ?> · <a href="/project.php?id=<?= $i['project_id'] ?>">investigación #<?= $i['project_id'] ?></a><?php endif ?></p>
<pre><?= h($i['details']) ?></pre>
<?php if ($i['screenshot_path']): ?><p><a href="/file.php?shot=<?= $i['id'] ?>" target="_blank">Ver captura de pantalla</a></p><?php endif ?>
<?php if ($i['status'] === 'open'): ?><form method="post" class="actions"><?= csrf_field() ?><input type="hidden" name="iid" value="<?= $i['id'] ?>">
<input name="note" placeholder="Nota de resolución"><button name="action" value="resolve" class="primary">Resuelto (reanudar)</button><button name="action" value="dismiss">Descartar</button></form>
<?php else: ?><p><small>Nota: <?= h($i['resolution_note']) ?> · <?= h($i['resolved_at']) ?></small></p><?php endif ?>
</div>
<?php endforeach ?>
<?php layout_end();
