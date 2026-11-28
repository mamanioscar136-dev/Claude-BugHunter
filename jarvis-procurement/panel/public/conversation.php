<?php
require __DIR__ . '/../src/bootstrap.php';
$admin = require_login();
$psId = (int)($_GET['ps'] ?? $_POST['ps'] ?? 0);
$ps = q1('SELECT ps.*, s.name, s.id sid, s.contact_email, p.title ptitle, p.id pid, p.max_unit_price, p.volumes_json
          FROM project_suppliers ps JOIN suppliers s ON s.id=ps.supplier_id JOIN research_projects p ON p.id=ps.project_id WHERE ps.id=?', [$psId]) ?? exit('No encontrado');
$storage = rtrim(env('STORAGE_DIR', '/data/storage'), '/');

if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    require_post();
    $act = $_POST['action'] ?? '';
    $mid = (int)($_POST['message_id'] ?? 0);
    $own = fn($mid) => q1("SELECT m.* FROM messages m JOIN conversations c ON c.id=m.conversation_id WHERE m.id=? AND c.project_supplier_id=?", [$mid, $psId]);
    if ($act === 'approve_send' && ($m = $own($mid)) && $m['direction'] === 'out' && in_array($m['status'], ['pending_approval', 'draft', 'blocked'], true)) {
        if (isset($_POST['body']) && trim($_POST['body']) !== '' && $_POST['body'] !== $m['body_original']) {
            ex('UPDATE messages SET body_original=? WHERE id=?', [str_replace("\r\n", "\n", (string)$_POST['body']), $mid]);
            audit('message_edited_by_admin', 'messages', $mid);
        }
        ex("UPDATE messages SET status='approved' WHERE id=?", [$mid]);
        enqueue('send_message', (int)$ps['pid'], $psId, ['message_id' => $mid]);
        audit('message_approved_for_send', 'messages', $mid);
        flash('Mensaje aprobado. El agente lo revalidará con las barreras de seguridad antes de enviarlo.');
    } elseif ($act === 'reject' && ($m = $own($mid)) && $m['direction'] === 'out' && in_array($m['status'], ['pending_approval', 'draft', 'blocked'], true)) {
        ex("UPDATE messages SET status='rejected' WHERE id=?", [$mid]); audit('message_rejected', 'messages', $mid);
    } elseif ($act === 'manual_inbound') {
        // Registrar un mensaje REAL recibido por otro canal (copiar/pegar). Queda marcado como 'manual'.
        ex("INSERT IGNORE INTO conversations (project_supplier_id, channel) VALUES (?, 'manual')", [$psId]);
        $conv = q1("SELECT id FROM conversations WHERE project_supplier_id=? AND channel='manual'", [$psId]);
        $new = ex("INSERT INTO messages (conversation_id, direction, status, body_original, lang_original, received_at, external_message_id)
                   VALUES (?, 'in', 'received', ?, NULL, UTC_TIMESTAMP(), ?)", [$conv['id'], trim((string)$_POST['body']), 'manual-' . bin2hex(random_bytes(6))]);
        enqueue('extract_quotes', (int)$ps['pid'], $psId, ['message_id' => $new]);
        audit('manual_inbound_message', 'messages', $new);
    } elseif ($act === 'add_quote') {
        $price = (float)$_POST['unit_price'];
        if ($price > 0) {
            $qid = ex("INSERT INTO quotes (project_supplier_id, source, verified_by_admin, round_no, incoterm, port, unit_price, currency, qty_from, qty_to, moq,
                        lead_time_days, sample_available, sample_cost, certifications, packaging_notes, payment_terms_text, valid_until)
                       VALUES (?,'entered_admin',1,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)", [
                $psId, (int)$ps['rounds_done'], $_POST['incoterm'], trim($_POST['port']) ?: null, $price, strtoupper(substr($_POST['currency'] ?: 'USD', 0, 3)),
                $_POST['qty_from'] !== '' ? (int)$_POST['qty_from'] : null, $_POST['qty_to'] !== '' ? (int)$_POST['qty_to'] : null,
                $_POST['moq'] !== '' ? (int)$_POST['moq'] : null, $_POST['lead_time_days'] !== '' ? (int)$_POST['lead_time_days'] : null,
                $_POST['sample_available'] === '' ? null : (int)$_POST['sample_available'], $_POST['sample_cost'] !== '' ? (float)$_POST['sample_cost'] : null,
                trim($_POST['certifications']) ?: null, trim($_POST['packaging_notes']) ?: null, trim($_POST['payment_terms_text']) ?: null,
                $_POST['valid_until'] ?: null]);
            audit('quote_entered_by_admin', 'quotes', $qid);
            enqueue('calc_costs', (int)$ps['pid']);
        }
    } elseif ($act === 'verify_quote') {
        ex('UPDATE quotes SET verified_by_admin=1 WHERE id=? AND project_supplier_id=?', [(int)$_POST['quote_id'], $psId]);
        audit('quote_verified', 'quotes', (int)$_POST['quote_id']); enqueue('calc_costs', (int)$ps['pid']);
    } elseif ($act === 'invalidate_quote') {
        ex('UPDATE quotes SET is_current=0 WHERE id=? AND project_supplier_id=?', [(int)$_POST['quote_id'], $psId]);
        audit('quote_invalidated', 'quotes', (int)$_POST['quote_id']); enqueue('calc_costs', (int)$ps['pid']);
    } elseif ($act === 'upload' && !empty($_FILES['file']['tmp_name']) && is_uploaded_file($_FILES['file']['tmp_name'])) {
        $f = $_FILES['file'];
        $finfo = (new finfo(FILEINFO_MIME_TYPE))->file($f['tmp_name']);
        $allowed = ['image/jpeg' => 'jpg', 'image/png' => 'png', 'image/webp' => 'webp', 'application/pdf' => 'pdf'];
        if (isset($allowed[$finfo]) && $f['size'] <= 25 * 1024 * 1024) {
            $sha = hash_file('sha256', $f['tmp_name']);
            $rel = "attachments/$psId/manual_" . substr($sha, 0, 16) . '.' . $allowed[$finfo];
            @mkdir("$storage/attachments/$psId", 0750, true);
            if (move_uploaded_file($f['tmp_name'], "$storage/$rel")) {
                $kind = in_array($_POST['kind'] ?? '', ['photo', 'datasheet', 'certificate', 'quote', 'catalog', 'other'], true) ? $_POST['kind'] : 'other';
                $aid = ex('INSERT INTO attachments (project_supplier_id, kind, file_path, original_name, mime_type, sha256) VALUES (?,?,?,?,?,?)',
                          [$psId, $kind, $rel, mb_substr(basename($f['name']), 0, 255), $finfo, $sha]);
                audit('attachment_uploaded', 'attachments', $aid);
            }
        } else flash('Tipo o tamaño de archivo no permitido (JPG/PNG/WEBP/PDF ≤ 25 MB).');
    }
    redirect('/conversation.php?ps=' . $psId);
}

