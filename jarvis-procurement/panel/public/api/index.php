<?php
/**
 * API REST de JARVIS Procurement para ARUTNEV-GM PRO / OpenJarvis Private Cloud.
 * Autenticación: header "Authorization: Bearer jp_xxx" (crear con bin/create_token.php).
 *
 * Por diseño la API NO permite aprobar, rechazar ni enviar mensajes: las decisiones
 * comerciales solo se toman por un humano autenticado en el panel.
 *
 * GET  /api/health
 * GET  /api/projects                     GET /api/projects/{id}
 * GET  /api/projects/{id}/suppliers      GET /api/projects/{id}/quotes?qty=1000
 * GET  /api/suppliers/{id}               GET /api/interventions?status=open
 * POST /api/projects            (read_write)  crea investigación (status draft o queued)
 * POST /api/projects/{id}/launch (read_write)
 */
require __DIR__ . '/../../src/bootstrap.php';
header('Content-Type: application/json; charset=utf-8');
header('X-Content-Type-Options: nosniff');

function out($data, int $code = 200): never { http_response_code($code); echo json_encode($data, JSON_UNESCAPED_UNICODE | JSON_PRESERVE_ZERO_FRACTION); exit; }

$auth = $_SERVER['HTTP_AUTHORIZATION'] ?? $_SERVER['REDIRECT_HTTP_AUTHORIZATION'] ?? '';
if (!preg_match('/^Bearer\s+(jp_[a-f0-9]{48})$/', $auth, $m)) out(['error' => 'unauthorized'], 401);
$tok = q1('SELECT * FROM api_tokens WHERE token_hash=? AND is_active=1', [hash('sha256', $m[1])]);
if (!$tok) out(['error' => 'unauthorized'], 401);
ex('UPDATE api_tokens SET last_used_at=UTC_TIMESTAMP() WHERE id=?', [$tok['id']]);

$path = trim(preg_replace('#^/api#', '', parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH)), '/');
$seg = $path === '' ? [] : explode('/', $path);
$method = $_SERVER['REQUEST_METHOD'];
$write = fn() => $tok['scope'] === 'read_write' ?: out(['error' => 'forbidden: token de solo lectura'], 403);
$dec = fn(array $r, array $json) => array_map(function ($row) use ($json) { foreach ($json as $k) if (isset($row[$k])) $row[$k] = json_decode($row[$k], true); return $row; }, $r);

