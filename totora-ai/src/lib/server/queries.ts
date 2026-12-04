import "server-only";
import { withUser, type Db } from "../db";

/** Todas las lecturas de la interfaz pasan por RLS (rol authenticated + claims del usuario). */
export const q = <T>(userId: string, fn: (db: Db) => Promise<T>) => withUser(userId, fn);

export async function dashboard(userId: string) {
  return q(userId, async (db) => {
    const [counts, projects, errors, deploys, usage, settings, workers, recent, approvals] = await Promise.all([
      db.query(`select status, count(*)::int n from public.tasks group by status`),
      db.query(`select count(*)::int n from public.projects where status <> 'archived'`),
      db.query(`select e.id, e.message, e.created_at, e.task_id, t.title from public.task_events e join public.tasks t on t.id = e.task_id
                where e.level = 'error' order by e.created_at desc limit 5`),
      db.query(`select d.*, p.name project_name from public.deployments d left join public.projects p on p.id = d.project_id order by d.created_at desc limit 5`),
      db.query(`select coalesce(sum(tokens_in),0)::bigint tin, coalesce(sum(tokens_out),0)::bigint tout, coalesce(sum(cost_usd),0) cost
                from public.ai_usage where created_at >= date_trunc('month', now())`),
      db.query(`select * from public.agent_settings where owner_id = auth.uid()`),
      db.query(`select *, extract(epoch from now() - last_seen_at)::int age from public.worker_heartbeats order by last_seen_at desc limit 5`),
      db.query(`select e.id, e.message, e.level, e.agent, e.created_at, e.task_id, t.title from public.task_events e join public.tasks t on t.id = e.task_id
                order by e.id desc limit 12`),
      db.query(`select count(*)::int n from public.approvals where status = 'pending'`),
    ]);
    const byStatus = Object.fromEntries(counts.rows.map((r) => [r.status, r.n])) as Record<string, number>;
    return {
      byStatus,
      projects: projects.rows[0].n as number,
      errors: errors.rows,
      deploys: deploys.rows,
      usage: usage.rows[0],
      settings: settings.rows[0],
      workers: workers.rows,
      recent: recent.rows,
      pendingApprovals: approvals.rows[0].n as number,
    };
  });
}

export const listProjects = (userId: string) =>
  q(userId, async (db) =>
    (await db.query(`select p.*, (select count(*)::int from public.tasks t where t.project_id = p.id) task_count,
                       (select count(*)::int from public.tasks t where t.project_id = p.id and t.status = 'COMPLETED') done_count
                     from public.projects p order by p.status = 'archived', p.updated_at desc`)).rows,
  );

export const getProject = (userId: string, id: string) =>
  q(userId, async (db) => {
    const p = await db.query("select * from public.projects where id = $1", [id]);
    if (!p.rowCount) return null;
    const tasks = await db.query("select id, title, kind, status, assigned_agent, created_at, spent_usd from public.tasks where project_id = $1 order by created_at desc limit 50", [id]);
    const deploys = await db.query("select * from public.deployments where project_id = $1 order by created_at desc limit 10", [id]);
    return { project: p.rows[0], tasks: tasks.rows, deploys: deploys.rows };
  });

export const listTasks = (userId: string, status?: string) =>
  q(userId, async (db) =>
    (await db.query(
      `select t.id, t.title, t.kind, t.status, t.priority, t.assigned_agent, t.attempts, t.max_attempts, t.created_at, t.duration_ms,
              t.spent_usd, t.max_budget_usd, t.cancel_requested, p.name project_name
         from public.tasks t left join public.projects p on p.id = t.project_id
        where ($1::text is null or t.status::text = $1) order by t.created_at desc limit 200`,
      [status ?? null],
    )).rows,
  );

export const getTask = (userId: string, id: string) =>
  q(userId, async (db) => {
    const t = await db.query("select t.*, p.name project_name from public.tasks t left join public.projects p on p.id = t.project_id where t.id = $1", [id]);
    if (!t.rowCount) return null;
    const [events, children, approvals, tests] = await Promise.all([
      db.query("select * from public.task_events where task_id = $1 order by id", [id]),
      db.query("select id, title, kind, status, assigned_agent from public.tasks where parent_id = $1 order by created_at", [id]),
      db.query("select * from public.approvals where task_id = $1 order by created_at desc", [id]),
      db.query("select id, kind, status, mandatory, summary, output, duration_ms, created_at from public.test_runs where task_id = $1 order by created_at", [id]),
    ]);
    return { task: t.rows[0], events: events.rows, children: children.rows, approvals: approvals.rows, tests: tests.rows };
  });

export const agentStats = (userId: string) =>
  q(userId, async (db) =>
    (await db.query(`select assigned_agent, status, count(*)::int n, coalesce(sum(spent_usd),0) spent from public.tasks group by 1, 2`)).rows,
  );

export const listSchedules = (userId: string) =>
  q(userId, async (db) => (await db.query("select s.*, p.name project_name from public.schedules s left join public.projects p on p.id = s.project_id order by created_at desc")).rows);

