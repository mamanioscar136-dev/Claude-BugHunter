<?php
require __DIR__ . '/../src/bootstrap.php';
$admin = require_login();
$id = (int)($_GET['id'] ?? $_POST['id'] ?? 0);
$p = q1('SELECT * FROM research_projects WHERE id=?', [$id]) ?? exit('No encontrado');
$vols = json_decode($p['volumes_json'], true); $incs = json_decode($p['incoterms_json'], true);

if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    require_post();
    $act = $_POST['action'] ?? '';
    if ($act === 'launch' && in_array($p['status'], ['draft', 'cancelled', 'ready_for_review'], true)) {
        ex("UPDATE research_projects SET status='queued' WHERE id=?", [$id]); enqueue('search', $id);
        audit('project_launched', 'research_projects', $id); flash('Agente lanzado.');
    } elseif ($act === 'cancel') {
        ex("UPDATE research_projects SET status='cancelled' WHERE id=?", [$id]);
        ex("UPDATE tasks SET status='cancelled' WHERE project_id=? AND status IN ('pending','waiting_human')", [$id]);
        audit('project_cancelled', 'research_projects', $id); flash('Investigación cancelada; tareas pendientes anuladas.');
    } elseif ($act === 'recalc') {
        enqueue('calc_costs', $id); flash('Recálculo de costos en cola.');
    } elseif ($act === 'close') {
        ex("UPDATE research_projects SET status='closed' WHERE id=?", [$id]); audit('project_closed', 'research_projects', $id);
    } elseif (in_array($act, ['approved', 'rejected', 'renegotiate'], true)) {
        $psId = (int)$_POST['ps_id']; $quoteId = $_POST['quote_id'] !== '' ? (int)$_POST['quote_id'] : null;
        $ps = q1('SELECT * FROM project_suppliers WHERE id=? AND project_id=?', [$psId, $id]) ?? exit('ps inválido');
        $notes = trim((string)$_POST['notes']);
        ex('INSERT INTO approvals (project_id, project_supplier_id, quote_id, decision, notes, admin_id) VALUES (?,?,?,?,?,?)',
           [$id, $psId, $quoteId, $act, $notes ?: null, $admin['id']]);
        ex('UPDATE project_suppliers SET admin_decision=? WHERE id=?', [$act, $psId]);
        if ($act === 'renegotiate') {
            ex("UPDATE project_suppliers SET stage='negotiating', stop_reason=NULL WHERE id=?", [$psId]);
            enqueue('negotiate', $id, $psId, ['admin_renegotiate' => true, 'notes' => $notes]);
            ex("UPDATE research_projects SET status='negotiating' WHERE id=?", [$id]);
        }
        audit('admin_decision_' . $act, 'project_suppliers', $psId, ['quote_id' => $quoteId, 'notes' => $notes]);
        flash($act === 'approved'
            ? 'Aprobado. IMPORTANTE: el agente NO realizará la compra. Confirme la orden y el pago usted mismo en la plataforma.'
            : 'Decisión registrada.');
    }
    redirect('/project.php?id=' . $id);
}

