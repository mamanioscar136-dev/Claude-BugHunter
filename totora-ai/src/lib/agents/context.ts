import type { Db } from "../db";
import { callModel, parseJsonResponse, type ProviderFactory } from "../ai/gateway";
import type { ChatMessage } from "../ai/types";
import { decide, type Action } from "../security/policy";
import { redact, redactJson } from "../security/redact";
import type { AgentRole, TaskKind, TaskStatus } from "../tasks/states";
import { AGENT_PROMPTS } from "./prompts";
import type { Embedder } from "../memory";

export interface TaskRow {
  id: string;
  owner_id: string;
  project_id: string | null;
  parent_id: string | null;
  title: string;
  objective: string;
  kind: TaskKind;
  status: TaskStatus;
  priority: number;
  assigned_agent: AgentRole;
  input: Record<string, unknown> & { approved_actions?: string[]; requires_qa?: boolean };
  result: Record<string, unknown> | null;
  attempts: number;
  max_attempts: number;
  max_budget_usd: string;
}

export class WaitingApproval extends Error {
  constructor(readonly action: string) {
    super(`Esperando aprobación para ${action}`);
    this.name = "WaitingApproval";
  }
}

export class NonRetryableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NonRetryableError";
  }
}

export class TaskCancelled extends Error {
  constructor() {
    super("Tarea cancelada por el administrador");
    this.name = "TaskCancelled";
  }
}

export interface Services {
  db: Db;
  providers?: ProviderFactory;
  embedder?: Embedder;
  sandboxEnabled: boolean;
  github?: import("./tools").GitHubToolFactory;
  vercel?: import("./tools").VercelToolFactory;
  runner?: typeof import("../sandbox").runInSandbox;
}

export class TaskContext {
  constructor(
    readonly task: TaskRow,
    readonly workerId: string,
    readonly services: Services,
    readonly signal: AbortSignal,
  ) {}

  get db() {
    return this.services.db;
  }

  ensureNotCancelled() {
    if (this.signal.aborted) throw new TaskCancelled();
  }

  async log(message: string, data: Record<string, unknown> = {}, level: "debug" | "info" | "warn" | "error" = "info") {
    await this.db.query(
      "insert into public.task_events (task_id, owner_id, level, agent, message, data) values ($1,$2,$3,$4,$5,$6)",
      [this.task.id, this.task.owner_id, level, this.task.assigned_agent, redact(message).slice(0, 2000), redactJson(data)],
    );
  }

  async audit(action: string, target: string | null, decision: string, details: Record<string, unknown> = {}) {
    await this.db.query(
      "insert into public.audit_log (owner_id, actor, action, target, decision, details) values ($1,$2,$3,$4,$5,$6)",
      [this.task.owner_id, `agent:${this.task.assigned_agent}`, action, target, decision, redactJson({ task_id: this.task.id, ...details })],
    );
  }

  async setPhase(status: "RUNNING" | "TESTING" | "REVIEW") {
    const r = await this.db.query("select public.set_task_phase($1,$2,$3) as ok", [this.task.id, this.workerId, status]);
    if (!r.rows[0].ok) throw new TaskCancelled();
  }

  async saveCheckpoint(patch: Record<string, unknown>) {
    const r = await this.db.query(
      "update public.tasks set result = coalesce(result, '{}'::jsonb) || $3::jsonb where id = $1 and locked_by = $2 returning result",
      [this.task.id, this.workerId, JSON.stringify(redactJson(patch))],
    );
    if (r.rowCount) this.task.result = r.rows[0].result;
  }

  /**
   * Aplica la política. allow -> continúa; approval -> crea solicitud y pausa
   * la tarea (WAITING_APPROVAL); deny -> error no reintentable. Todo se audita.
   */
  async authorize(action: Action, target: string, summary: string, payload: Record<string, unknown> = {}) {
    const res = decide(action, { approvedActions: this.task.input.approved_actions ?? [] });
    if (res.decision === "allow") {
      await this.audit(action, target, (this.task.input.approved_actions ?? []).some((a) => a.startsWith(action)) ? "approved" : "allowed");
      return;
    }
    if (res.decision === "deny") {
      await this.audit(action, target, "denied", { reason: res.reason });
      throw new NonRetryableError(res.reason);
    }
    await this.db.query(
      `insert into public.approvals (owner_id, task_id, action, risk, summary, payload)
       values ($1,$2,$3,$4,$5,$6) on conflict (task_id, action) where status = 'pending' do nothing`,
      [this.task.owner_id, this.task.id, action, res.reason, summary.slice(0, 2000), redactJson({ target, ...payload })],
    );
    await this.audit(action, target, "approval_required", { summary });
    await this.log(`Se requiere autorización: ${action} (${target})`, {}, "warn");
    throw new WaitingApproval(action);
  }

  /** Llama al modelo con el prompt del agente asignado y devuelve JSON validado por el llamador. */
  async askAgent<T>(role: AgentRole, userContent: string, opts: { maxTokens?: number; history?: ChatMessage[] } = {}): Promise<T> {
    this.ensureNotCancelled();
    const res = await callModel(
      { db: this.db, ownerId: this.task.owner_id, projectId: this.task.project_id, taskId: this.task.id, purpose: `agent:${role}`, providers: this.services.providers },
      {
        system: AGENT_PROMPTS[role],
        messages: [...(opts.history ?? []), { role: "user", content: userContent }],
        maxTokens: opts.maxTokens ?? 8000,
        json: true,
        signal: this.signal,
      },
    );
    try {
      return parseJsonResponse<T>(res.text);
    } catch {
      throw new Error(`El agente ${role} no devolvió JSON válido`);
    }
  }

  async createChildTask(t: { title: string; objective: string; kind: TaskKind; agent: AgentRole; priority?: number; input?: Record<string, unknown> }) {
    const key = `child:${this.task.id}:${t.kind}:${t.title}`.slice(0, 300);
    const r = await this.db.query(
      `insert into public.tasks (owner_id, project_id, parent_id, title, objective, kind, status, priority, assigned_agent, idempotency_key, input, max_budget_usd)
       values ($1,$2,$3,$4,$5,$6,'CREATED',$7,$8,$9,$10,$11)
       on conflict (owner_id, idempotency_key) do update set updated_at = now()
       returning id`,
      [this.task.owner_id, this.task.project_id, this.task.id, t.title.slice(0, 200), t.objective, t.kind, t.priority ?? this.task.priority,
       t.agent, key, JSON.stringify(t.input ?? {}), this.task.max_budget_usd],
    );
    await this.log(`Subtarea creada (se encolará al completar esta): ${t.title} → ${t.agent}`, { child_id: r.rows[0].id });
    return r.rows[0].id as string;
  }
}
