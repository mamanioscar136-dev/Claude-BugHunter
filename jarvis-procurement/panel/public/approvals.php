<?php
require __DIR__ . '/../src/bootstrap.php';
require_login();
$rows = q("SELECT m.id, m.status, m.purpose, m.round_no, m.created_at, LEFT(m.body_original, 400) excerpt, c.project_supplier_id ps, s.name, p.title
           FROM messages m JOIN conversations c ON c.id=m.conversation_id JOIN project_suppliers x ON x.id=c.project_supplier_id
           JOIN suppliers s ON s.id=x.supplier_id JOIN research_projects p ON p.id=x.project_id
           WHERE m.direction='out' AND m.status IN ('pending_approval','blocked','approved') ORDER BY m.id");
layout_start('Mensajes salientes por revisar');
?>
<p><small>En modo <b>SEND_MODE=approval</b> (recomendado) ningún mensaje sale sin su aprobación. Los mensajes BLOQUEADOS violaron una barrera de seguridad y no pueden enviarse sin corregirse.</small></p>
<table><tr><th>#</th><th>Investigación</th><th>Proveedor</th><th>Propósito</th><th>Estado</th><th>Extracto</th><th></th></tr>
<?php foreach ($rows as $r): ?><tr><td><?= $r['id'] ?></td><td><?= h($r['title']) ?></td><td><?= h($r['name']) ?></td><td><?= h($r['purpose']) ?> <?= $r['round_no'] ? 'R' . $r['round_no'] : '' ?></td>
<td><?= status_pill($r['status']) ?></td><td><small><?= nl2br(h($r['excerpt'])) ?>…</small></td><td><a class="btn" href="/conversation.php?ps=<?= $r['ps'] ?>">Revisar</a></td></tr><?php endforeach ?>
<?php if (!$rows): ?><tr><td colspan="7">Nada pendiente.</td></tr><?php endif ?></table>
<?php layout_end();
