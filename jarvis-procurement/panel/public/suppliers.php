<?php
require __DIR__ . '/../src/bootstrap.php';
$admin = require_login();
if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    require_post();
    // Alta manual (p. ej. proveedor que respondió a un RFQ publicado a mano, o contacto de feria)
    $name = trim((string)$_POST['name']);
    if ($name !== '') {
        $ext = trim((string)$_POST['external_id']) ?: 'manual-' . substr(hash('sha256', $name), 0, 12);
        ex("INSERT INTO suppliers (platform, external_id, name, company_url, country, supplier_type, contact_email, data_source, data_captured_at)
            VALUES ('alibaba',?,?,?,?,?,?,'manual',UTC_TIMESTAMP()) ON DUPLICATE KEY UPDATE name=VALUES(name)",
           [$ext, $name, trim($_POST['company_url']) ?: null, trim($_POST['country']) ?: null,
            in_array($_POST['supplier_type'], ['manufacturer', 'trading_company'], true) ? $_POST['supplier_type'] : 'unknown',
            filter_var($_POST['contact_email'], FILTER_VALIDATE_EMAIL) ?: null]);
        $s = q1("SELECT id FROM suppliers WHERE platform='alibaba' AND external_id=?", [$ext]);
        audit('supplier_added_manually', 'suppliers', $s['id']);
        if ((int)$_POST['project_id']) {
            ex("INSERT IGNORE INTO project_suppliers (project_id, supplier_id, product_url, stage) VALUES (?,?,?,'replied')",
               [(int)$_POST['project_id'], $s['id'], trim($_POST['product_url']) ?: null]);
        }
        flash('Proveedor registrado.');
    }
    redirect('/suppliers.php');
}
$f = $_GET['f'] ?? 'active';
$rows = q("SELECT s.*, (SELECT COUNT(*) FROM project_suppliers ps WHERE ps.supplier_id=s.id) n_proj,
            (SELECT MIN(q.unit_price) FROM quotes q JOIN project_suppliers ps ON ps.id=q.project_supplier_id WHERE ps.supplier_id=s.id) best_price,
            (SELECT AVG(quality_rating) FROM purchase_outcomes po WHERE po.supplier_id=s.id) quality
           FROM suppliers s WHERE s.status=? ORDER BY s.last_contact_at DESC, s.id DESC LIMIT 500", [$f === 'discarded' ? 'discarded' : 'active']);
$projects = q("SELECT id, title FROM research_projects WHERE status NOT IN ('closed','cancelled') ORDER BY id DESC");
layout_start('Memoria comercial: proveedores');
?>
<p><a class="pill <?= $f !== 'discarded' ? 's-sent' : '' ?>" href="?f=active">Activos</a> <a class="pill <?= $f === 'discarded' ? 's-sent' : '' ?>" href="?f=discarded">Descartados</a></p>
<table><tr><th>Proveedor</th><th>Tipo</th><th>País</th><th>Verificaciones</th><th>Investigaciones</th><th>Mejor precio histórico</th><th>Calidad (compras)</th><th>Último contacto</th><th>Motivo descarte</th></tr>
<?php foreach ($rows as $s): ?><tr><td><a href="/supplier.php?id=<?= $s['id'] ?>"><?= h($s['name']) ?></a></td><td><?= h($s['supplier_type']) ?></td><td><?= h($s['country']) ?></td>
<td><small><?= h(implode(', ', json_decode($s['verified_flags_json'] ?? '[]', true) ?: [])) ?></small></td><td><?= $s['n_proj'] ?></td><td><?= money($s['best_price'], 4) ?></td>
<td><?= $s['quality'] ? money($s['quality'], 1) . '/5' : '—' ?></td><td><?= h($s['last_contact_at']) ?></td><td><small><?= h($s['discard_reason']) ?></small></td></tr><?php endforeach ?>
</table>
<details class="card"><summary>Registrar proveedor manualmente</summary>
<form method="post" class="grid3"><?= csrf_field() ?>
<label>Nombre <input name="name" required></label><label>ID tienda Alibaba (subdominio) <input name="external_id"></label>
<label>URL empresa <input name="company_url" type="url"></label><label>URL producto <input name="product_url" type="url"></label>
<label>País <input name="country" value="China"></label><label>Correo (si lo facilitó) <input name="contact_email" type="email"></label>
<label>Tipo <select name="supplier_type"><option value="unknown">Desconocido</option><option value="manufacturer">Fabricante</option><option value="trading_company">Distribuidor / trading</option></select></label>
<label>Asociar a investigación <select name="project_id"><option value="0">—</option><?php foreach ($projects as $p): ?><option value="<?= $p['id'] ?>">#<?= $p['id'] ?> <?= h($p['title']) ?></option><?php endforeach ?></select></label>
<button class="primary">Guardar</button></form></details>
<?php layout_end();
