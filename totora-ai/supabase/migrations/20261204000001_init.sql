-- =====================================================================
-- TOTORA AI — esquema inicial (Fase 2)
-- Compatible con Supabase (auth.users, auth.uid(), roles authenticated /
-- service_role). Todas las tablas tienen RLS activado.
-- =====================================================================

create extension if not exists vector;
create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------
-- Tipos
-- ---------------------------------------------------------------------
create type public.task_status as enum (
  'CREATED','PLANNING','QUEUED','RUNNING','TESTING','REVIEW',
  'WAITING_APPROVAL','COMPLETED','FAILED','CANCELLED'
);

create type public.agent_role as enum (
  'project_manager','architect','developer','qa_security','devops'
);

create type public.user_role as enum ('owner','admin','member','viewer');

create type public.memory_kind as enum (
  'conversation','decision','architecture','technology',
  'error','solution','task','preference'
);

-- ---------------------------------------------------------------------
-- Perfiles y configuración del agente
-- ---------------------------------------------------------------------
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text,
  role public.user_role not null default 'member',
  created_at timestamptz not null default now()
);

create table public.agent_settings (
  owner_id uuid primary key references public.profiles(id) on delete cascade,
  agent_paused boolean not null default false,
  provider text not null default 'openai' check (provider in ('openai','anthropic','openai_compatible')),
  model text not null default 'gpt-4o-mini',
  embedding_model text not null default 'text-embedding-3-small',
  monthly_budget_usd numeric(10,2) not null default 20 check (monthly_budget_usd >= 0),
  per_task_budget_usd numeric(10,2) not null default 2 check (per_task_budget_usd >= 0),
  max_concurrent_tasks int not null default 2 check (max_concurrent_tasks between 1 and 20),
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- Proyectos
-- ---------------------------------------------------------------------
create table public.projects (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 120),
  slug text not null check (slug ~ '^[a-z0-9][a-z0-9-]{0,62}$'),
  description text not null default '',
  status text not null default 'active' check (status in ('active','paused','archived')),
  github_repo text check (github_repo is null or github_repo ~ '^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$'),
  vercel_project_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (owner_id, slug)
);

-- ---------------------------------------------------------------------
-- Chat
-- ---------------------------------------------------------------------
create table public.conversations (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  project_id uuid references public.projects(id) on delete set null,
  title text not null default 'Nueva conversación',
  created_at timestamptz not null default now()
);

create table public.messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  owner_id uuid not null references public.profiles(id) on delete cascade,
  role text not null check (role in ('user','assistant','system','tool')),
  content text not null,
  task_id uuid,
  created_at timestamptz not null default now()
);
create index messages_conv_idx on public.messages (conversation_id, created_at);

-- ---------------------------------------------------------------------
-- Tareas (cola centralizada)
-- ---------------------------------------------------------------------
create table public.tasks (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  project_id uuid references public.projects(id) on delete cascade,
  parent_id uuid references public.tasks(id) on delete cascade,
  title text not null check (char_length(title) between 1 and 200),
  objective text not null,
  kind text not null default 'plan'
    check (kind in ('plan','design','implement','review','deliver','deploy','research','custom')),
  status public.task_status not null default 'CREATED',
  priority int not null default 50 check (priority between 0 and 100),
  assigned_agent public.agent_role not null default 'project_manager',
  idempotency_key text not null default gen_random_uuid()::text,
  input jsonb not null default '{}'::jsonb,
  result jsonb,
  error text,
  max_budget_usd numeric(10,4) not null default 2 check (max_budget_usd >= 0),
  spent_usd numeric(12,6) not null default 0,
  attempts int not null default 0,
  max_attempts int not null default 3 check (max_attempts between 1 and 10),
  run_after timestamptz not null default now(),
  locked_by text,
  lease_expires_at timestamptz,
  cancel_requested boolean not null default false,
  started_at timestamptz,
  finished_at timestamptz,
  duration_ms bigint,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (owner_id, idempotency_key)
);
create index tasks_claim_idx on public.tasks (status, run_after, priority desc, created_at)
  where status = 'QUEUED';
