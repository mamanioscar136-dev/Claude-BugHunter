import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withUser } from "../../src/lib/db";
import { createProject, createUser, skipDb, testPool } from "../helpers";

describe.skipIf(skipDb())("base de datos: RLS, estados y auditoría", () => {
  let alice: string, bob: string, aliceProject: string;
  beforeAll(async () => {
    alice = await createUser("owner");
    bob = await createUser("member");
    aliceProject = await createProject(alice);
  });
  afterAll(async () => {});

  it("crea perfil y configuración al registrarse", async () => {
    const r = await testPool().query("select * from public.agent_settings where owner_id = $1", [alice]);
    expect(r.rowCount).toBe(1);
    expect(r.rows[0].agent_paused).toBe(false);
  });

  it("RLS aísla los proyectos entre usuarios", async () => {
    const seen = await withUser(bob, (db) => db.query("select id from public.projects where id = $1", [aliceProject]), testPool());
    expect(seen.rowCount).toBe(0);
    await expect(
      withUser(bob, (db) => db.query("insert into public.tasks (owner_id, project_id, title, objective) values ($1,$2,'x','y')", [bob, aliceProject]), testPool()),
    ).rejects.toThrow(/row-level security/);
  });

  it("un usuario no puede crear tareas ya en ejecución ni modificarlas directamente", async () => {
    await expect(
      withUser(alice, (db) => db.query("insert into public.tasks (owner_id, title, objective, status) values ($1,'x','y','RUNNING')", [alice]), testPool()),
    ).rejects.toThrow();
    const id = await withUser(alice, async (db) => (await db.query("insert into public.tasks (owner_id, title, objective, status) values ($1,'x','y','QUEUED') returning id", [alice])).rows[0].id, testPool());
    await expect(withUser(alice, (db) => db.query("update public.tasks set status = 'COMPLETED' where id = $1", [id]), testPool())).rejects.toThrow(/permission denied/);
    const st = await withUser(alice, async (db) => (await db.query("select public.request_task_cancel($1) as s", [id])).rows[0].s, testPool());
    expect(st).toBe("CANCELLED");
  });

  it("un usuario no puede cambiar su propio rol", async () => {
    await expect(withUser(bob, (db) => db.query("update public.profiles set role = 'owner' where id = $1", [bob]), testPool())).rejects.toThrow(/permission denied/);
    await withUser(bob, (db) => db.query("update public.profiles set display_name = 'Bob' where id = $1", [bob]), testPool());
  });

  it("la auditoría es inmutable", async () => {
    await withUser(alice, (db) => db.query("select public.log_audit('settings.update', 'agent', 'allowed', '{}'::jsonb)"), testPool());
    await expect(testPool().query("update public.audit_log set action = 'x'")).rejects.toThrow(/inmutable/);
    await expect(testPool().query("delete from public.audit_log")).rejects.toThrow(/inmutable/);
    await expect(withUser(alice, (db) => db.query("insert into public.audit_log (owner_id, actor, action) values ($1,'x','y')", [alice]), testPool())).rejects.toThrow();
  });

  it("un usuario solo puede auditar acciones del panel, nunca suplantar al sistema", async () => {
    await expect(
      withUser(alice, (db) => db.query("select public.log_audit('deploy.production', 'x', 'allowed', '{}'::jsonb)"), testPool()),
    ).rejects.toThrow(/no permitida/);
    await expect(
      withUser(alice, (db) => db.query("select public.log_audit('settings.update', 'x', 'denied', '{}'::jsonb)"), testPool()),
    ).rejects.toThrow(/no permitida/);
    const r = await testPool().query("select actor from public.audit_log where owner_id = $1 and action = 'settings.update' order by id desc limit 1", [alice]);
    expect(r.rows[0].actor).toBe(`user:${alice}`);
  });

  it("las funciones del worker no son ejecutables por usuarios con sesión", async () => {
    await expect(
      withUser(alice, (db) => db.query("select * from public.claim_tasks('w', 1, 60)"), testPool()),
    ).rejects.toThrow(/permission denied/);
    await expect(
      withUser(alice, (db) => db.query("select public.month_spend($1)", [alice]), testPool()),
    ).rejects.toThrow(/permission denied/);
  });

  it("la máquina de estados rechaza transiciones inválidas", async () => {
    const p = testPool();
    const id = (await p.query("insert into public.tasks (owner_id, title, objective, status) values ($1,'t','o','QUEUED') returning id", [alice])).rows[0].id;
    await expect(p.query("update public.tasks set status = 'COMPLETED' where id = $1", [id])).rejects.toThrow(/Transición de estado inválida/);
  });

  it("puerta de calidad: no se completa una tarea con QA requerida sin informe aprobado", async () => {
    const p = testPool();
    const id = (await p.query(`insert into public.tasks (owner_id, title, objective, status, input) values ($1,'t','o','QUEUED','{"requires_qa":true}') returning id`, [alice])).rows[0].id;
    await p.query("update public.tasks set status='RUNNING' where id=$1", [id]);
    await expect(p.query(`update public.tasks set status='COMPLETED', result='{"qa_report":{"passed":false}}' where id=$1`, [id])).rejects.toThrow(/QA no está aprobado/);
    await p.query(`update public.tasks set status='COMPLETED', result='{"qa_report":{"passed":true}}' where id=$1`, [id]);
  });

  it("solo owner/admin aprueban; la aprobación reencola la tarea con la acción autorizada", async () => {
    const p = testPool();
    const t = (await p.query("insert into public.tasks (owner_id, title, objective, status) values ($1,'deploy','o','QUEUED') returning id", [bob])).rows[0].id;
    await p.query("update public.tasks set status='WAITING_APPROVAL' where id=$1", [t]);
    const a = (await p.query("insert into public.approvals (owner_id, task_id, action, risk, summary) values ($1,$2,'deploy.production','alto','prod') returning id", [bob, t])).rows[0].id;
    await expect(withUser(bob, (db) => db.query("select public.decide_approval($1, true, null)", [a]), testPool())).rejects.toThrow(/Permisos insuficientes/);

    const t2 = (await p.query("insert into public.tasks (owner_id, title, objective, status) values ($1,'deploy','o','QUEUED') returning id", [alice])).rows[0].id;
    await p.query("update public.tasks set status='WAITING_APPROVAL' where id=$1", [t2]);
    const a2 = (await p.query("insert into public.approvals (owner_id, task_id, action, risk, summary) values ($1,$2,'deploy.production','alto','prod') returning id", [alice, t2])).rows[0].id;
    await withUser(alice, (db) => db.query("select public.decide_approval($1, true, 'ok')", [a2]), testPool());
    const row = (await p.query("select status, input from public.tasks where id=$1", [t2])).rows[0];
    expect(row.status).toBe("QUEUED");
    expect(row.input.approved_actions[0]).toBe(`deploy.production:${a2}`);
  });
});