$sup = q("SELECT ps.*, s.name, s.supplier_type, s.verified_flags_json, s.years_on_platform, s.status sstatus, s.id sid
          FROM project_suppliers ps JOIN suppliers s ON s.id=ps.supplier_id WHERE ps.project_id=? ORDER BY ps.score DESC", [$id]);
$selQty = (int)($_GET['qty'] ?? $vols[0]);
$cmp = q("SELECT q.*, s.name, ps.id ps_id, ps.admin_decision, e.unit_landed, e.total_landed, e.confirmed_share, e.id est_id,
                 (SELECT COUNT(*) FROM attachments a WHERE a.project_supplier_id=ps.id AND a.kind='photo') n_photos
          FROM quotes q JOIN project_suppliers ps ON ps.id=q.project_supplier_id JOIN suppliers s ON s.id=ps.supplier_id
          LEFT JOIN import_cost_estimates e ON e.quote_id=q.id AND e.qty=?
          WHERE ps.project_id=? AND q.is_current=1
            AND (q.moq IS NULL OR q.moq<=?) AND (q.qty_from IS NULL OR q.qty_from<=?) AND (q.qty_to IS NULL OR q.qty_to=0 OR q.qty_to>=?)
          ORDER BY e.unit_landed IS NULL, e.unit_landed, q.unit_price", [$selQty, $id, $selQty, $selQty, $selQty]);
$best = $cmp[0]['unit_landed'] ?? null;
$rfqText = "Product: {$p['product_query']}\nQuantity: " . implode(' / ', $vols) . " pcs\nIncoterms: " . implode(', ', $incs)
    . ($p['specs_text'] ? "\nSpecifications: {$p['specs_text']}" : '') . "\nDestination: {$p['destination']}"
    . "\nPlease include: unit price per quantity, MOQ, lead time, certifications, photos, packaging details, sample cost."
    . "\nThis is a request for quotation only, not a purchase commitment.";

layout_start('Investigación #' . $id . ': ' . $p['title']);
?>
<div class="card">
  <p><?= status_pill($p['status']) ?> · Producto: <b><?= h($p['product_query']) ?></b> · Volúmenes: <?= h(implode(', ', $vols)) ?> ·
     Incoterms: <?= h(implode(', ', $incs)) ?> · Objetivo: <?= money($p['target_unit_price'], 4) ?> · <b>Máximo: <?= money($p['max_unit_price'], 4) ?> USD/u</b>
     · NANDINA: <?= h($p['hs_code'] ?: '—') ?> · Rondas máx.: <?= (int)$p['max_rounds'] ?></p>
  <?php if ($p['specs_text']): ?><p><small>Especificaciones: <?= nl2br(h($p['specs_text'])) ?></small></p><?php endif ?>
  <form method="post" class="actions"><?= csrf_field() ?><input type="hidden" name="id" value="<?= $id ?>">
    <button name="action" value="launch" class="primary">Lanzar / relanzar búsqueda</button>
    <button name="action" value="recalc">Recalcular costos</button>
    <button name="action" value="close">Cerrar</button>
    <button name="action" value="cancel" class="danger">Cancelar</button>
    <a class="btn" href="/export.php?project=<?= $id ?>&format=csv">Descargar cotizaciones (CSV)</a>
    <a class="btn" href="/export.php?project=<?= $id ?>&format=html" target="_blank">Informe imprimible / PDF</a>
  </form>
</div>

<h2>Comparador de cotizaciones equivalentes</h2>
<p>Cantidad: <?php foreach ($vols as $v): ?><a class="pill <?= $v == $selQty ? 's-sent' : '' ?>" href="?id=<?= $id ?>&qty=<?= $v ?>"><?= $v ?> u</a> <?php endforeach ?>
<small>Solo se comparan cotizaciones válidas para esa cantidad (MOQ y tramo). Los costos "puesto en Santa Cruz" son estimaciones salvo que todos sus parámetros estén confirmados.</small></p>
<table>
<tr><th>Proveedor</th><th>Incoterm</th><th>Precio u.</th><th>MOQ</th><th>Entrega (días)</th><th>Muestra</th><th>Certif.</th><th>Fotos</th>
<th>Puesto SCZ USD/u</th><th>% confirmado</th><th>vs. mejor</th><th>Origen</th><th>Decisión</th></tr>
<?php foreach ($cmp as $c): $delta = ($best && $c['unit_landed']) ? (($c['unit_landed'] - $best) / $best * 100) : null; ?>
<tr>
 <td><a href="/conversation.php?ps=<?= $c['ps_id'] ?>"><?= h($c['name']) ?></a></td>
 <td><?= h($c['incoterm']) ?> <?= h($c['port']) ?></td>
 <td><?= money($c['unit_price'], 4) ?> <?= h($c['currency']) ?></td><td><?= h($c['moq']) ?></td><td><?= h($c['lead_time_days']) ?></td>
 <td><?= $c['sample_available'] === null ? '—' : ($c['sample_available'] ? 'Sí ' . money($c['sample_cost']) : 'No') ?></td>
 <td><small><?= h($c['certifications']) ?></small></td><td><?= (int)$c['n_photos'] ?></td>
 <td><b><?= money($c['unit_landed'], 4) ?></b><?php if ($c['est_id']): ?> <a href="/cost_detail.php?id=<?= $c['est_id'] ?>">detalle</a><?php endif ?></td>
 <td><?= $c['confirmed_share'] === null ? '—' : money($c['confirmed_share'] * 100, 0) . '%' ?></td>
 <td><?= $delta === null ? '—' : ($delta == 0 ? '<b>mejor</b>' : '+' . money($delta, 1) . '%') ?></td>
 <td><small><?= $c['source'] === 'entered_admin' ? 'Carga manual' : 'IA desde mensaje #' . h($c['source_message_id']) ?><?= $c['verified_by_admin'] ? ' ✔ verificada' : ' (sin verificar)' ?></small></td>
 <td>
  <?= status_pill($c['admin_decision']) ?>
  <form method="post" class="decide"><?= csrf_field() ?><input type="hidden" name="id" value="<?= $id ?>">
   <input type="hidden" name="ps_id" value="<?= $c['ps_id'] ?>"><input type="hidden" name="quote_id" value="<?= $c['id'] ?>">
   <input name="notes" placeholder="Notas / instrucciones" maxlength="500">
   <button name="action" value="approved" class="primary" title="Registra su aprobación. No compra.">Aprobar</button>
   <button name="action" value="renegotiate">Renegociar</button>
   <button name="action" value="rejected" class="danger">Rechazar</button>
  </form>
 </td>
</tr>
<?php endforeach ?>
<?php if (!$cmp): ?><tr><td colspan="13">Sin cotizaciones reales para esta cantidad todavía.</td></tr><?php endif ?>
</table>

<h2>Proveedores investigados (<?= count($sup) ?>)</h2>
<table><tr><th>Puntaje</th><th>Proveedor</th><th>Tipo</th><th>Verificaciones (según plataforma)</th><th>Años</th><th>Precio publicado</th><th>MOQ publ.</th><th>Etapa</th><th>Rondas</th><th>Motivo</th><th></th></tr>
<?php foreach ($sup as $s): ?>
<tr class="<?= $s['sstatus'] === 'discarded' ? 'muted' : '' ?>">
 <td title="<?= h($s['score_breakdown_json']) ?>"><?= money($s['score'], 1) ?></td>
 <td><a href="/supplier.php?id=<?= $s['sid'] ?>"><?= h($s['name']) ?></a><?php if ($s['product_url']): ?><br><small><a href="<?= h($s['product_url']) ?>" rel="noreferrer noopener" target="_blank"><?= h(mb_substr($s['product_title'] ?? 'producto', 0, 70)) ?></a></small><?php endif ?></td>
 <td><?= h($s['supplier_type']) ?></td><td><small><?= h(implode(', ', json_decode($s['verified_flags_json'] ?? '[]', true) ?: [])) ?></small></td>
 <td><?= h($s['years_on_platform']) ?></td><td><?= money($s['listed_price_min'], 2) ?>–<?= money($s['listed_price_max'], 2) ?></td>
 <td><?= h($s['listed_moq']) ?> <?= h($s['listed_moq_unit']) ?></td><td><?= status_pill($s['stage']) ?></td><td><?= (int)$s['rounds_done'] ?></td>
 <td><small><?= h($s['stop_reason']) ?></small></td><td><a href="/conversation.php?ps=<?= $s['id'] ?>">conversación</a></td>
</tr>
<?php endforeach ?>
</table>
<p><small>El precio publicado es referencial (anuncio), no una cotización.</small></p>

<h2>Texto RFQ para publicar manualmente</h2>
<p><small>La publicación de RFQ en Alibaba no está automatizada (formulario cambiante y con verificación). Copie este texto en
<a href="https://rfq.alibaba.com/" target="_blank" rel="noreferrer noopener">rfq.alibaba.com</a>; las respuestas llegarán al Message Center, que el agente sí procesa.</small></p>
<textarea readonly rows="8"><?= h($rfqText) ?></textarea>
<?php layout_end();
