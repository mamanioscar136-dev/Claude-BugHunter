import { withUser } from "@/lib/db";
import { apiRoute, parseBody } from "@/lib/server/api";
import { ProjectCreate } from "@/lib/server/schemas";

export const POST = apiRoute(async ({ req, user }) => {
  const b = await parseBody(req, ProjectCreate);
  return withUser(user.id, async (db) => {
    const p = await db.query(
      `insert into public.projects (owner_id, name, slug, description, github_repo, vercel_project_id)
       values (auth.uid(), $1, $2, $3, $4, $5) returning id`,
      [b.name, b.slug, b.description, b.github_repo ?? null, b.vercel_project_id ?? null],
    );
    const id = p.rows[0].id as string;
    let taskId: string | null = null;
    if (b.start_objective?.trim()) {
      const s = await db.query("select per_task_budget_usd from public.agent_settings where owner_id = auth.uid()");
      const t = await db.query(
        `insert into public.tasks (owner_id, project_id, title, objective, kind, status, assigned_agent, max_budget_usd)
         values (auth.uid(), $1, $2, $3, 'plan', 'QUEUED', 'project_manager', $4) returning id`,
        [id, `Construir ${b.name}`, b.start_objective, s.rows[0]?.per_task_budget_usd ?? 2],
      );
      taskId = t.rows[0].id;
    }
    await db.query("select public.log_audit('project.create', $1, 'allowed', $2)", [id, JSON.stringify({ name: b.name, task_id: taskId })]);
    return { id, task_id: taskId };
  });
});