switch (true) {
    case $seg === ['health']:
        $hb = q1("SELECT state_value FROM agent_state WHERE state_key='heartbeat'");
        out(['ok' => true, 'agent_heartbeat' => $hb['state_value'] ?? null,
             'open_interventions' => (int)q1("SELECT COUNT(*) n FROM human_interventions WHERE status='open'")['n']]);

    case $seg === ['projects'] && $method === 'GET':
        out($dec(q('SELECT * FROM research_projects ORDER BY id DESC LIMIT 200'), ['volumes_json', 'incoterms_json']));

    case $seg === ['projects'] && $method === 'POST':
        $write();
        $b = json_decode(file_get_contents('php://input'), true) ?: [];
        $vols = array_values(array_filter(array_map('intval', (array)($b['volumes'] ?? [])), fn($v) => $v > 0));
        $incs = array_values(array_intersect(['FOB', 'EXW', 'CIF', 'CFR', 'DDP', 'DAP', 'FCA'], (array)($b['incoterms'] ?? ['FOB'])));
        $max = (float)($b['max_unit_price'] ?? 0); $target = isset($b['target_unit_price']) ? (float)$b['target_unit_price'] : null;
        if (empty($b['title']) || empty($b['product_query']) || !$vols || !$incs || $max <= 0 || ($target !== null && $target > $max))
            out(['error' => 'title, product_query, volumes[], incoterms[], max_unit_price (>= target) son obligatorios'], 422);
        sort($vols);
        $launch = !empty($b['launch']);
        $id = ex('INSERT INTO research_projects (title, product_query, specs_text, volumes_json, target_unit_price, max_unit_price, incoterms_json, hs_code,
                   unit_weight_kg, unit_volume_cbm, max_suppliers, max_contacts, max_rounds, request_samples, customization_text, status) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)', [
            mb_substr($b['title'], 0, 200), mb_substr($b['product_query'], 0, 300), $b['specs_text'] ?? null, json_encode($vols), $target, $max,
            json_encode($incs), $b['hs_code'] ?? null, $b['unit_weight_kg'] ?? null, $b['unit_volume_cbm'] ?? null,
            max(1, min(30, (int)($b['max_suppliers'] ?? 30))), max(1, min(30, (int)($b['max_contacts'] ?? 10))), max(1, min(6, (int)($b['max_rounds'] ?? 3))),
            (int)($b['request_samples'] ?? 1), $b['customization_text'] ?? null, $launch ? 'queued' : 'draft']);
        if ($launch) enqueue('search', $id);
        audit('api_project_created', 'research_projects', $id, ['_token' => $tok['name'], 'launch' => $launch], 'api');
        out(['id' => $id, 'status' => $launch ? 'queued' : 'draft'], 201);

    case count($seg) === 2 && $seg[0] === 'projects' && ctype_digit($seg[1]):
        $p = q1('SELECT * FROM research_projects WHERE id=?', [(int)$seg[1]]) ?? out(['error' => 'not_found'], 404);
        out($dec([$p], ['volumes_json', 'incoterms_json'])[0]);

    case count($seg) === 3 && $seg[0] === 'projects' && $seg[2] === 'launch' && $method === 'POST':
        $write();
        $n = ex("UPDATE research_projects SET status='queued' WHERE id=? AND status IN ('draft','ready_for_review')", [(int)$seg[1]]);
        if (!$n) out(['error' => 'estado no permite lanzar'], 409);
        enqueue('search', (int)$seg[1]);
        audit('api_project_launched', 'research_projects', $seg[1], ['_token' => $tok['name']], 'api');
        out(['ok' => true]);

    case count($seg) === 3 && $seg[0] === 'projects' && $seg[2] === 'suppliers':
        out($dec(q('SELECT ps.id project_supplier_id, ps.stage, ps.score, ps.rounds_done, ps.stop_reason, ps.admin_decision, ps.listed_price_min, ps.listed_moq,
                      s.id supplier_id, s.name, s.supplier_type, s.country, s.verified_flags_json FROM project_suppliers ps JOIN suppliers s ON s.id=ps.supplier_id
                    WHERE ps.project_id=? ORDER BY ps.score DESC', [(int)$seg[1]]), ['verified_flags_json']));

    case count($seg) === 3 && $seg[0] === 'projects' && $seg[2] === 'quotes':
        $qty = isset($_GET['qty']) ? (int)$_GET['qty'] : null;
        $rows = q('SELECT q.id, s.name supplier, q.incoterm, q.port, q.unit_price, q.currency, q.qty_from, q.qty_to, q.moq, q.lead_time_days, q.sample_available,
                     q.sample_cost, q.certifications, q.valid_until, q.source, q.source_message_id, q.verified_by_admin, q.round_no, q.created_at,
                     e.qty landed_qty, e.unit_landed, e.total_landed, e.confirmed_share
                   FROM quotes q JOIN project_suppliers ps ON ps.id=q.project_supplier_id JOIN suppliers s ON s.id=ps.supplier_id
                   LEFT JOIN import_cost_estimates e ON e.quote_id=q.id' . ($qty ? ' AND e.qty=' . $qty : '') . '
                   WHERE ps.project_id=? AND q.is_current=1 ORDER BY e.unit_landed IS NULL, e.unit_landed, q.unit_price', [(int)$seg[1]]);
        out(['note' => 'unit_landed es una estimación; confirmed_share indica la proporción basada en datos confirmados', 'quotes' => $rows]);

    case count($seg) === 2 && $seg[0] === 'suppliers' && ctype_digit($seg[1]):
        $s = q1('SELECT id, name, supplier_type, country, verified_flags_json, years_on_platform, rating, status, discard_reason, quality_notes, first_seen_at, last_contact_at FROM suppliers WHERE id=?', [(int)$seg[1]]) ?? out(['error' => 'not_found'], 404);
        $s = $dec([$s], ['verified_flags_json'])[0];
        $s['price_history'] = q('SELECT q.incoterm, q.unit_price, q.currency, q.qty_from, q.moq, q.round_no, q.created_at FROM quotes q JOIN project_suppliers ps ON ps.id=q.project_supplier_id WHERE ps.supplier_id=? ORDER BY q.created_at DESC LIMIT 50', [(int)$seg[1]]);
        out($s);

    case $seg === ['interventions']:
        $stt = in_array($_GET['status'] ?? 'open', ['open', 'resolved', 'dismissed'], true) ? ($_GET['status'] ?? 'open') : 'open';
        out(q('SELECT id, project_id, reason, details, status, created_at FROM human_interventions WHERE status=? ORDER BY id DESC LIMIT 200', [$stt]));

    default:
        out(['error' => 'not_found'], 404);
}
