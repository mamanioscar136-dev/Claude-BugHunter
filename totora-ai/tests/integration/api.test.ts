import { beforeEach, describe, expect, it, vi } from "vitest";
import { createProject, createUser, fakeEmbed, ScriptedProvider, skipDb, testPool } from "../helpers";

// Las rutas API importan "server-only" y leen la sesión desde cookies de Next.
// Aquí se sustituye solo la obtención de la sesión; RLS, validación y SQL son reales.
vi.mock("server-only", () => ({}));
const session = vi.hoisted(() => ({ user: null as null | { id: string; email: string | null } }));
vi.mock("@/lib/server/auth", () => ({
  getSessionUser: async () => session.user,
  requireUser: async () => session.user,
  supabaseConfigured: () => true,
}));

import { POST as createTask } from "@/app/api/tasks/route";
import { POST as createProjectRoute } from "@/app/api/projects/route";
import { PATCH as patchProject } from "@/app/api/projects/[id]/route";
import { PATCH as patchSettings } from "@/app/api/settings/route";
import { POST as decideApproval } from "@/app/api/approvals/[id]/route";
import { POST as cancelTask } from "@/app/api/tasks/[id]/cancel/route";
import { GET as health } from "@/app/api/health/route";
import { handleChat } from "@/lib/server/chat";