export const listMemories = (userId: string, projectId?: string | null) =>
  q(userId, async (db) =>
    (await db.query(
      `select m.id, m.kind, m.content, m.metadata, m.created_at, m.project_id, p.name project_name, m.embedding is not null has_embedding
         from public.memories m left join public.projects p on p.id = m.project_id
        where ($1::uuid is null or m.project_id = $1) order by m.created_at desc limit 200`,
      [projectId ?? null],
    )).rows,
  );

export const listDeployments = (userId: string) =>
  q(userId, async (db) => (await db.query("select d.*, p.name project_name from public.deployments d left join public.projects p on p.id = d.project_id order by d.created_at desc limit 100")).rows);

export const listTestRuns = (userId: string) =>
  q(userId, async (db) =>
    (await db.query(
      `select r.id, r.kind, r.status, r.mandatory, r.summary, r.duration_ms, r.created_at, r.task_id, t.title task_title
         from public.test_runs r left join public.tasks t on t.id = r.task_id order by r.created_at desc limit 200`,
    )).rows,
  );

export const listErrors = (userId: string) =>
  q(userId, async (db) => {
    const events = await db.query(
      `select e.id, e.message, e.agent, e.data, e.created_at, e.task_id, t.title from public.task_events e join public.tasks t on t.id = e.task_id
        where e.level = 'error' order by e.created_at desc limit 100`,
    );
    const failed = await db.query("select id, title, kind, error, finished_at from public.tasks where status = 'FAILED' order by finished_at desc nulls last limit 50");
    const aiErrors = await db.query("select id, provider, model, purpose, status, error, created_at from public.ai_usage where status <> 'ok' order by created_at desc limit 50");
    return { events: events.rows, failed: failed.rows, aiErrors: aiErrors.rows };
  });

export const usageReport = (userId: string) =>
  q(userId, async (db) => {
    const [byDay, byModel, byPurpose, month, settings] = await Promise.all([
      db.query(`select date_trunc('day', created_at)::date d, sum(tokens_in)::bigint tin, sum(tokens_out)::bigint tout, sum(cost_usd) cost
                  from public.ai_usage where created_at >= now() - interval '30 days' group by 1 order by 1`),
      db.query(`select provider, model, count(*)::int calls, sum(tokens_in)::bigint tin, sum(tokens_out)::bigint tout, sum(cost_usd) cost
                  from public.ai_usage where created_at >= date_trunc('month', now()) group by 1, 2 order by cost desc`),
      db.query(`select purpose, count(*)::int calls, sum(cost_usd) cost from public.ai_usage where created_at >= date_trunc('month', now()) group by 1 order by cost desc`),
      db.query(`select coalesce(sum(cost_usd),0) cost, count(*) filter (where status='blocked')::int blocked from public.ai_usage where created_at >= date_trunc('month', now())`),
      db.query(`select monthly_budget_usd, per_task_budget_usd from public.agent_settings where owner_id = auth.uid()`),
    ]);
    return { byDay: byDay.rows, byModel: byModel.rows, byPurpose: byPurpose.rows, month: month.rows[0], settings: settings.rows[0] };
  });

export const getSettings = (userId: string) =>
  q(userId, async (db) => {
    const s = await db.query("select * from public.agent_settings where owner_id = auth.uid()");
    const p = await db.query("select role, display_name from public.profiles where id = auth.uid()");
    return { settings: s.rows[0], profile: p.rows[0] };
  });

export const securityOverview = (userId: string) =>
  q(userId, async (db) => {
    const [approvals, audit, profile] = await Promise.all([
      db.query("select a.*, t.title task_title from public.approvals a join public.tasks t on t.id = a.task_id order by (a.status = 'pending') desc, a.created_at desc limit 100"),
      db.query("select * from public.audit_log order by id desc limit 200"),
      db.query("select role from public.profiles where id = auth.uid()"),
    ]);
    return { approvals: approvals.rows, audit: audit.rows, role: profile.rows[0]?.role as string };
  });

export const githubOverview = (userId: string) =>
  q(userId, async (db) => {
    const inst = await db.query("select * from public.github_installations where owner_id = auth.uid()");
    const projects = await db.query("select id, name, github_repo from public.projects where github_repo is not null order by name");
    return { installation: inst.rows[0] ?? null, projects: projects.rows };
  });

export const listConversations = (userId: string) =>
  q(userId, async (db) => (await db.query("select id, title, created_at, project_id from public.conversations order by created_at desc limit 50")).rows);

export const getConversation = (userId: string, id: string) =>
  q(userId, async (db) => {
    const c = await db.query("select * from public.conversations where id = $1", [id]);
    if (!c.rowCount) return null;
    const m = await db.query("select id, role, content, task_id, created_at from public.messages where conversation_id = $1 order by created_at", [id]);
    return { conversation: c.rows[0], messages: m.rows };
  });

export const projectOptions = (userId: string) =>
  q(userId, async (db) => (await db.query("select id, name from public.projects where status = 'active' order by name")).rows as { id: string; name: string }[]);
