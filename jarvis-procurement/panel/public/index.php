<?php
require __DIR__ . '/../src/bootstrap.php';
require_login();
$projects = q("SELECT p.*, (SELECT COUNT(*) FROM project_suppliers ps WHERE ps.project_id=p.id) n_sup,
                (SELECT COUNT(*) FROM quotes qq JOIN project_suppliers ps ON ps.id=qq.project_supplier_id WHERE ps.project_id=p.id AND qq.is_current=1) n_quotes
               FROM research_projects p ORDER BY p.updated_at DESC LIMIT 100");
$hb = q1("SELECT state_value, updated_at FROM agent_state WHERE state_key='heartbeat'");
$alive = $hb && strtotime($hb['updated_at'] . ' UTC') > time() - 300;
$notes = q("SELECT * FROM notifications ORDER BY id DESC LIMIT 10");
layout_start('Panel de compras');
?>
<div class="grid3">
  <div class="card"><h3>Agente 24/7</h3><p><?= $alive ? '<span class="pill s-sent">Activo</span>' : '<span class="pill s-blocked">Sin señal</span>' ?>
    <br><small>Último latido: <?= h($hb['state_value'] ?? 'nunca') ?> UTC</small></p></div>
  <div class="card"><h3>Mensajes por aprobar</h3><p class="big"><a href="/approvals.php"><?= (int)q1("SELECT COUNT(*) n FROM messages WHERE status='pending_approval'")['n'] ?></a></p></div>
  <div class="card"><h3>Intervenciones abiertas</h3><p class="big"><a href="/interventions.php"><?= (int)q1("SELECT COUNT(*) n FROM human_interventions WHERE status='open'")['n'] ?></a></p></div>
</div>
<h2>Investigaciones</h2>
<table><tr><th>#</th><th>Título</th><th>Producto</th><th>Estado</th><th>Proveedores</th><th>Cotizaciones</th><th>Máx. USD/u</th><th>Actualizado</th></tr>
<?php foreach ($projects as $p): ?>
<tr><td><?= $p['id'] ?></td><td><a href="/project.php?id=<?= $p['id'] ?>"><?= h($p['title']) ?></a></td><td><?= h($p['product_query']) ?></td>
<td><?= status_pill($p['status']) ?></td><td><?= $p['n_sup'] ?></td><td><?= $p['n_quotes'] ?></td><td><?= money($p['max_unit_price'], 4) ?></td><td><?= h($p['updated_at']) ?></td></tr>
<?php endforeach ?>
<?php if (!$projects): ?><tr><td colspan="8">Aún no hay investigaciones. <a href="/project_new.php">Crear la primera</a>.</td></tr><?php endif ?>
</table>
<h2>Últimas notificaciones</h2>
<ul class="notes"><?php foreach ($notes as $n): ?>
<li class="lvl-<?= h($n['level']) ?>"><b><?= h($n['subject']) ?></b> <small><?= h($n['created_at']) ?></small><?php if ($n['link']): ?> · <a href="<?= h($n['link']) ?>">abrir</a><?php endif ?><br><small><?= nl2br(h(mb_substr($n['body'], 0, 300))) ?></small></li>
<?php endforeach ?></ul>
<?php layout_end();
