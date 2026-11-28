<?php
require __DIR__ . '/../src/bootstrap.php';
require_login();
$e = q1('SELECT e.*, q.incoterm, q.unit_price, s.name, ps.project_id FROM import_cost_estimates e JOIN quotes q ON q.id=e.quote_id
         JOIN project_suppliers ps ON ps.id=q.project_supplier_id JOIN suppliers s ON s.id=ps.supplier_id WHERE e.id=?', [(int)($_GET['id'] ?? 0)]) ?? exit('No encontrado');
layout_start('Costo puesto en Santa Cruz — ' . $e['name']);
?>
<p><a href="/project.php?id=<?= $e['project_id'] ?>">← volver</a> · Cotización #<?= $e['quote_id'] ?> (<?= h($e['incoterm']) ?> <?= money($e['unit_price'], 4) ?>) · Cantidad <?= $e['qty'] ?> · Calculado <?= h($e['created_at']) ?> UTC</p>
<table><tr><th>Concepto</th><th>Monto USD</th><th>Tipo</th><th>Fuente</th><th>Fecha dato</th><th>Fórmula</th></tr>
<?php foreach (json_decode($e['lines_json'], true) as $l): ?><tr><td><?= h($l['concept']) ?></td><td class="num"><?= money($l['amount']) ?></td>
<td><span class="pill <?= $l['status'] === 'confirmed' ? 's-sent' : 's-pending_approval' ?>"><?= $l['status'] === 'confirmed' ? 'Confirmado' : 'Estimado' ?></span></td>
<td><small><?= h($l['source']) ?></small></td><td><?= h($l['source_date']) ?></td><td><small><?= h($l['formula']) ?></small></td></tr><?php endforeach ?>
<tr><th>TOTAL puesto en Santa Cruz</th><th class="num"><?= money($e['total_landed']) ?></th><th colspan="4">Unitario: <?= money($e['unit_landed'], 4) ?> USD · <?= money($e['confirmed_share'] * 100, 0) ?>% basado en datos confirmados</th></tr></table>
<?php $w = json_decode($e['warnings_json'] ?? '[]', true); if ($w): ?><div class="card"><b>Advertencias</b><ul><?php foreach ($w as $x): ?><li><?= h($x) ?></li><?php endforeach ?></ul></div><?php endif ?>
<?php layout_end();
