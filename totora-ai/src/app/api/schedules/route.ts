import { withUser } from "@/lib/db";
import { apiRoute, parseBody } from "@/lib/server/api";
import { AGENT_FOR_KIND, ScheduleCreate } from "@/lib/server/schemas";

export const POST = apiRoute(async ({ req, user }) => {
  const b = await parseBody(req, ScheduleCreate);
  return withUser(user.id, async (db) => {
    const r = await db.query(
      `insert into public.schedules (owner_id, project_id, name, interval_minutes, task_template, next_run_at)
       values (auth.uid(), $1, $2, $3, $4, now() + make_interval(mins => $3)) returning id`,
      [b.project_id ?? null, b.name, b.interval_minutes,
       JSON.stringify({ title: b.name, objective: b.objective, kind: b.kind, assigned_agent: AGENT_FOR_KIND[b.kind] })],
    );
    await db.query("select public.log_audit('schedule.create', $1, 'allowed', $2)", [r.rows[0].id, JSON.stringify(b)]);
    return { id: r.rows[0].id };
  });
});