$msgs = q("SELECT m.*, c.channel FROM messages m JOIN conversations c ON c.id=m.conversation_id WHERE c.project_supplier_id=? ORDER BY COALESCE(m.sent_at, m.received_at, m.created_at), m.id", [$psId]);
$quotes = q('SELECT * FROM quotes WHERE project_supplier_id=? ORDER BY is_current DESC, created_at DESC', [$psId]);
$atts = q('SELECT * FROM attachments WHERE project_supplier_id=? ORDER BY id DESC', [$psId]);
$rounds = q('SELECT * FROM negotiation_rounds WHERE project_supplier_id=? ORDER BY id', [$psId]);
layout_start('Conversación con ' . $ps['name']);
?>
<p><a href="/project.php?id=<?= $ps['pid'] ?>">← <?= h($ps['ptitle']) ?></a> · Etapa: <?= status_pill($ps['stage']) ?> · Rondas: <?= (int)$ps['rounds_done'] ?>
 · Límite de precio: <b><?= money($ps['max_unit_price'], 4) ?> USD/u</b> · <a href="/supplier.php?id=<?= $ps['sid'] ?>">memoria del proveedor</a></p>

<h2>Mensajes originales</h2>
<?php foreach ($msgs as $m): ?>
<div class="msg <?= $m['direction'] ?> st-<?= h($m['status']) ?>">
  <div class="meta"><?= $m['direction'] === 'out' ? 'Nosotros →' : '← Proveedor' ?> · <?= h($m['channel']) ?> · <?= status_pill($m['status']) ?>
   · <?= h($m['sent_at'] ?? $m['received_at'] ?? $m['created_at']) ?> UTC · #<?= $m['id'] ?> <?= $m['purpose'] ? '· ' . h($m['purpose']) : '' ?></div>
  <?php if ($m['direction'] === 'out' && in_array($m['status'], ['pending_approval', 'draft', 'blocked'], true)): ?>
   <form method="post"><?= csrf_field() ?><input type="hidden" name="ps" value="<?= $psId ?>"><input type="hidden" name="message_id" value="<?= $m['id'] ?>">
    <textarea name="body" rows="12"><?= h($m['body_original']) ?></textarea>
    <button name="action" value="approve_send" class="primary">Aprobar y enviar</button>
    <button name="action" value="reject" class="danger">Rechazar</button>
   </form>
  <?php else: ?>
   <pre class="orig"><?= h($m['body_original']) ?></pre>
  <?php endif ?>
  <?php if ($m['body_es'] && $m['lang_original'] !== 'es'): ?><details><summary>Traducción al español (IA)</summary><pre><?= h($m['body_es']) ?></pre></details><?php endif ?>
  <?php if ($m['body_en'] && $m['lang_original'] === 'zh'): ?><details><summary>Traducción al inglés (IA)</summary><pre><?= h($m['body_en']) ?></pre></details><?php endif ?>
  <?php $risks = json_decode($m['risk_flags_json'] ?? '[]', true); if ($risks): ?><p class="error">Riesgos detectados: <?= h(implode(', ', array_column($risks, 'risk'))) ?></p><?php endif ?>
  <?php $gr = json_decode($m['guardrail_report_json'] ?? 'null', true); if ($gr && !$gr['allowed']): ?><p class="error">Bloqueado por: <?= h(json_encode($gr['violations'], JSON_UNESCAPED_UNICODE)) ?></p><?php endif ?>
