<?php
require __DIR__ . '/../src/bootstrap.php';
$admin = require_login();
$id = (int)($_GET['id'] ?? $_POST['id'] ?? 0);
$s = q1('SELECT * FROM suppliers WHERE id=?', [$id]) ?? exit('No encontrado');
if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    require_post();
    $act = $_POST['action'] ?? '';
    if ($act === 'discard') {
        ex("UPDATE suppliers SET status='discarded', discard_reason=? WHERE id=?", [trim($_POST['reason']) ?: 'sin motivo', $id]);
        ex("UPDATE project_suppliers SET stage='discarded', stop_reason='discarded_by_admin' WHERE supplier_id=? AND stage NOT IN ('offer_final','stopped')", [$id]);
        audit('supplier_discarded', 'suppliers', $id, ['reason' => $_POST['reason']]);
    } elseif ($act === 'restore') {
        ex("UPDATE suppliers SET status='active', discard_reason=NULL WHERE id=?", [$id]); audit('supplier_restored', 'suppliers', $id);
    } elseif ($act === 'notes') {
        ex('UPDATE suppliers SET quality_notes=?, contact_email=? WHERE id=?', [trim($_POST['quality_notes']) ?: null, filter_var($_POST['contact_email'], FILTER_VALIDATE_EMAIL) ?: null, $id]);
        audit('supplier_notes_updated', 'suppliers', $id);
    } elseif ($act === 'outcome') {
        ex('INSERT INTO purchase_outcomes (supplier_id, project_id, order_reference, qty, final_unit_price, real_landed_unit, quality_rating, on_time, notes, admin_id)
            VALUES (?,?,?,?,?,?,?,?,?,?)', [$id, (int)$_POST['project_id'] ?: null, trim($_POST['order_reference']) ?: null,
            $_POST['qty'] !== '' ? (int)$_POST['qty'] : null, $_POST['final_unit_price'] !== '' ? (float)$_POST['final_unit_price'] : null,
            $_POST['real_landed_unit'] !== '' ? (float)$_POST['real_landed_unit'] : null, $_POST['quality_rating'] !== '' ? max(1, min(5, (int)$_POST['quality_rating'])) : null,
            $_POST['on_time'] === '' ? null : (int)$_POST['on_time'], trim($_POST['notes']) ?: null, $admin['id']]);
        audit('purchase_outcome_recorded', 'suppliers', $id);
    }
    redirect('/supplier.php?id=' . $id);
}
$hist = q('SELECT ps.*, p.title, p.id pid FROM project_suppliers ps JOIN research_projects p ON p.id=ps.project_id WHERE ps.supplier_id=? ORDER BY ps.id DESC', [$id]);
$prices = q('SELECT q.*, p.title FROM quotes q JOIN project_suppliers ps ON ps.id=q.project_supplier_id JOIN research_projects p ON p.id=ps.project_id WHERE ps.supplier_id=? ORDER BY q.created_at DESC LIMIT 50', [$id]);
$discounts = q("SELECT nr.*, p.title FROM negotiation_rounds nr JOIN project_suppliers ps ON ps.id=nr.project_supplier_id JOIN research_projects p ON p.id=ps.project_id WHERE ps.supplier_id=? ORDER BY nr.id DESC LIMIT 30", [$id]);
$outs = q('SELECT * FROM purchase_outcomes WHERE supplier_id=? ORDER BY id DESC', [$id]);
layout_start('Proveedor: ' . $s['name']);
?>
<div class="card"><p><?= status_pill($s['status'] === 'discarded' ? 'discarded' : 'found') ?> · Tipo: <?= h($s['supplier_type']) ?> · País: <?= h($s['country']) ?> ·
Años en plataforma: <?= h($s['years_on_platform']) ?> · Valoración: <?= h($s['rating']) ?> ·
<?php if ($s['company_url']): ?><a href="<?= h($s['company_url']) ?>" target="_blank" rel="noreferrer noopener">tienda</a><?php endif ?></p>
<p><small>Verificaciones mostradas por la plataforma: <?= h(implode(', ', json_decode($s['verified_flags_json'] ?? '[]', true) ?: ['ninguna registrada'])) ?> ·
Dato capturado: <?= h($s['data_captured_at']) ?> (<?= h($s['data_source']) ?>). El agente no certifica la veracidad de estas verificaciones.</small></p>
<form method="post" class="actions"><?= csrf_field() ?><input type="hidden" name="id" value="<?= $id ?>">
<?php if ($s['status'] === 'discarded'): ?><span>Descartado: <?= h($s['discard_reason']) ?></span> <button name="action" value="restore">Reactivar</button>
<?php else: ?><input name="reason" placeholder="Motivo del descarte" maxlength="500"><button name="action" value="discard" class="danger">Descartar proveedor</button><?php endif ?></form></div>
<form method="post" class="card"><?= csrf_field() ?><input type="hidden" name="id" value="<?= $id ?>">
<label>Calidad observada / notas <textarea name="quality_notes" rows="3"><?= h($s['quality_notes']) ?></textarea></label>
<label>Correo de contacto (facilitado por el proveedor) <input type="email" name="contact_email" value="<?= h($s['contact_email']) ?>"></label>
<button name="action" value="notes">Guardar</button></form>
<h2>Investigaciones</h2><table><tr><th>Investigación</th><th>Etapa</th><th>Rondas</th><th>Decisión</th><th></th></tr>
<?php foreach ($hist as $hh): ?><tr><td><a href="/project.php?id=<?= $hh['pid'] ?>"><?= h($hh['title']) ?></a></td><td><?= status_pill($hh['stage']) ?></td><td><?= $hh['rounds_done'] ?></td><td><?= status_pill($hh['admin_decision']) ?></td><td><a href="/conversation.php?ps=<?= $hh['id'] ?>">conversación</a></td></tr><?php endforeach ?></table>
<h2>Precios negociados (histórico)</h2><table><tr><th>Fecha</th><th>Investigación</th><th>Ronda</th><th>Incoterm</th><th>Precio</th><th>Tramo</th><th>MOQ</th><th>Vigente</th></tr>
<?php foreach ($prices as $pr): ?><tr><td><?= h($pr['created_at']) ?></td><td><?= h($pr['title']) ?></td><td><?= $pr['round_no'] ?></td><td><?= h($pr['incoterm']) ?></td><td><?= money($pr['unit_price'], 4) ?> <?= h($pr['currency']) ?></td><td><?= h($pr['qty_from']) ?>–<?= h($pr['qty_to']) ?></td><td><?= h($pr['moq']) ?></td><td><?= $pr['is_current'] ? 'Sí' : 'No' ?></td></tr><?php endforeach ?></table>
<h2>Rondas de negociación</h2><table><tr><th>Fecha</th><th>Investigación</th><th>Decisión</th><th>Precio previo</th><th>Contraoferta</th></tr>
<?php foreach ($discounts as $d): ?><tr><td><?= h($d['created_at']) ?></td><td><?= h($d['title']) ?></td><td><?= h($d['decision']) ?></td><td><?= money($d['best_price_before'], 4) ?></td><td><?= money($d['counter_price'], 4) ?></td></tr><?php endforeach ?></table>
<h2>Resultados de compras anteriores</h2>
<table><tr><th>Fecha</th><th>Referencia</th><th>Cant.</th><th>Precio final</th><th>Costo real puesto</th><th>Calidad</th><th>A tiempo</th><th>Notas</th></tr>
<?php foreach ($outs as $o): ?><tr><td><?= h($o['created_at']) ?></td><td><?= h($o['order_reference']) ?></td><td><?= h($o['qty']) ?></td><td><?= money($o['final_unit_price'], 4) ?></td><td><?= money($o['real_landed_unit'], 4) ?></td><td><?= h($o['quality_rating']) ?>/5</td><td><?= $o['on_time'] === null ? '—' : ($o['on_time'] ? 'Sí' : 'No') ?></td><td><small><?= h($o['notes']) ?></small></td></tr><?php endforeach ?></table>
<details class="card"><summary>Registrar resultado de una compra que USTED realizó</summary>
<form method="post" class="grid3"><?= csrf_field() ?><input type="hidden" name="id" value="<?= $id ?>">
<label>Investigación <select name="project_id"><option value="0">—</option><?php foreach ($hist as $hh): ?><option value="<?= $hh['pid'] ?>"><?= h($hh['title']) ?></option><?php endforeach ?></select></label>
<label>Referencia de orden <input name="order_reference"></label><label>Cantidad <input name="qty" type="number" min="0"></label>
<label>Precio final USD/u <input name="final_unit_price" type="number" step="0.0001"></label><label>Costo real puesto en SCZ USD/u <input name="real_landed_unit" type="number" step="0.0001"></label>
<label>Calidad (1-5) <input name="quality_rating" type="number" min="1" max="5"></label>
<label>¿Llegó a tiempo? <select name="on_time"><option value="">—</option><option value="1">Sí</option><option value="0">No</option></select></label>
<label>Notas <input name="notes"></label><button name="action" value="outcome" class="primary">Registrar</button></form></details>
<?php layout_end();
