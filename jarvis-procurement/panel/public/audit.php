<?php
require __DIR__ . '/../src/bootstrap.php';
require_login();
$page = max(1, (int)($_GET['p'] ?? 1)); $ent = $_GET['entity'] ?? '';
$where = $ent !== '' ? 'WHERE entity=?' : ''; $params = $ent !== '' ? [$ent] : [];
$rows = q("SELECT * FROM audit_log $where ORDER BY id DESC LIMIT 100 OFFSET " . (($page - 1) * 100), $params);
layout_start('Registro de auditoría (inmutable)');
?>
<form class="actions"><input name="entity" placeholder="entidad (messages, quotes…)" value="<?= h($ent) ?>"><button>Filtrar</button></form>
<table><tr><th>#</th><th>Fecha UTC</th><th>Actor</th><th>Acción</th><th>Entidad</th><th>Detalle</th><th>IP</th></tr>
<?php foreach ($rows as $r): ?><tr><td><?= $r['id'] ?></td><td><?= h($r['created_at']) ?></td><td><?= h($r['actor']) ?> <?= h($r['actor_id']) ?></td><td><?= h($r['action']) ?></td>
<td><?= h($r['entity']) ?> <?= h($r['entity_id']) ?></td><td><small><?= h(mb_substr((string)$r['details_json'], 0, 300)) ?></small></td><td><?= h($r['ip']) ?></td></tr><?php endforeach ?></table>
<p><?php if ($page > 1): ?><a href="?p=<?= $page - 1 ?>&entity=<?= urlencode($ent) ?>">← más recientes</a> <?php endif ?><a href="?p=<?= $page + 1 ?>&entity=<?= urlencode($ent) ?>">más antiguos →</a></p>
<?php layout_end();