</div>
<?php endforeach ?>
<?php if (!$msgs): ?><p>Sin mensajes todavía.</p><?php endif ?>

<details class="card"><summary>Registrar un mensaje real recibido por otro canal (correo, WhatsApp, llamada)</summary>
<form method="post"><?= csrf_field() ?><input type="hidden" name="ps" value="<?= $psId ?>">
<textarea name="body" rows="6" required placeholder="Pegue aquí el texto exacto recibido del proveedor"></textarea>
<button name="action" value="manual_inbound">Registrar mensaje</button></form></details>

<h2>Cotizaciones registradas</h2>
<table><tr><th>#</th><th>Ronda</th><th>Incoterm</th><th>Precio u.</th><th>Tramo</th><th>MOQ</th><th>Entrega</th><th>Muestra</th><th>Certif.</th><th>Pago (informativo)</th><th>Validez</th><th>Origen</th><th></th></tr>
<?php foreach ($quotes as $qq): ?>
<tr class="<?= $qq['is_current'] ? '' : 'muted' ?>"><td><?= $qq['id'] ?></td><td><?= $qq['round_no'] ?></td><td><?= h($qq['incoterm']) ?> <?= h($qq['port']) ?></td>
<td><?= money($qq['unit_price'], 4) ?> <?= h($qq['currency']) ?></td><td><?= h($qq['qty_from']) ?>–<?= h($qq['qty_to']) ?></td><td><?= h($qq['moq']) ?></td>
<td><?= h($qq['lead_time_days']) ?></td><td><?= $qq['sample_available'] === null ? '—' : ($qq['sample_available'] ? 'Sí ' . money($qq['sample_cost']) : 'No') ?></td>
<td><small><?= h($qq['certifications']) ?></small></td><td><small><?= h($qq['payment_terms_text']) ?></small></td><td><?= h($qq['valid_until']) ?></td>
<td><small><?= $qq['source'] === 'entered_admin' ? 'Manual' : 'IA (msj #' . h($qq['source_message_id']) . ', conf. ' . h($qq['extraction_confidence']) . ')' ?><?= $qq['verified_by_admin'] ? ' ✔' : '' ?></small></td>
<td><?php if ($qq['is_current']): ?><form method="post" class="inline"><?= csrf_field() ?><input type="hidden" name="ps" value="<?= $psId ?>"><input type="hidden" name="quote_id" value="<?= $qq['id'] ?>">
<?php if (!$qq['verified_by_admin']): ?><button name="action" value="verify_quote">Verificar</button><?php endif ?><button name="action" value="invalidate_quote" class="danger">Invalidar</button></form><?php endif ?></td></tr>
<?php endforeach ?></table>

