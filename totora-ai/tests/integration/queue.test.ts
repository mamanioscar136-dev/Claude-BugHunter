import { beforeEach, describe, expect, it } from "vitest";
import { createUser, skipDb, testPool } from "../helpers";

async function enqueue(owner: string, extra: Record<string, unknown> = {}) {
  const r = await testPool().query(
    "insert into public.tasks (owner_id, title, objective, status, priority, idempotency_key, max_attempts) values ($1,'t','o','QUEUED',$2,$3,$4) on conflict (owner_id, idempotency_key) do nothing returning id",
    [owner, extra.priority ?? 50, extra.key ?? crypto.randomUUID(), extra.maxAttempts ?? 3],
  );
  return r.rows[0]?.id as string | undefined;
}

describe.skipIf(skipDb())("cola de tareas y worker", () => {
  let owner: string;
  beforeEach(async () => {
    // Aísla las pruebas: deja la cola de otros usuarios fuera de juego
    await testPool().query("update public.tasks set cancel_requested = true where status = 'QUEUED'");
    owner = await createUser("owner");
  });

  it("idempotencia: la misma clave no crea dos tareas", async () => {
    const a = await enqueue(owner, { key: "k1" });
    const b = await enqueue(owner, { key: "k1" });
    expect(a).toBeDefined();
    expect(b).toBeUndefined();
  });

  it("dos workers concurrentes nunca reclaman la misma tarea y se respeta la concurrencia", async () => {
    await testPool().query("update public.agent_settings set max_concurrent_tasks = 3 where owner_id = $1", [owner]);
    for (let i = 0; i < 6; i++) await enqueue(owner);
    const [a, b] = await Promise.all([
      testPool().query("select id from public.claim_tasks('w1', 5, 60)"),
      testPool().query("select id from public.claim_tasks('w2', 5, 60)"),
    ]);
    const ids = [...a.rows, ...b.rows].map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.length).toBe(3);
  });

  it("prioridad y pausa del agente", async () => {
    const low = await enqueue(owner, { priority: 10 });
    const high = await enqueue(owner, { priority: 90 });
    await testPool().query("update public.agent_settings set agent_paused = true where owner_id = $1", [owner]);
    expect((await testPool().query("select id from public.claim_tasks('w', 1, 60)")).rowCount).toBe(0);
    await testPool().query("update public.agent_settings set agent_paused = false where owner_id = $1", [owner]);
    const r = await testPool().query("select id from public.claim_tasks('w', 1, 60)");
    expect(r.rows[0].id).toBe(high);
    expect(low).toBeDefined();
  });

  it("heartbeat, cancelación cooperativa y propiedad del lease", async () => {
    const id = await enqueue(owner);
    await testPool().query("select * from public.claim_tasks('w', 1, 60)");
    expect((await testPool().query("select public.heartbeat_task($1,'w',60) as ok", [id])).rows[0].ok).toBe(true);
    expect((await testPool().query("select public.heartbeat_task($1,'otro',60) as ok", [id])).rows[0].ok).toBe(false);
    await testPool().query("update public.tasks set cancel_requested = true where id = $1", [id]);
    expect((await testPool().query("select public.heartbeat_task($1,'w',60) as ok", [id])).rows[0].ok).toBe(false);
    await expect(testPool().query("select public.finish_task($1,'otro','COMPLETED')", [id])).rejects.toThrow(/no pertenece/);
  });

  it("reintentos controlados con backoff y fallo definitivo al agotar intentos", async () => {
    const id = await enqueue(owner, { maxAttempts: 2 });
    await testPool().query("select * from public.claim_tasks('w', 1, 60)");
    expect((await testPool().query("select public.finish_task($1,'w','FAILED',null,'boom') as s", [id])).rows[0].s).toBe("QUEUED");
    const row = (await testPool().query("select run_after > now() as later, attempts from public.tasks where id=$1", [id])).rows[0];
    expect(row.later).toBe(true);
    await testPool().query("update public.tasks set run_after = now() where id = $1", [id]);
    await testPool().query("select * from public.claim_tasks('w', 1, 60)");
    expect((await testPool().query("select public.finish_task($1,'w','FAILED',null,'boom') as s", [id])).rows[0].s).toBe("FAILED");
  });

  it("recupera tareas de un worker caído (lease expirado)", async () => {
    const id = await enqueue(owner);
    await testPool().query("select * from public.claim_tasks('muerto', 1, 60)");
    await testPool().query("update public.tasks set lease_expires_at = now() - interval '1 minute' where id = $1", [id]);
    const n = (await testPool().query("select public.recover_expired_leases() as n")).rows[0].n;
    expect(n).toBeGreaterThanOrEqual(1);
    const row = (await testPool().query("select status, locked_by from public.tasks where id=$1", [id])).rows[0];
    expect(row).toEqual({ status: "QUEUED", locked_by: null });
    const ev = await testPool().query("select message from public.task_events where task_id=$1 order by id", [id]);
    expect(ev.rows.map((r) => r.message)).toContain("Tarea interrumpida recuperada");
  });

  it("las programaciones se encolan una sola vez por ventana", async () => {
    await testPool().query(
      "insert into public.schedules (owner_id, name, interval_minutes, task_template, next_run_at) values ($1,'Auditoría diaria',1440,'{\"kind\":\"research\",\"objective\":\"revisar\"}', now() - interval '1 minute')",
      [owner],
    );
    await testPool().query("select public.enqueue_due_schedules()");
    await testPool().query("select public.enqueue_due_schedules()");
    const r = await testPool().query("select count(*)::int as n from public.tasks where owner_id=$1 and idempotency_key like 'schedule:%'", [owner]);
    expect(r.rows[0].n).toBe(1);
  });
});
