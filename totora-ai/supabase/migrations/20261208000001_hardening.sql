-- TOTORA AI — endurecimiento tras el informe de los asesores de Supabase.
-- Idempotente: se puede aplicar sobre una base que ya tiene 20261204000001_init.sql.
-- Solo toca objetos de TOTORA AI (nunca las tablas totora_* de otras herramientas).

-- =====================================================================
-- 1. Funciones del worker: nunca ejecutables por usuarios con sesión.
--    En Supabase los privilegios por defecto del esquema public conceden
--    EXECUTE a "authenticated", lo que las exponía en /rest/v1/rpc/*.
--    El panel y el worker las llaman con el rol de servicio de la conexión.
-- =====================================================================
do $$
declare r record;
begin
  for r in select p.oid::regprocedure as f from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname in (
             'claim_tasks','heartbeat_task','set_task_phase','finish_task','recover_expired_leases',
             'worker_heartbeat','month_spend','record_ai_usage','enqueue_due_schedules',
             'handle_new_user','touch_updated_at','task_transition_guard','audit_immutable')
  loop
    execute format('revoke execute on function %s from public, anon, authenticated', r.f);
  end loop;
end $$;

-- =====================================================================
-- 2. search_path fijo en las funciones de trigger.
-- =====================================================================
alter function public.touch_updated_at() set search_path = public;
alter function public.task_transition_guard() set search_path = public;
alter function public.audit_immutable() set search_path = public;

-- =====================================================================
-- 3. Políticas RLS: auth.uid() evaluado una vez por consulta, no por fila.
-- =====================================================================
alter policy profiles_self_select on public.profiles using (id = (select auth.uid()));
alter policy profiles_self_update on public.profiles using (id = (select auth.uid())) with check (id = (select auth.uid()));

alter policy settings_select on public.agent_settings using (owner_id = (select auth.uid()));
alter policy settings_update on public.agent_settings using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));

alter policy projects_select on public.projects using (owner_id = (select auth.uid()));
alter policy projects_insert on public.projects with check (owner_id = (select auth.uid()));
alter policy projects_update on public.projects using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));

alter policy conv_all on public.conversations using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
alter policy msg_select on public.messages using (owner_id = (select auth.uid()));
alter policy msg_insert on public.messages with check (
  owner_id = (select auth.uid()) and role = 'user'
  and exists (select 1 from public.conversations c where c.id = conversation_id and c.owner_id = (select auth.uid())));

alter policy tasks_select on public.tasks using (owner_id = (select auth.uid()));
alter policy tasks_insert on public.tasks with check (
  owner_id = (select auth.uid()) and status in ('CREATED','QUEUED') and attempts = 0 and locked_by is null
  and spent_usd = 0 and result is null
  and (project_id is null or exists (select 1 from public.projects p where p.id = project_id and p.owner_id = (select auth.uid()))));

alter policy events_select on public.task_events using (owner_id = (select auth.uid()));
alter policy approvals_select on public.approvals using (owner_id = (select auth.uid()));

alter policy memories_select on public.memories using (owner_id = (select auth.uid()));
alter policy memories_insert on public.memories with check (
  owner_id = (select auth.uid())
  and (project_id is null or exists (select 1 from public.projects p where p.id = project_id and p.owner_id = (select auth.uid()))));
alter policy memories_delete on public.memories using (owner_id = (select auth.uid()));

alter policy usage_select on public.ai_usage using (owner_id = (select auth.uid()));
alter policy audit_select on public.audit_log using (owner_id = (select auth.uid()));
alter policy deployments_select on public.deployments using (owner_id = (select auth.uid()));
alter policy tests_select on public.test_runs using (owner_id = (select auth.uid()));
alter policy schedules_all on public.schedules using (owner_id = (select auth.uid())) with check (
  owner_id = (select auth.uid())
  and (project_id is null or exists (select 1 from public.projects p where p.id = project_id and p.owner_id = (select auth.uid()))));
alter policy gh_select on public.github_installations using (owner_id = (select auth.uid()));

-- =====================================================================
-- 4. Índices para las claves foráneas sin índice.
-- =====================================================================
create index if not exists ai_usage_project_idx on public.ai_usage (project_id);
create index if not exists ai_usage_task_idx on public.ai_usage (task_id);
create index if not exists approvals_decided_by_idx on public.approvals (decided_by);
create index if not exists approvals_owner_idx on public.approvals (owner_id);
create index if not exists conversations_owner_idx on public.conversations (owner_id);
create index if not exists conversations_project_idx on public.conversations (project_id);
create index if not exists deployments_owner_idx on public.deployments (owner_id);
create index if not exists deployments_project_idx on public.deployments (project_id);
create index if not exists deployments_task_idx on public.deployments (task_id);
create index if not exists memories_project_idx on public.memories (project_id);
create index if not exists messages_owner_idx on public.messages (owner_id);
create index if not exists schedules_owner_idx on public.schedules (owner_id);
create index if not exists schedules_project_idx on public.schedules (project_id);
create index if not exists tasks_parent_idx on public.tasks (parent_id);
create index if not exists tasks_project_idx on public.tasks (project_id);
create index if not exists test_runs_owner_idx on public.test_runs (owner_id);
create index if not exists test_runs_project_idx on public.test_runs (project_id);
create index if not exists test_runs_task_idx on public.test_runs (task_id);