create index tasks_owner_idx on public.tasks (owner_id, created_at desc);
create index tasks_lease_idx on public.tasks (lease_expires_at) where status in ('RUNNING','TESTING','REVIEW');

create table public.task_events (
  id bigserial primary key,
  task_id uuid not null references public.tasks(id) on delete cascade,
  owner_id uuid not null references public.profiles(id) on delete cascade,
  level text not null default 'info' check (level in ('debug','info','warn','error')),
  agent text,
  message text not null,
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index task_events_task_idx on public.task_events (task_id, id);
create index task_events_owner_level_idx on public.task_events (owner_id, level, created_at desc);

-- ---------------------------------------------------------------------
-- Aprobaciones
-- ---------------------------------------------------------------------
create table public.approvals (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  task_id uuid not null references public.tasks(id) on delete cascade,
  action text not null,
  risk text not null,
  summary text not null,
  payload jsonb not null default '{}'::jsonb,
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  decided_by uuid references public.profiles(id),
  decided_at timestamptz,
  reason text,
  created_at timestamptz not null default now()
);
create unique index approvals_one_pending on public.approvals (task_id, action) where status = 'pending';

-- ---------------------------------------------------------------------
-- Memoria semántica
-- ---------------------------------------------------------------------
create table public.memories (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  project_id uuid references public.projects(id) on delete cascade, -- null = memoria global del usuario
  kind public.memory_kind not null,
  content text not null check (char_length(content) between 1 and 20000),
  metadata jsonb not null default '{}'::jsonb,
  embedding vector(1536),
  content_tsv tsvector generated always as (to_tsvector('simple', content)) stored,
  created_at timestamptz not null default now()
);
create index memories_scope_idx on public.memories (owner_id, project_id, created_at desc);
create index memories_embedding_idx on public.memories using hnsw (embedding vector_cosine_ops);
create index memories_tsv_idx on public.memories using gin (content_tsv);

-- ---------------------------------------------------------------------
-- Consumo de IA, auditoría, worker, despliegues, pruebas, programaciones
-- ---------------------------------------------------------------------
create table public.ai_usage (
  id bigserial primary key,
  owner_id uuid not null references public.profiles(id) on delete cascade,
  project_id uuid references public.projects(id) on delete set null,
  task_id uuid references public.tasks(id) on delete set null,
  provider text not null,
  model text not null,
  purpose text not null default 'chat',
  tokens_in int not null default 0,
  tokens_out int not null default 0,
  cost_usd numeric(12,6) not null default 0,
  latency_ms int,
  status text not null default 'ok' check (status in ('ok','error','blocked')),
  error text,
  created_at timestamptz not null default now()
);
create index ai_usage_owner_idx on public.ai_usage (owner_id, created_at desc);

create table public.audit_log (
  id bigserial primary key,
  owner_id uuid references public.profiles(id) on delete set null,
  actor text not null,
  action text not null,
  target text,
  decision text not null default 'allowed' check (decision in ('allowed','denied','approval_required','approved','rejected')),
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index audit_owner_idx on public.audit_log (owner_id, created_at desc);

create table public.worker_heartbeats (
  worker_id text primary key,
  hostname text not null,
  version text not null default '0.1.0',
  status text not null default 'running' check (status in ('running','draining','stopped')),
  active_tasks int not null default 0,
  started_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);

create table public.deployments (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  project_id uuid references public.projects(id) on delete cascade,
  task_id uuid references public.tasks(id) on delete set null,
  provider text not null default 'vercel',
  environment text not null check (environment in ('preview','production')),
  external_id text,
  url text,
  state text not null default 'QUEUED',
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.test_runs (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  project_id uuid references public.projects(id) on delete cascade,
  task_id uuid references public.tasks(id) on delete set null,
  kind text not null check (kind in ('build','lint','unit','integration','ui','security','typecheck')),
  status text not null check (status in ('passed','failed','error','skipped')),
  mandatory boolean not null default true,
  summary text not null default '',
  output text not null default '',
  duration_ms int,
  created_at timestamptz not null default now()
);

create table public.schedules (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  project_id uuid references public.projects(id) on delete cascade,
  name text not null,
  interval_minutes int not null check (interval_minutes between 5 and 43200),
  task_template jsonb not null,
  enabled boolean not null default true,
  next_run_at timestamptz not null default now(),
  last_run_at timestamptz,
  created_at timestamptz not null default now()
);

create table public.github_installations (
  owner_id uuid primary key references public.profiles(id) on delete cascade,
  installation_id bigint not null,
  account_login text not null,
  created_at timestamptz not null default now()
);

-- =====================================================================
-- Triggers
-- =====================================================================
create or replace function public.touch_updated_at() returns trigger
language plpgsql as $$
begin new.updated_at := now(); return new; end $$;

create trigger projects_touch before update on public.projects for each row execute function public.touch_updated_at();
create trigger tasks_touch before update on public.tasks for each row execute function public.touch_updated_at();
create trigger deployments_touch before update on public.deployments for each row execute function public.touch_updated_at();
create trigger agent_settings_touch before update on public.agent_settings for each row execute function public.touch_updated_at();

-- Máquina de estados de tareas + puerta de calidad (no COMPLETED sin QA aprobado)
create or replace function public.task_transition_guard() returns trigger
language plpgsql as $$
declare
  ok boolean;
begin
  if new.status = old.status then
    return new;
  end if;
  ok := case old.status
    when 'CREATED' then new.status in ('PLANNING','QUEUED','CANCELLED')
    when 'PLANNING' then new.status in ('QUEUED','WAITING_APPROVAL','FAILED','CANCELLED')
    when 'QUEUED' then new.status in ('RUNNING','WAITING_APPROVAL','CANCELLED')
    when 'RUNNING' then new.status in ('TESTING','REVIEW','WAITING_APPROVAL','COMPLETED','FAILED','QUEUED','CANCELLED')
    when 'TESTING' then new.status in ('RUNNING','REVIEW','COMPLETED','FAILED','QUEUED','CANCELLED')
    when 'REVIEW' then new.status in ('COMPLETED','FAILED','QUEUED','WAITING_APPROVAL','CANCELLED')
    when 'WAITING_APPROVAL' then new.status in ('QUEUED','FAILED','CANCELLED')
    when 'FAILED' then new.status in ('QUEUED')
    else false
  end;
  if not ok then
    raise exception 'Transición de estado inválida: % -> %', old.status, new.status
      using errcode = 'check_violation';
  end if;

  if new.status = 'COMPLETED'
     and coalesce((new.input->>'requires_qa')::boolean, false)
     and coalesce((new.result->'qa_report'->>'passed')::boolean, false) is not true then
    raise exception 'No se puede completar la tarea %: el informe QA no está aprobado', new.id
      using errcode = 'check_violation';
  end if;

  if new.status in ('COMPLETED','FAILED','CANCELLED') then
    new.finished_at := now();
    new.locked_by := null;
    new.lease_expires_at := null;
    if new.started_at is not null then
      new.duration_ms := (extract(epoch from (now() - new.started_at)) * 1000)::bigint;
    end if;
  end if;
  return new;
end $$;

create trigger tasks_transition before update of status on public.tasks
  for each row execute function public.task_transition_guard();

-- Auditoría inmutable (append-only)
create or replace function public.audit_immutable() returns trigger
language plpgsql as $$
begin
  raise exception 'audit_log es inmutable' using errcode = 'insufficient_privilege';
end $$;
create trigger audit_no_update before update or delete on public.audit_log
  for each row execute function public.audit_immutable();
create trigger audit_no_truncate before truncate on public.audit_log
  for each statement execute function public.audit_immutable();

-- Alta de usuarios: perfil + configuración. El primer usuario es 'owner'.
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  first_user boolean;
begin
  select not exists (select 1 from public.profiles) into first_user;
  insert into public.profiles (id, display_name, role)
    values (new.id, split_part(coalesce(new.email, ''), '@', 1),
            case when first_user then 'owner'::public.user_role else 'member'::public.user_role end);
  insert into public.agent_settings (owner_id) values (new.id);
  return new;
end $$;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- =====================================================================
-- Funciones de cola (uso exclusivo del worker: service_role)
-- =====================================================================

-- Reclama hasta p_limit tareas respetando pausa y concurrencia por usuario.
create or replace function public.claim_tasks(p_worker text, p_limit int, p_lease_seconds int default 120)
returns setof public.tasks
language plpgsql security definer set search_path = public as $$
declare
  cand public.tasks;
  running_count int;
  max_conc int;
  paused boolean;
  claimed int := 0;
begin
  for cand in
    select t.* from public.tasks t
     where t.status = 'QUEUED' and t.run_after <= now() and not t.cancel_requested
     order by t.priority desc, t.created_at
     for update skip locked
     limit greatest(p_limit, 1) * 10
  loop
    exit when claimed >= p_limit;
    -- serializa la decisión de concurrencia por usuario entre workers
    perform pg_advisory_xact_lock(hashtextextended(cand.owner_id::text, 42));
    select s.max_concurrent_tasks, s.agent_paused into max_conc, paused
      from public.agent_settings s where s.owner_id = cand.owner_id;
    if coalesce(paused, false) then continue; end if;
    select count(*) into running_count from public.tasks
      where owner_id = cand.owner_id and status in ('RUNNING','TESTING','REVIEW');
    if running_count >= coalesce(max_conc, 1) then continue; end if;

    update public.tasks
       set status = 'RUNNING', locked_by = p_worker,
           lease_expires_at = now() + make_interval(secs => p_lease_seconds),
           attempts = attempts + 1,
           started_at = coalesce(started_at, now())
     where id = cand.id
     returning * into cand;
    insert into public.task_events (task_id, owner_id, message, data)
      values (cand.id, cand.owner_id, 'Tarea reclamada por el worker',
              jsonb_build_object('worker', p_worker, 'attempt', cand.attempts));
    claimed := claimed + 1;
    return next cand;
  end loop;
end $$;

-- Extiende el lease. Devuelve false si la tarea ya no pertenece al worker o se pidió cancelar.
create or replace function public.heartbeat_task(p_task uuid, p_worker text, p_lease_seconds int default 120)
returns boolean
language plpgsql security definer set search_path = public as $$
declare
  cancel boolean;
begin
  update public.tasks
     set lease_expires_at = now() + make_interval(secs => p_lease_seconds)
   where id = p_task and locked_by = p_worker and status in ('RUNNING','TESTING','REVIEW')
   returning cancel_requested into cancel;
  if not found then return false; end if;
  return not cancel;
end $$;

-- Cambia de fase dentro de la ejecución (RUNNING/TESTING/REVIEW) manteniendo el lease.
create or replace function public.set_task_phase(p_task uuid, p_worker text, p_status public.task_status)
returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if p_status not in ('RUNNING','TESTING','REVIEW') then
    raise exception 'Fase inválida %', p_status;
  end if;
  update public.tasks set status = p_status
   where id = p_task and locked_by = p_worker and status in ('RUNNING','TESTING','REVIEW');
  return found;
end $$;

-- Finaliza una tarea. Si falla y quedan intentos, reprograma con backoff exponencial.
create or replace function public.finish_task(
  p_task uuid, p_worker text, p_status public.task_status,
  p_result jsonb default null, p_error text default null, p_retryable boolean default true)
returns public.task_status
language plpgsql security definer set search_path = public as $$
declare
  t public.tasks;
  final_status public.task_status := p_status;
begin
  select * into t from public.tasks where id = p_task for update;
  if not found or t.locked_by is distinct from p_worker then
    raise exception 'La tarea % no pertenece al worker %', p_task, p_worker using errcode = 'P0002';
  end if;
  if p_status not in ('COMPLETED','FAILED','CANCELLED','WAITING_APPROVAL') then
    raise exception 'Estado final inválido %', p_status;
  end if;

  if p_status = 'FAILED' and p_retryable and t.attempts < t.max_attempts and not t.cancel_requested then
    final_status := 'QUEUED';
    update public.tasks set status = 'QUEUED', error = p_error, result = coalesce(p_result, result),
           locked_by = null, lease_expires_at = null,
           run_after = now() + make_interval(secs => least(3600, (power(2, t.attempts) * 15)::int))
     where id = p_task;
  elsif p_status = 'WAITING_APPROVAL' then
    update public.tasks set status = 'WAITING_APPROVAL', result = coalesce(p_result, result),
           locked_by = null, lease_expires_at = null
     where id = p_task;
  else
    update public.tasks set status = p_status, result = coalesce(p_result, result), error = p_error
     where id = p_task;
  end if;

  insert into public.task_events (task_id, owner_id, level, message, data)
    values (p_task, t.owner_id,
            case when final_status in ('FAILED') then 'error' when final_status = 'QUEUED' then 'warn' else 'info' end,
            case when final_status = 'QUEUED' then 'Fallo; reintento programado' else 'Tarea finalizada: ' || final_status end,
            jsonb_build_object('status', final_status, 'error', p_error, 'attempt', t.attempts));
  return final_status;
end $$;

-- Recupera tareas cuyo worker murió (lease expirado).
create or replace function public.recover_expired_leases()
returns int
language plpgsql security definer set search_path = public as $$
declare
  t public.tasks;
  n int := 0;
begin
  for t in
    select * from public.tasks
     where status in ('RUNNING','TESTING','REVIEW') and lease_expires_at < now()
     for update skip locked
  loop
    if t.cancel_requested then
      update public.tasks set status = 'CANCELLED' where id = t.id;
    elsif t.attempts < t.max_attempts then
      update public.tasks set status = 'QUEUED', locked_by = null, lease_expires_at = null,
             run_after = now() + interval '10 seconds'
       where id = t.id;
    else
      update public.tasks set status = 'FAILED', error = 'Lease expirado y sin intentos restantes' where id = t.id;
    end if;
    insert into public.task_events (task_id, owner_id, level, message, data)
      values (t.id, t.owner_id, 'warn', 'Tarea interrumpida recuperada',
              jsonb_build_object('previous_worker', t.locked_by, 'attempts', t.attempts));
    n := n + 1;
  end loop;
  return n;
end $$;

create or replace function public.worker_heartbeat(p_worker text, p_hostname text, p_version text, p_active int, p_status text default 'running')
returns void
language sql security definer set search_path = public as $$
  insert into public.worker_heartbeats (worker_id, hostname, version, active_tasks, status, last_seen_at)
  values (p_worker, p_hostname, p_version, p_active, p_status, now())
  on conflict (worker_id) do update
    set hostname = excluded.hostname, version = excluded.version,
        active_tasks = excluded.active_tasks, status = excluded.status, last_seen_at = now();
$$;

-- Gasto del mes en curso (para límites de consumo)
create or replace function public.month_spend(p_owner uuid)
returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce(sum(cost_usd), 0) from public.ai_usage
   where owner_id = p_owner and created_at >= date_trunc('month', now());
$$;

-- Registra consumo de IA y lo imputa a la tarea.
create or replace function public.record_ai_usage(
  p_owner uuid, p_project uuid, p_task uuid, p_provider text, p_model text, p_purpose text,
  p_in int, p_out int, p_cost numeric, p_latency int, p_status text, p_error text)
returns void
language plpgsql security definer set search_path = public as $$
begin
  insert into public.ai_usage (owner_id, project_id, task_id, provider, model, purpose,
                               tokens_in, tokens_out, cost_usd, latency_ms, status, error)
  values (p_owner, p_project, p_task, p_provider, p_model, p_purpose, p_in, p_out, p_cost, p_latency, p_status, p_error);
  if p_task is not null then
    update public.tasks set spent_usd = spent_usd + p_cost where id = p_task;
  end if;
end $$;

-- Encola programaciones vencidas (idempotente por ventana).
create or replace function public.enqueue_due_schedules()
returns int
language plpgsql security definer set search_path = public as $$
declare
  s public.schedules;
  n int := 0;
  key text;
begin
  for s in select * from public.schedules where enabled and next_run_at <= now() for update skip locked loop
    key := 'schedule:' || s.id || ':' || to_char(s.next_run_at at time zone 'UTC', 'YYYYMMDDHH24MI');
    insert into public.tasks (owner_id, project_id, title, objective, kind, status, priority, assigned_agent, idempotency_key, input)
    values (s.owner_id, s.project_id,
            coalesce(s.task_template->>'title', s.name),
            coalesce(s.task_template->>'objective', s.name),
            coalesce(s.task_template->>'kind', 'custom'),
            'QUEUED',
            coalesce((s.task_template->>'priority')::int, 40),
            coalesce((s.task_template->>'assigned_agent')::public.agent_role, 'project_manager'),
            key,
            coalesce(s.task_template->'input', '{}'::jsonb))
    on conflict (owner_id, idempotency_key) do nothing;
    update public.schedules set last_run_at = now(),
           next_run_at = greatest(now(), s.next_run_at) + make_interval(mins => s.interval_minutes)
     where id = s.id;
    n := n + 1;
  end loop;
  return n;
end $$;

-- =====================================================================
-- Funciones para usuarios autenticados (comprueban auth.uid())
-- =====================================================================

create or replace function public.log_audit(p_action text, p_target text, p_decision text, p_details jsonb)
returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'No autenticado' using errcode = '28000'; end if;
  insert into public.audit_log (owner_id, actor, action, target, decision, details)
  values (auth.uid(), 'user:' || auth.uid(), p_action, p_target, p_decision, coalesce(p_details, '{}'::jsonb));
end $$;

create or replace function public.request_task_cancel(p_task uuid)
returns public.task_status
language plpgsql security definer set search_path = public as $$
declare
  t public.tasks;
begin
  select * into t from public.tasks where id = p_task and owner_id = auth.uid() for update;
  if not found then raise exception 'Tarea no encontrada' using errcode = 'P0002'; end if;
  if t.status in ('CREATED','PLANNING','QUEUED','WAITING_APPROVAL') then
    update public.tasks set status = 'CANCELLED', cancel_requested = true where id = p_task;
    update public.approvals set status = 'rejected', decided_at = now(), decided_by = auth.uid(), reason = 'Tarea cancelada'
     where task_id = p_task and status = 'pending';
  elsif t.status in ('RUNNING','TESTING','REVIEW') then
    update public.tasks set cancel_requested = true where id = p_task;
  else
    return t.status;
  end if;
  insert into public.task_events (task_id, owner_id, level, message) values (p_task, t.owner_id, 'warn', 'Cancelación solicitada por el administrador');
  insert into public.audit_log (owner_id, actor, action, target, decision)
    values (auth.uid(), 'user:' || auth.uid(), 'task.cancel', p_task::text, 'allowed');
  select status into t.status from public.tasks where id = p_task;
  return t.status;
end $$;

create or replace function public.retry_task(p_task uuid)
returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.tasks set status = 'QUEUED', attempts = 0, error = null, run_after = now(), cancel_requested = false
   where id = p_task and owner_id = auth.uid() and status = 'FAILED';
  if not found then raise exception 'Solo se pueden reintentar tareas FAILED propias' using errcode = 'P0002'; end if;
  insert into public.audit_log (owner_id, actor, action, target) values (auth.uid(), 'user:' || auth.uid(), 'task.retry', p_task::text);
end $$;

-- Decide una aprobación. Solo roles owner/admin pueden aprobar.
create or replace function public.decide_approval(p_approval uuid, p_approve boolean, p_reason text default null)
returns void
language plpgsql security definer set search_path = public as $$
declare
  a public.approvals;
  r public.user_role;
begin
  select role into r from public.profiles where id = auth.uid();
  if r is null or r not in ('owner','admin') then
    raise exception 'Permisos insuficientes para aprobar' using errcode = '42501';
  end if;
  select * into a from public.approvals where id = p_approval and owner_id = auth.uid() and status = 'pending' for update;
  if not found then raise exception 'Aprobación no encontrada o ya decidida' using errcode = 'P0002'; end if;

  update public.approvals
     set status = case when p_approve then 'approved' else 'rejected' end,
         decided_by = auth.uid(), decided_at = now(), reason = p_reason
   where id = p_approval;

  if p_approve then
    update public.tasks
       set status = 'QUEUED', run_after = now(),
           input = jsonb_set(input, '{approved_actions}',
                             coalesce(input->'approved_actions', '[]'::jsonb) || to_jsonb(a.action || ':' || a.id::text))
     where id = a.task_id and status = 'WAITING_APPROVAL';
  else
    update public.tasks set status = 'CANCELLED', error = 'Acción rechazada: ' || a.action
     where id = a.task_id and status = 'WAITING_APPROVAL';
  end if;

  insert into public.audit_log (owner_id, actor, action, target, decision, details)
  values (auth.uid(), 'user:' || auth.uid(), 'approval.decide', a.action,
          case when p_approve then 'approved' else 'rejected' end,
          jsonb_build_object('approval_id', a.id, 'task_id', a.task_id, 'reason', p_reason));
end $$;

-- Búsqueda de memoria. SECURITY INVOKER: con usuarios aplica RLS; el worker
-- (service_role) debe pasar p_owner y el filtro se aplica igualmente.
create or replace function public.match_memories(
  p_owner uuid, p_project uuid, p_query_embedding vector(1536), p_query_text text,
  p_k int default 8, p_include_global boolean default true)
returns table (id uuid, project_id uuid, kind public.memory_kind, content text, metadata jsonb, score double precision, created_at timestamptz)
language sql stable security invoker set search_path = public, extensions as $$
  select m.id, m.project_id, m.kind, m.content, m.metadata,
         case when p_query_embedding is not null and m.embedding is not null
              then 1 - (m.embedding <=> p_query_embedding)
              else ts_rank(m.content_tsv, plainto_tsquery('simple', coalesce(p_query_text, '')))
         end as score,
         m.created_at
    from public.memories m
   where m.owner_id = p_owner
     and ( (p_project is not null and m.project_id = p_project)
        or (p_include_global and m.project_id is null) )
     and ( p_query_embedding is not null
        or coalesce(p_query_text, '') = ''
        or m.content_tsv @@ plainto_tsquery('simple', p_query_text) )
   order by score desc nulls last, m.created_at desc
   limit least(greatest(p_k, 1), 50);
$$;

-- =====================================================================
-- RLS
-- =====================================================================
alter table public.profiles enable row level security;
alter table public.agent_settings enable row level security;
alter table public.projects enable row level security;
alter table public.conversations enable row level security;
alter table public.messages enable row level security;
alter table public.tasks enable row level security;
alter table public.task_events enable row level security;
alter table public.approvals enable row level security;
alter table public.memories enable row level security;
alter table public.ai_usage enable row level security;
alter table public.audit_log enable row level security;
alter table public.worker_heartbeats enable row level security;
alter table public.deployments enable row level security;
alter table public.test_runs enable row level security;
alter table public.schedules enable row level security;
alter table public.github_installations enable row level security;

create policy profiles_self_select on public.profiles for select to authenticated using (id = auth.uid());
create policy profiles_self_update on public.profiles for update to authenticated using (id = auth.uid()) with check (id = auth.uid());

create policy settings_select on public.agent_settings for select to authenticated using (owner_id = auth.uid());
create policy settings_update on public.agent_settings for update to authenticated using (owner_id = auth.uid()) with check (owner_id = auth.uid());

create policy projects_select on public.projects for select to authenticated using (owner_id = auth.uid());
create policy projects_insert on public.projects for insert to authenticated with check (owner_id = auth.uid());
create policy projects_update on public.projects for update to authenticated using (owner_id = auth.uid()) with check (owner_id = auth.uid());
-- Sin política DELETE: los proyectos se archivan, nunca se borran desde la app.

create policy conv_all on public.conversations for all to authenticated using (owner_id = auth.uid()) with check (owner_id = auth.uid());
create policy msg_select on public.messages for select to authenticated using (owner_id = auth.uid());
create policy msg_insert on public.messages for insert to authenticated with check (
  owner_id = auth.uid() and role = 'user'
  and exists (select 1 from public.conversations c where c.id = conversation_id and c.owner_id = auth.uid()));

create policy tasks_select on public.tasks for select to authenticated using (owner_id = auth.uid());
create policy tasks_insert on public.tasks for insert to authenticated with check (
  owner_id = auth.uid() and status in ('CREATED','QUEUED') and attempts = 0 and locked_by is null
  and spent_usd = 0 and result is null
  and (project_id is null or exists (select 1 from public.projects p where p.id = project_id and p.owner_id = auth.uid())));
-- Sin UPDATE/DELETE directo: se usan request_task_cancel / retry_task / decide_approval.

create policy events_select on public.task_events for select to authenticated using (owner_id = auth.uid());
create policy approvals_select on public.approvals for select to authenticated using (owner_id = auth.uid());

create policy memories_select on public.memories for select to authenticated using (owner_id = auth.uid());
create policy memories_insert on public.memories for insert to authenticated with check (
  owner_id = auth.uid()
  and (project_id is null or exists (select 1 from public.projects p where p.id = project_id and p.owner_id = auth.uid())));
create policy memories_delete on public.memories for delete to authenticated using (owner_id = auth.uid());

create policy usage_select on public.ai_usage for select to authenticated using (owner_id = auth.uid());
create policy audit_select on public.audit_log for select to authenticated using (owner_id = auth.uid());
create policy heartbeats_select on public.worker_heartbeats for select to authenticated using (true);
create policy deployments_select on public.deployments for select to authenticated using (owner_id = auth.uid());
create policy tests_select on public.test_runs for select to authenticated using (owner_id = auth.uid());
create policy schedules_all on public.schedules for all to authenticated using (owner_id = auth.uid()) with check (
  owner_id = auth.uid()
  and (project_id is null or exists (select 1 from public.projects p where p.id = project_id and p.owner_id = auth.uid())));
create policy gh_select on public.github_installations for select to authenticated using (owner_id = auth.uid());

-- =====================================================================
-- Privilegios
-- =====================================================================
-- Solo las tablas y funciones de TOTORA AI (no tocar otros objetos del esquema)
do $$
declare r record;
begin
  for r in select c.oid::regclass as t from pg_class c join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'public' and c.relkind = 'r' and c.relname in (
             'profiles','agent_settings','projects','conversations','messages','tasks','task_events','approvals',
             'memories','ai_usage','audit_log','worker_heartbeats','deployments','test_runs','schedules','github_installations')
  loop
    execute format('revoke all on %s from anon', r.t);
  end loop;
  for r in select p.oid::regprocedure as f from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname in (
             'touch_updated_at','task_transition_guard','audit_immutable','handle_new_user','claim_tasks','heartbeat_task',
             'set_task_phase','finish_task','recover_expired_leases','worker_heartbeat','month_spend','record_ai_usage',
             'enqueue_due_schedules','log_audit','request_task_cancel','retry_task','decide_approval','match_memories')
  loop
    execute format('revoke all on function %s from anon, public', r.f);
  end loop;
end $$;

-- El rol del perfil no lo puede cambiar el propio usuario.
revoke update on public.profiles from authenticated;
grant update (display_name) on public.profiles to authenticated;
-- La auditoría solo se escribe mediante funciones.
revoke insert, update, delete, truncate on public.audit_log from authenticated;
revoke insert, update, delete on public.tasks from authenticated;
grant insert on public.tasks to authenticated;
revoke update on public.agent_settings from authenticated;
grant update (agent_paused, provider, model, embedding_model, monthly_budget_usd, per_task_budget_usd, max_concurrent_tasks)
  on public.agent_settings to authenticated;

grant execute on function public.log_audit(text, text, text, jsonb) to authenticated;
grant execute on function public.request_task_cancel(uuid) to authenticated;
grant execute on function public.retry_task(uuid) to authenticated;
grant execute on function public.decide_approval(uuid, boolean, text) to authenticated;
grant execute on function public.match_memories(uuid, uuid, vector, text, int, boolean) to authenticated, service_role;
grant execute on function public.month_spend(uuid) to service_role;

grant execute on function public.claim_tasks(text, int, int) to service_role;
grant execute on function public.heartbeat_task(uuid, text, int) to service_role;
grant execute on function public.set_task_phase(uuid, text, public.task_status) to service_role;
grant execute on function public.finish_task(uuid, text, public.task_status, jsonb, text, boolean) to service_role;
grant execute on function public.recover_expired_leases() to service_role;
grant execute on function public.worker_heartbeat(text, text, text, int, text) to service_role;
grant execute on function public.record_ai_usage(uuid, uuid, uuid, text, text, text, int, int, numeric, int, text, text) to service_role;
grant execute on function public.enqueue_due_schedules() to service_role;

-- Realtime: progreso de tareas en vivo (solo si existe la publicación de Supabase)
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.tasks, public.task_events, public.worker_heartbeats;
  end if;
end $$;
