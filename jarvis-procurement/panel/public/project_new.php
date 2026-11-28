<?php
require __DIR__ . '/../src/bootstrap.php';
$admin = require_login();
$err = null;
if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    require_post();
    $vols = array_values(array_filter(array_map('intval', preg_split('/[,; ]+/', (string)$_POST['volumes'])), fn($v) => $v > 0));
    $incs = array_values(array_intersect(['FOB', 'EXW', 'CIF', 'CFR', 'DDP', 'DAP', 'FCA'], (array)($_POST['incoterms'] ?? [])));
    $max = (float)$_POST['max_unit_price']; $target = $_POST['target_unit_price'] !== '' ? (float)$_POST['target_unit_price'] : null;
    if (!$vols) $err = 'Indique al menos un volumen.';
    elseif (!$incs) $err = 'Seleccione al menos un Incoterm.';
    elseif ($max <= 0) $err = 'El precio máximo es obligatorio.';
    elseif ($target !== null && $target > $max) $err = 'El precio objetivo no puede superar el máximo.';
    if (!$err) {
        sort($vols);
        $id = ex('INSERT INTO research_projects (title, product_query, specs_text, volumes_json, target_unit_price, max_unit_price, incoterms_json,
                   hs_code, unit_weight_kg, unit_volume_cbm, max_suppliers, max_contacts, max_rounds, request_samples, customization_text, status, created_by)
                  VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)', [
            trim($_POST['title']), trim($_POST['product_query']), trim($_POST['specs_text']) ?: null, json_encode($vols), $target, $max,
            json_encode($incs), trim($_POST['hs_code']) ?: null, $_POST['unit_weight_kg'] !== '' ? (float)$_POST['unit_weight_kg'] : null,
            $_POST['unit_volume_cbm'] !== '' ? (float)$_POST['unit_volume_cbm'] : null,
            max(1, min(30, (int)$_POST['max_suppliers'])), max(1, min(30, (int)$_POST['max_contacts'])), max(1, min(6, (int)$_POST['max_rounds'])),
            isset($_POST['request_samples']) ? 1 : 0, trim($_POST['customization_text']) ?: null,
            isset($_POST['launch']) ? 'queued' : 'draft', $admin['id']]);
        audit('project_created', 'research_projects', $id, ['launch' => isset($_POST['launch'])]);
        if (isset($_POST['launch'])) enqueue('search', $id);
        redirect('/project.php?id=' . $id);
    }
}
layout_start('Nueva investigación de compra');
?>
<?php if ($err): ?><p class="error"><?= h($err) ?></p><?php endif ?>
<form method="post" class="card">
<?= csrf_field() ?>
<div class="grid2">
 <label>Título interno <input name="title" required maxlength="200" value="<?= h($_POST['title'] ?? '') ?>"></label>
 <label>Búsqueda en Alibaba (inglés) <input name="product_query" required maxlength="300" placeholder="ej. 12V LED strip IP65 5m" value="<?= h($_POST['product_query'] ?? '') ?>"></label>
</div>
<label>Especificaciones técnicas requeridas <textarea name="specs_text" rows="3"><?= h($_POST['specs_text'] ?? '') ?></textarea></label>
<div class="grid3">
 <label>Volúmenes a cotizar (unidades) <input name="volumes" required placeholder="500, 1000, 3000" value="<?= h($_POST['volumes'] ?? '') ?>"></label>
 <label>Precio objetivo USD/u <input name="target_unit_price" type="number" step="0.0001" min="0" value="<?= h($_POST['target_unit_price'] ?? '') ?>"></label>
 <label>Precio MÁXIMO USD/u (límite) <input name="max_unit_price" type="number" step="0.0001" min="0.0001" required value="<?= h($_POST['max_unit_price'] ?? '') ?>"></label>
</div>
<fieldset><legend>Incoterms</legend>
<?php foreach (['FOB', 'EXW', 'CIF'] as $i): ?><label class="inline"><input type="checkbox" name="incoterms[]" value="<?= $i ?>" checked> <?= $i ?></label><?php endforeach ?>
</fieldset>
<div class="grid3">
 <label>Código arancelario (NANDINA/SA) <input name="hs_code" maxlength="20" placeholder="8539.52"></label>
 <label>Peso unitario kg <input name="unit_weight_kg" type="number" step="0.0001" min="0"></label>
 <label>Volumen unitario m³ (CBM) <input name="unit_volume_cbm" type="number" step="0.000001" min="0"></label>
</div>
<div class="grid3">
 <label>Proveedores a investigar (máx. 30) <input name="max_suppliers" type="number" min="1" max="30" value="30"></label>
 <label>Proveedores a contactar <input name="max_contacts" type="number" min="1" max="30" value="10"></label>
 <label>Rondas máximas de negociación <input name="max_rounds" type="number" min="1" max="6" value="3"></label>
</div>
<label class="inline"><input type="checkbox" name="request_samples" checked> Solicitar información de muestras</label>
<label>Personalización / embalaje <textarea name="customization_text" rows="2" placeholder="Logo impreso, caja con marca, manual en español…"></textarea></label>
<p><button name="save">Guardar borrador</button> <button name="launch" class="primary">Guardar y lanzar agente</button></p>
</form>
<?php layout_end();
