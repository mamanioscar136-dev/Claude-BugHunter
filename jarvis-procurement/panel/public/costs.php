<?php
require __DIR__ . '/../src/bootstrap.php';
$admin = require_login();
if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    require_post();
    $key = preg_replace('/[^a-z0-9_]/', '', (string)$_POST['param_key']);
    $scope = preg_match('/^(global|hs:[0-9.]{2,20}|project:[0-9]+)$/', (string)$_POST['scope']) ? $_POST['scope'] : 'global';
    $date = DateTime::createFromFormat('Y-m-d', (string)$_POST['source_date']);
    if ($key && trim((string)$_POST['source']) !== '' && $date) {
        $old = q1('SELECT * FROM cost_parameters WHERE param_key=? AND scope=?', [$key, $scope]);
        ex('INSERT INTO cost_parameters (param_key, scope, value, unit, kind, source, source_date, notes, updated_by) VALUES (?,?,?,?,?,?,?,?,?)
            ON DUPLICATE KEY UPDATE value=VALUES(value), unit=VALUES(unit), kind=VALUES(kind), source=VALUES(source), source_date=VALUES(source_date), notes=VALUES(notes), updated_by=VALUES(updated_by)',
           [$key, $scope, (float)$_POST['value'], trim($_POST['unit']), $_POST['kind'] === 'confirmed' ? 'confirmed' : 'estimated', trim($_POST['source']),
            $date->format('Y-m-d'), trim($_POST['notes']) ?: null, $admin['id']]);
        audit('cost_parameter_set', 'cost_parameters', "$key@$scope", ['old' => $old, 'new' => $_POST['value'], 'kind' => $_POST['kind']]);
        foreach (q("SELECT id FROM research_projects WHERE status NOT IN ('closed','cancelled','draft')") as $p) enqueue('calc_costs', (int)$p['id']);
        flash('Parámetro guardado; costos en recálculo.');
    } else flash('Clave, fuente y fecha son obligatorias.');
    redirect('/costs.php');
}
$rows = q('SELECT * FROM cost_parameters ORDER BY scope, param_key');
$edit = isset($_GET['k']) ? q1('SELECT * FROM cost_parameters WHERE id=?', [(int)$_GET['k']]) : null;
layout_start('Parámetros de costo de importación (Bolivia)');
?>
<div class="card"><p>Cada parámetro debe tener <b>fuente y fecha</b>. Márquelo como <b>confirmado</b> solo si proviene de una cotización o norma vigente
(forwarder, despachante, Aduana Nacional — arancel NANDINA). Los valores precargados son <b>estimaciones de partida</b> y deben reemplazarse.
Ámbitos: <code>global</code>, <code>hs:8539.52</code> (por partida arancelaria) o <code>project:12</code> (por investigación); el más específico prevalece.</p></div>
<table><tr><th>Clave</th><th>Ámbito</th><th>Valor</th><th>Unidad</th><th>Tipo</th><th>Fuente</th><th>Fecha dato</th><th>Notas</th><th></th></tr>
<?php foreach ($rows as $r): ?><tr><td><code><?= h($r['param_key']) ?></code></td><td><?= h($r['scope']) ?></td><td><?= h(rtrim(rtrim($r['value'], '0'), '.')) ?></td><td><?= h($r['unit']) ?></td>
<td><span class="pill <?= $r['kind'] === 'confirmed' ? 's-sent' : 's-pending_approval' ?>"><?= $r['kind'] === 'confirmed' ? 'Confirmado' : 'Estimado' ?></span></td>
<td><small><?= h($r['source']) ?></small></td><td><?= h($r['source_date']) ?></td><td><small><?= h($r['notes']) ?></small></td><td><a href="?k=<?= $r['id'] ?>#form">editar</a></td></tr><?php endforeach ?></table>
<form method="post" class="card grid3" id="form"><?= csrf_field() ?>
<label>Clave <input name="param_key" required value="<?= h($edit['param_key'] ?? '') ?>" placeholder="ga_rate_pct"></label>
<label>Ámbito <input name="scope" required value="<?= h($edit['scope'] ?? 'global') ?>"></label>
<label>Valor <input name="value" type="number" step="0.000001" required value="<?= h($edit['value'] ?? '') ?>"></label>
<label>Unidad <select name="unit"><?php foreach (['pct', 'usd', 'usd_per_cbm', 'usd_per_kg', 'bob_per_usd'] as $u): ?><option <?= ($edit['unit'] ?? '') === $u ? 'selected' : '' ?>><?= $u ?></option><?php endforeach ?></select></label>
<label>Tipo <select name="kind"><option value="estimated">Estimado</option><option value="confirmed" <?= ($edit['kind'] ?? '') === 'confirmed' ? 'selected' : '' ?>>Confirmado</option></select></label>
<label>Fecha del dato <input name="source_date" type="date" required value="<?= h($edit['source_date'] ?? gmdate('Y-m-d')) ?>"></label>
<label>Fuente <input name="source" required maxlength="300" value="<?= h($edit['source'] ?? '') ?>" placeholder="Cotización Forwarder X N°123"></label>
<label>Notas <input name="notes" maxlength="500" value="<?= h($edit['notes'] ?? '') ?>"></label>
<button class="primary">Guardar parámetro</button></form>
<?php layout_end();