<details class="card"><summary>Cargar cotización manualmente (de un documento real del proveedor)</summary>
<form method="post" class="grid3"><?= csrf_field() ?><input type="hidden" name="ps" value="<?= $psId ?>">
<label>Incoterm <select name="incoterm"><?php foreach (['FOB', 'EXW', 'CIF', 'CFR', 'DDP', 'DAP', 'FCA', 'UNKNOWN'] as $i): ?><option><?= $i ?></option><?php endforeach ?></select></label>
<label>Puerto <input name="port"></label><label>Precio unitario <input name="unit_price" type="number" step="0.0001" min="0.0001" required></label>
<label>Moneda <input name="currency" value="USD" maxlength="3"></label><label>Desde cant. <input name="qty_from" type="number" min="0"></label>
<label>Hasta cant. <input name="qty_to" type="number" min="0"></label><label>MOQ <input name="moq" type="number" min="0"></label>
<label>Entrega (días) <input name="lead_time_days" type="number" min="0"></label>
<label>Muestra <select name="sample_available"><option value="">—</option><option value="1">Sí</option><option value="0">No</option></select></label>
<label>Costo muestra <input name="sample_cost" type="number" step="0.01" min="0"></label><label>Certificaciones <input name="certifications"></label>
<label>Embalaje <input name="packaging_notes"></label><label>Términos de pago (informativo) <input name="payment_terms_text"></label>
<label>Válida hasta <input name="valid_until" type="date"></label>
<button name="action" value="add_quote" class="primary">Guardar cotización</button></form></details>

<h2>Fotografías y documentos</h2>
<div class="gallery">
<?php foreach ($atts as $a): ?>
 <div class="att"><?php if (str_starts_with((string)$a['mime_type'], 'image/')): ?><a href="/file.php?id=<?= $a['id'] ?>" target="_blank"><img src="/file.php?id=<?= $a['id'] ?>" alt="<?= h($a['original_name']) ?>"></a>
 <?php else: ?><a href="/file.php?id=<?= $a['id'] ?>&dl=1">📄 <?= h($a['original_name']) ?></a><?php endif ?><br><small><?= h($a['kind']) ?> · msj #<?= h($a['message_id']) ?></small></div>
<?php endforeach ?><?php if (!$atts): ?><p>Sin adjuntos.</p><?php endif ?>
</div>
<form method="post" enctype="multipart/form-data" class="card"><?= csrf_field() ?><input type="hidden" name="ps" value="<?= $psId ?>">
<label>Subir archivo recibido <input type="file" name="file" accept=".jpg,.jpeg,.png,.webp,.pdf" required></label>
<label>Tipo <select name="kind"><option value="photo">Fotografía</option><option value="datasheet">Ficha técnica</option><option value="certificate">Certificado</option><option value="quote">Cotización</option><option value="catalog">Catálogo</option><option value="other">Otro</option></select></label>
<button name="action" value="upload">Subir</button></form>

<h2>Historial de negociación</h2>
<table><tr><th>Ronda</th><th>Decisión del motor</th><th>Mejor precio previo</th><th>Contraoferta</th><th>Detalle</th><th>Fecha</th></tr>
<?php foreach ($rounds as $r): ?><tr><td><?= $r['round_no'] ?></td><td><?= h($r['decision']) ?></td><td><?= money($r['best_price_before'], 4) ?></td><td><?= money($r['counter_price'], 4) ?></td><td><small><?= h($r['rationale']) ?></small></td><td><?= h($r['created_at']) ?></td></tr><?php endforeach ?>
</table>
<?php layout_end();
