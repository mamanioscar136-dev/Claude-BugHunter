<?php
require __DIR__ . '/../src/bootstrap.php';
require_login();
$id = (int)($_GET['project'] ?? 0);
$p = q1('SELECT * FROM research_projects WHERE id=?', [$id]) ?? exit('No encontrado');
$rows = q('SELECT q.*, s.name supplier, s.supplier_type, ps.admin_decision, ps.stage,
             (SELECT GROUP_CONCAT(CONCAT(e.qty, ":", e.unit_landed) SEPARATOR " | ") FROM import_cost_estimates e WHERE e.quote_id=q.id) landed
           FROM quotes q JOIN project_suppliers ps ON ps.id=q.project_supplier_id JOIN suppliers s ON s.id=ps.supplier_id
           WHERE ps.project_id=? ORDER BY q.is_current DESC, s.name, q.qty_from', [$id]);
audit('quotes_exported', 'research_projects', $id, ['format' => $_GET['format'] ?? 'csv']);
$cols = ['id' => 'ID', 'supplier' => 'Proveedor', 'supplier_type' => 'Tipo', 'round_no' => 'Ronda', 'incoterm' => 'Incoterm', 'port' => 'Puerto',
    'unit_price' => 'Precio unitario', 'currency' => 'Moneda', 'qty_from' => 'Desde', 'qty_to' => 'Hasta', 'moq' => 'MOQ', 'lead_time_days' => 'Entrega días',
    'sample_available' => 'Muestra', 'sample_cost' => 'Costo muestra', 'certifications' => 'Certificaciones', 'packaging_notes' => 'Embalaje',
    'payment_terms_text' => 'Pago (informativo)', 'valid_until' => 'Válida hasta', 'landed' => 'Puesto SCZ USD/u (cant:valor, estimado)',
    'source' => 'Origen', 'source_message_id' => 'Mensaje', 'verified_by_admin' => 'Verificada', 'is_current' => 'Vigente', 'admin_decision' => 'Decisión', 'created_at' => 'Fecha'];
if (($_GET['format'] ?? 'csv') === 'csv') {
    header('Content-Type: text/csv; charset=utf-8');
    header('Content-Disposition: attachment; filename="cotizaciones_proyecto_' . $id . '.csv"');
    $out = fopen('php://output', 'w'); fwrite($out, "\xEF\xBB\xBF");
    fputcsv($out, array_values($cols), ';');
    foreach ($rows as $r) {
        // Evitar inyección de fórmulas en Excel
        fputcsv($out, array_map(fn($k) => preg_match('/^[=+\-@]/', (string)$r[$k]) ? "'" . $r[$k] : $r[$k], array_keys($cols)), ';');
    }
    exit;
}
layout_start('Informe de cotizaciones — ' . $p['title']);
?>
<p>Generado <?= gmdate('Y-m-d H:i') ?> UTC · Producto: <?= h($p['product_query']) ?> · Volúmenes: <?= h(implode(', ', json_decode($p['volumes_json'], true))) ?> · Precio máximo: <?= money($p['max_unit_price'], 4) ?> USD/u</p>
<p><b>Documento informativo. No constituye orden de compra.</b> Las cotizaciones provienen de mensajes reales de proveedores (ver columna Origen). Los costos puestos en Santa Cruz son estimaciones salvo indicación.</p>
<table><tr><?php foreach ($cols as $c): ?><th><?= h($c) ?></th><?php endforeach ?></tr>
<?php foreach ($rows as $r): ?><tr><?php foreach (array_keys($cols) as $k): ?><td><?= h($r[$k]) ?></td><?php endforeach ?></tr><?php endforeach ?></table>
<p class="noprint"><small>Use "Imprimir → Guardar como PDF" del navegador para obtener el PDF.</small></p>
<?php layout_end();