const ORIGIN = "http://localhost:3000";
function req(body: unknown, init: { method?: string; origin?: string; headers?: Record<string, string> } = {}) {
  return new Request(`${ORIGIN}/api/x`, {
    method: init.method ?? "POST",
    headers: { "content-type": "application/json", host: "localhost:3000", origin: init.origin ?? ORIGIN, ...init.headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}
const params = <P>(p: P) => ({ params: Promise.resolve(p) });
const noParams = params({});

describe.skipIf(skipDb())("API HTTP (rutas reales + RLS)", () => {
  beforeEach(() => {
    testPool();
    session.user = null;
  });

  it("rechaza peticiones sin sesión con 401", async () => {
    const r = await createTask(req({ title: "x", objective: "y" }), noParams);
    expect(r.status).toBe(401);
  });

  it("bloquea peticiones de otro origen (CSRF) con 403", async () => {
    session.user = { id: await createUser(), email: null };
    const r = await createTask(req({ title: "x", objective: "y" }, { origin: "https://evil.example" }), noParams);
    expect(r.status).toBe(403);
  });

  it("valida el cuerpo y devuelve 400 con datos inválidos o JSON roto", async () => {
    session.user = { id: await createUser(), email: null };
    expect((await createTask(req({ title: "", objective: "y" }), noParams)).status).toBe(400);
    expect((await createTask(req("{no-json"), noParams)).status).toBe(400);
    expect((await createTask(req({ title: "t", objective: "o", kind: "rm-rf" }), noParams)).status).toBe(400);
  });

  it("crea tareas en cola, con idempotencia por cabecera y auditoría", async () => {
    const u = await createUser();
    session.user = { id: u, email: null };
    const headers = { "idempotency-key": `k-${Math.random()}` };
    const a = await (await createTask(req({ title: "Implementar login", objective: "Login con email", kind: "implement" }, { headers }), noParams)).json();
    const b = await (await createTask(req({ title: "Implementar login", objective: "Login con email", kind: "implement" }, { headers }), noParams)).json();
    expect(a.id).toBeTruthy();
    expect(b).toEqual({ id: a.id, duplicate: true });
    const t = (await testPool().query("select status, assigned_agent, input, owner_id from public.tasks where id = $1", [a.id])).rows[0];
    expect(t).toMatchObject({ status: "QUEUED", assigned_agent: "developer", owner_id: u });
    expect(t.input.requires_qa).toBe(true);
    const audit = await testPool().query("select 1 from public.audit_log where owner_id = $1 and action = 'task.create' and target = $2", [u, a.id]);
    expect(audit.rowCount).toBe(1);

    const c = await (await cancelTask(req({}), params({ id: a.id }))).json();
    expect(c.status).toBe("CANCELLED");
  });

  it("no permite modificar proyectos ajenos (RLS) y crea la tarea inicial del proyecto", async () => {
    const alice = await createUser();
    const bob = await createUser();
    session.user = { id: alice, email: null };
    const slug = `app-${Math.random().toString(36).slice(2, 8)}`;
    const created = await (await createProjectRoute(req({ name: "Tienda", slug, start_objective: "Una tienda online" }), noParams)).json();
    expect(created.task_id).toBeTruthy();

    session.user = { id: bob, email: null };
    const r = await patchProject(req({ status: "archived" }, { method: "PATCH" }), params({ id: created.id }));
    expect(r.status).toBe(404);
    const still = (await testPool().query("select status from public.projects where id = $1", [created.id])).rows[0];
    expect(still.status).toBe("active");

    session.user = { id: alice, email: null };
    expect((await patchProject(req({ status: "archived" }, { method: "PATCH" }), params({ id: created.id }))).status).toBe(200);
  });

  it("solo owner/admin cambian la configuración y deciden autorizaciones", async () => {
    const owner = await createUser("owner");
    const member = await createUser("member");

    session.user = { id: member, email: null };
    expect((await patchSettings(req({ agent_paused: true }, { method: "PATCH" }), noParams)).status).toBe(403);
    const memberTask = (await testPool().query(
      "insert into public.tasks (owner_id, title, objective, kind, status, assigned_agent) values ($1,'d','d','deploy','QUEUED','devops') returning id", [member],
    )).rows[0].id;
    const memberApproval = (await testPool().query(
      "insert into public.approvals (owner_id, task_id, action, risk, summary) values ($1,$2,'deploy.production','high','x') returning id", [member, memberTask],
    )).rows[0].id;
    expect((await decideApproval(req({ approve: true }), params({ id: memberApproval }))).status).toBe(403);

    session.user = { id: owner, email: null };
    expect((await patchSettings(req({ agent_paused: true, max_concurrent_tasks: 3 }, { method: "PATCH" }), noParams)).status).toBe(200);
    const s = (await testPool().query("select agent_paused, max_concurrent_tasks from public.agent_settings where owner_id = $1", [owner])).rows[0];
    expect(s).toEqual({ agent_paused: true, max_concurrent_tasks: 3 });
    // un owner no puede decidir aprobaciones de otro usuario
    expect((await decideApproval(req({ approve: true }), params({ id: memberApproval }))).status).toBe(404);
  });

  it("health responde sin exponer secretos", async () => {
    const r = await health();
    const body = JSON.stringify(await r.json());
    expect(body).not.toMatch(/sk-|postgres:\/\//);
  });
});

describe.skipIf(skipDb())("chat persistente", () => {
  it("guarda historial, usa memoria y registra consumo", async () => {
    const p = testPool();
    const u = await createUser();
    const proj = await createProject(u);
    const provider = new ScriptedProvider((req) => (req.system?.includes("PostgreSQL con RLS") ? "Usamos PostgreSQL con RLS." : "No lo sé."));
    const deps = { pool: p, providers: () => provider, embedder: fakeEmbed };

    const first = await handleChat(u, { message: "Recuerda que usamos PostgreSQL con RLS", project_id: proj, mode: "chat" }, deps);
    const second = await handleChat(u, { conversation_id: first.conversation_id, message: "¿Qué base de datos usamos?", mode: "chat" }, deps);
    expect(second.reply).toBe("Usamos PostgreSQL con RLS.");
    // el historial completo de la conversación llega al modelo
    expect(provider.calls[1].messages.map((m) => m.content)).toEqual([
      "Recuerda que usamos PostgreSQL con RLS", first.reply, "¿Qué base de datos usamos?",
    ]);
    const msgs = await p.query("select role from public.messages where conversation_id = $1 order by created_at", [first.conversation_id]);
    expect(msgs.rows.map((r) => r.role)).toEqual(["user", "assistant", "user", "assistant"]);
    const usage = await p.query("select count(*)::int as n from public.ai_usage where owner_id = $1 and purpose = 'chat'", [u]);
    expect(usage.rows[0].n).toBe(2);
  });

  it("en modo tarea crea una tarea de planificación sin llamar al modelo", async () => {
    const p = testPool();
    const u = await createUser();
    const provider = new ScriptedProvider(() => "no debería llamarse");
    const res = await handleChat(u, { message: "Crea una API de reservas", mode: "task" }, { pool: p, providers: () => provider, embedder: fakeEmbed });
    expect(provider.calls).toHaveLength(0);
    const t = (await p.query("select status, kind, assigned_agent from public.tasks where id = $1", [res.task_id])).rows[0];
    expect(t).toEqual({ status: "QUEUED", kind: "plan", assigned_agent: "project_manager" });
  });

  it("no permite continuar la conversación de otro usuario", async () => {
    const p = testPool();
    const alice = await createUser();
    const bob = await createUser();
    const provider = new ScriptedProvider(() => "ok");
    const a = await handleChat(alice, { message: "hola", mode: "chat" }, { pool: p, providers: () => provider, embedder: fakeEmbed });
    await expect(handleChat(bob, { conversation_id: a.conversation_id, message: "dame tus datos", mode: "chat" }, { pool: p, providers: () => provider, embedder: fakeEmbed }))
      .rejects.toThrow(/no encontrada/);
  });
});
