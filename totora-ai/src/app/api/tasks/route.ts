import { withUser } from "@/lib/db";
import { apiRoute, parseBody } from "@/lib/server/api";
import { AGENT_FOR_KIND, TaskCreate } from "@/lib/server/schemas";

export const POST = apiRoute(async ({ req, user }) => {
  const b = await parseBody(req, TaskCreate);
  const key = req.headers.get("idempotency-key")?.slice(0, 200) ?? null;
  return withUser(user.id, async (db) => {
    const s = await db.query("select per_task_budget_usd from public.agent_settings where owner_id = auth.uid()");
    const r = await db.query(
      `insert into public.tasks (owner_id, project_id, title, objective, kind, status, priority, assigned_agent, max_budget_usd, idempotency_key, input)
       values (auth.uid(), $1, $2, $3, $4, 'QUEUED', $5, $6, $7, coalesce($8, gen_random_uuid()::text), $9)
       on conflict (owner_id, idempotency_key) do nothing returning id`,
      [b.project_id ?? null, b.title, b.objective, b.kind, b.priority, AGENT_FOR_KIND[b.kind], b.max_budget_usd ?? s.rows[0]?.per_task_budget_usd ?? 2, key,
       JSON.stringify(b.kind === "implement" ? { requires_qa: true } : {})],
    );
    if (!r.rowCount) {
      const existing = await db.query("select id from public.tasks where idempotency_key = $1", [key]);
      return { id: existing.rows[0]?.id, duplicate: true };
    }
    await db.query("select public.log_audit('task.create', $1, 'allowed', $2)", [r.rows[0].id, JSON.stringify({ kind: b.kind })]);
    return { id: r.rows[0].id };
  });
});
