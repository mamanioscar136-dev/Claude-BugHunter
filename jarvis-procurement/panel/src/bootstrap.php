<?php
declare(strict_types=1);
/**
 * JARVIS PROCUREMENT AI — Panel de administración (PHP 8.x, PDO MySQL).
 * Integración ARUTNEV-GM PRO: puede incluirse como módulo (misma base) o consumirse vía API REST.
 */

ini_set('display_errors', '0');
error_reporting(E_ALL);
date_default_timezone_set('UTC');

const STATUS_ES = [
    'draft' => 'Borrador', 'queued' => 'En cola', 'searching' => 'Buscando', 'contacting' => 'Contactando',
    'negotiating' => 'Negociando', 'waiting_human' => 'Espera intervención', 'ready_for_review' => 'Listo para revisión',
    'closed' => 'Cerrado', 'cancelled' => 'Cancelado',
    'found' => 'Encontrado', 'queued_contact' => 'Por contactar', 'contacted' => 'Contactado', 'replied' => 'Respondió',
    'offer_final' => 'Oferta final', 'stopped' => 'Detenido', 'discarded' => 'Descartado',
    'pending_approval' => 'Pendiente aprobación', 'approved' => 'Aprobado (en cola de envío)', 'sent' => 'Enviado',
    'received' => 'Recibido', 'blocked' => 'BLOQUEADO', 'rejected' => 'Rechazado',
    'none' => '—', 'renegotiate' => 'Renegociar',
];

function env(string $k, ?string $d = null): ?string { $v = getenv($k); return $v === false ? $d : $v; }

function db(): PDO {
    static $pdo = null;
    if ($pdo === null) {
        $dsn = sprintf('mysql:host=%s;port=%s;dbname=%s;charset=utf8mb4',
            env('DB_HOST', 'mysql'), env('DB_PORT', '3306'), env('DB_NAME', 'jarvis_procurement'));
        $pdo = new PDO($dsn, env('DB_USER', 'jarvis'), env('DB_PASSWORD', ''), [
            PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
            PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
            PDO::ATTR_EMULATE_PREPARES => false,
        ]);
        $pdo->exec("SET time_zone = '+00:00'");
    }
    return $pdo;
}

function q(string $sql, array $p = []): array { $s = db()->prepare($sql); $s->execute($p); return $s->fetchAll(); }
function q1(string $sql, array $p = []): ?array { $r = q($sql, $p); return $r[0] ?? null; }
function ex(string $sql, array $p = []): int { $s = db()->prepare($sql); $s->execute($p); return (int)db()->lastInsertId() ?: $s->rowCount(); }

function h($v): string { return htmlspecialchars((string)($v ?? ''), ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8'); }
function st(?string $s): string { return h(STATUS_ES[$s ?? ''] ?? $s); }
function money($v, int $dec = 2): string { return $v === null || $v === '' ? '—' : number_format((float)$v, $dec, ',', '.'); }

function audit(string $action, ?string $entity = null, $entityId = null, array $details = [], string $actor = 'admin'): void {
    ex('INSERT INTO audit_log (actor, actor_id, action, entity, entity_id, details_json, ip) VALUES (?,?,?,?,?,?,?)', [
        $actor, $actor === 'admin' ? (string)(current_admin()['id'] ?? '') : ($details['_token'] ?? null),
        $action, $entity, $entityId === null ? null : (string)$entityId,
        json_encode($details, JSON_UNESCAPED_UNICODE), $_SERVER['REMOTE_ADDR'] ?? null,
    ]);
}

function enqueue(string $type, ?int $projectId, ?int $psId = null, array $payload = [], int $delay = 0): void {
    ex('INSERT INTO tasks (type, project_id, project_supplier_id, payload_json, run_after) VALUES (?,?,?,?, UTC_TIMESTAMP() + INTERVAL ? SECOND)',
        [$type, $projectId, $psId, json_encode($payload ?: new stdClass()), $delay]);
}

// ------------------------------------------------------------------ sesión / auth
function start_session(): void {
    if (session_status() === PHP_SESSION_ACTIVE) return;
    session_set_cookie_params(['lifetime' => 0, 'path' => '/', 'httponly' => true, 'samesite' => 'Strict',
        'secure' => (env('PANEL_HTTPS', '0') === '1')]);
    session_name('JPSESS');
    session_start();
    if (isset($_SESSION['last']) && time() - $_SESSION['last'] > 3600) { session_unset(); session_destroy(); session_start(); }
    $_SESSION['last'] = time();
}

function current_admin(): ?array {
    start_session();
    return $_SESSION['admin'] ?? null;
}

function require_login(): array {
    $a = current_admin();
    if (!$a) { header('Location: /login.php'); exit; }
    header('X-Frame-Options: DENY');
    header("Content-Security-Policy: default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'");
    header('Referrer-Policy: no-referrer');
    return $a;
}

function csrf_token(): string {
    start_session();
    if (empty($_SESSION['csrf'])) $_SESSION['csrf'] = bin2hex(random_bytes(32));
    return $_SESSION['csrf'];
}
function csrf_field(): string { return '<input type="hidden" name="_csrf" value="' . h(csrf_token()) . '">'; }
function require_post(): void {
    if ($_SERVER['REQUEST_METHOD'] !== 'POST' || !hash_equals(csrf_token(), (string)($_POST['_csrf'] ?? ''))) {
        http_response_code(400); exit('Solicitud inválida (CSRF).');
    }
}
function redirect(string $to): never { header('Location: ' . $to); exit; }
function flash(?string $msg = null): ?string {
    start_session();
    if ($msg !== null) { $_SESSION['flash'] = $msg; return null; }
    $m = $_SESSION['flash'] ?? null; unset($_SESSION['flash']); return $m;
}

// ------------------------------------------------------------------ layout
function layout_start(string $title): void {
    $a = current_admin();
    $open = $a ? (int)(q1("SELECT COUNT(*) n FROM human_interventions WHERE status='open'")['n'] ?? 0) : 0;
    $pend = $a ? (int)(q1("SELECT COUNT(*) n FROM messages WHERE status='pending_approval'")['n'] ?? 0) : 0;
    echo '<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
       . '<title>' . h($title) . ' · JARVIS Procurement</title><link rel="stylesheet" href="/assets/style.css"></head><body>';
    if ($a) {
        echo '<header class="top"><a class="brand" href="/index.php">JARVIS <b>Procurement AI</b></a><nav>'
           . '<a href="/index.php">Panel</a><a href="/project_new.php">Nueva investigación</a>'
           . '<a href="/suppliers.php">Proveedores</a><a href="/approvals.php">Mensajes' . ($pend ? " <span class=badge>$pend</span>" : '') . '</a>'
           . '<a href="/interventions.php">Intervenciones' . ($open ? " <span class='badge red'>$open</span>" : '') . '</a>'
           . '<a href="/costs.php">Parámetros de costo</a><a href="/audit.php">Auditoría</a>'
           . '<a href="/logout.php">Salir</a></nav></header>';
        echo '<div class="safety">El agente <b>no compra, no paga, no confirma órdenes ni acepta contratos</b>. Toda compra la realiza usted manualmente.</div>';
    }
    echo '<main>';
    if ($f = flash()) echo '<div class="flash">' . h($f) . '</div>';
    echo '<h1>' . h($title) . '</h1>';
}
function layout_end(): void { echo '</main><footer>JARVIS Procurement AI · ARUTNEV-GM PRO / OpenJarvis Private Cloud</footer></body></html>'; }

function status_pill(?string $s): string { return '<span class="pill s-' . h($s) . '">' . st($s) . '</span>'; }
