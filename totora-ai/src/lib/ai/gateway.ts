import type { Db } from "../db";
import { config } from "../config";
import { redact } from "../security/redact";
import { AnthropicProvider } from "./anthropic";
import { OpenAIProvider } from "./openai";
import { costUsd, estimateCost } from "./pricing";
import { AIError, BudgetExceededError, type AIProvider, type ChatRequest, type ChatResponse, type ProviderName } from "./types";

export interface AgentSettings {
  owner_id: string;
  agent_paused: boolean;
  provider: ProviderName;
  model: string;
  embedding_model: string;
  monthly_budget_usd: number;
  per_task_budget_usd: number;
  max_concurrent_tasks: number;
}

export async function loadSettings(db: Db, ownerId: string): Promise<AgentSettings> {
  const r = await db.query("select * from public.agent_settings where owner_id = $1", [ownerId]);
  if (!r.rowCount) throw new Error("Configuración del agente no encontrada");
  const s = r.rows[0];
  return { ...s, monthly_budget_usd: Number(s.monthly_budget_usd), per_task_budget_usd: Number(s.per_task_budget_usd) };
}

export type ProviderFactory = (name: ProviderName) => AIProvider;

/** Crea el proveedor a partir de secretos del backend. Nunca expuesto al cliente. */
export const defaultProviderFactory: ProviderFactory = (name) => {
  switch (name) {
    case "openai":
      return new OpenAIProvider(config.openaiApiKey ?? "", config.openaiBaseUrl);
    case "openai_compatible":
      if (!config.compatibleBaseUrl) throw new AIError("OPENAI_COMPATIBLE_BASE_URL no configurado");
      return new OpenAIProvider(config.compatibleApiKey ?? "", config.compatibleBaseUrl, "openai_compatible");
    case "anthropic":
      return new AnthropicProvider(config.anthropicApiKey ?? "");
  }
};

export interface CallContext {
  db: Db;
  ownerId: string;
  projectId?: string | null;
  taskId?: string | null;
  purpose: string;
  providers?: ProviderFactory;
  /** Sobrescribe el modelo configurado (p.ej. modelos por agente). */
  model?: string;
}

/**
 * Punto único de acceso a modelos: control de presupuesto mensual y por tarea,
 * registro de consumo (ok/error/blocked) y redacción de secretos en los prompts.
 */
export async function callModel(ctx: CallContext, req: Omit<ChatRequest, "model">): Promise<ChatResponse> {
  const settings = await loadSettings(ctx.db, ctx.ownerId);
  const model = ctx.model ?? settings.model;
  const safeReq: ChatRequest = {
    ...req,
    model,
    system: req.system ? redact(req.system) : undefined,
    messages: req.messages.map((m) => ({ ...m, content: redact(m.content) })),
  };
  const inputChars = (safeReq.system?.length ?? 0) + safeReq.messages.reduce((n, m) => n + m.content.length, 0);
  const estimate = estimateCost(model, inputChars, Math.min(safeReq.maxTokens ?? 4096, 4096));

  const spent = Number((await ctx.db.query("select public.month_spend($1) as s", [ctx.ownerId])).rows[0].s);
  let reason: string | null = null;
  if (spent + estimate > settings.monthly_budget_usd) reason = `Presupuesto mensual agotado (${spent.toFixed(4)} / ${settings.monthly_budget_usd} USD)`;
  if (!reason && ctx.taskId) {
    const t = await ctx.db.query("select spent_usd, max_budget_usd from public.tasks where id = $1 and owner_id = $2", [ctx.taskId, ctx.ownerId]);
    if (t.rowCount) {
      const tSpent = Number(t.rows[0].spent_usd);
      const tMax = Number(t.rows[0].max_budget_usd);
      if (tSpent + estimate > tMax) reason = `Presupuesto de la tarea agotado (${tSpent.toFixed(4)} / ${tMax} USD)`;
    }
  }
  if (reason) {
    await record(ctx, settings.provider, model, 0, 0, 0, 0, "blocked", reason);
    throw new BudgetExceededError(reason);
  }

  const provider = (ctx.providers ?? defaultProviderFactory)(settings.provider);
  const started = Date.now();
  try {
    const res = await provider.chat(safeReq);
    const cost = costUsd(model, res.tokensIn, res.tokensOut);
    await record(ctx, res.provider, model, res.tokensIn, res.tokensOut, cost, Date.now() - started, "ok", null);
    return res;
  } catch (e) {
    await record(ctx, settings.provider, model, 0, 0, 0, Date.now() - started, "error", redact((e as Error).message).slice(0, 1000));
    throw e;
  }
}

async function record(
  ctx: CallContext, provider: string, model: string, tin: number, tout: number, cost: number, latency: number,
  status: "ok" | "error" | "blocked", error: string | null,
) {
  await ctx.db.query("select public.record_ai_usage($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)", [
    ctx.ownerId, ctx.projectId ?? null, ctx.taskId ?? null, provider, model, ctx.purpose, tin, tout, cost, latency, status, error,
  ]);
}

/** Extrae y valida JSON de la respuesta de un modelo (tolera bloques ```json). */
export function parseJsonResponse<T = unknown>(text: string): T {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const candidate = (fenced ? fenced[1] : text).trim();
  const start = candidate.search(/[[{]/);
  if (start < 0) throw new AIError("La respuesta del modelo no contiene JSON");
  const open = candidate[start];
  const end = candidate.lastIndexOf(open === "{" ? "}" : "]");
  return JSON.parse(candidate.slice(start, end + 1)) as T;
}
