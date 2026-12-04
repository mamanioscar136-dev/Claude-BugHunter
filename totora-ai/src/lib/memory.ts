import type { Db } from "./db";
import { config } from "./config";
import { OpenAIProvider } from "./ai/openai";
import type { AIProvider } from "./ai/types";
import { costUsd } from "./ai/pricing";
import { redact } from "./security/redact";

export const MEMORY_KINDS = ["conversation", "decision", "architecture", "technology", "error", "solution", "task", "preference"] as const;
export type MemoryKind = (typeof MEMORY_KINDS)[number];

export interface MemoryRecord {
  id: string;
  project_id: string | null;
  kind: MemoryKind;
  content: string;
  metadata: Record<string, unknown>;
  score: number | null;
  created_at: string;
}

export type Embedder = (text: string) => Promise<{ vector: number[]; tokens: number; model: string } | null>;

/** Embeddings con OpenAI si hay clave; si no, null y la búsqueda usa texto completo (tsvector). */
export function defaultEmbedder(provider?: AIProvider, model = "text-embedding-3-small"): Embedder {
  return async (text) => {
    const p = provider ?? (config.openaiApiKey ? new OpenAIProvider(config.openaiApiKey, config.openaiBaseUrl) : null);
    if (!p?.embed) return null;
    const r = await p.embed([text.slice(0, 8000)], model);
    return { vector: r.vectors[0], tokens: r.tokens, model: r.model };
  };
}

const toPgVector = (v: number[]) => `[${v.join(",")}]`;

export interface MemoryScope {
  ownerId: string;
  projectId: string | null;
}

export async function storeMemory(
  db: Db, scope: MemoryScope, kind: MemoryKind, content: string,
  metadata: Record<string, unknown> = {}, embed: Embedder = defaultEmbedder(),
): Promise<string> {
  const clean = redact(content).slice(0, 20000);
  let vec: string | null = null;
  try {
    const e = await embed(clean);
    if (e) {
      if (e.vector.length !== 1536) throw new Error(`Dimensión de embedding no soportada: ${e.vector.length}`);
      vec = toPgVector(e.vector);
      await db.query("select public.record_ai_usage($1,$2,null,'openai',$3,'embedding',$4,0,$5,null,'ok',null)", [
        scope.ownerId, scope.projectId, e.model, e.tokens, costUsd(e.model, e.tokens, 0),
      ]).catch(() => {}); // en contexto de usuario (RLS) no hay permiso: el consumo lo registra el worker
    }
  } catch (err) {
    metadata = { ...metadata, embedding_error: (err as Error).message.slice(0, 200) };
  }
  const r = await db.query(
    `insert into public.memories (owner_id, project_id, kind, content, metadata, embedding)
     values ($1, $2, $3, $4, $5, $6::vector) returning id`,
    [scope.ownerId, scope.projectId, kind, clean, metadata, vec],
  );
  return r.rows[0].id;
}

/**
 * Recuperación contextual. Aislamiento estricto: solo memorias del mismo
 * usuario y del proyecto indicado (+ globales del usuario si includeGlobal).
 */
export async function recallMemories(
  db: Db, scope: MemoryScope, query: string, k = 8, includeGlobal = true, embed: Embedder = defaultEmbedder(),
): Promise<MemoryRecord[]> {
  let vec: string | null = null;
  try {
    const e = query.trim() ? await embed(query) : null;
    if (e && e.vector.length === 1536) vec = toPgVector(e.vector);
  } catch {
    vec = null;
  }
  const r = await db.query(
    "select * from public.match_memories($1, $2, $3::vector, $4, $5, $6)",
    [scope.ownerId, scope.projectId, vec, query, k, includeGlobal],
  );
  return r.rows.map((row) => ({ ...row, score: row.score === null ? null : Number(row.score) }));
}

export function formatMemoriesForPrompt(mems: MemoryRecord[]): string {
  if (!mems.length) return "(sin memorias relevantes)";
  return mems.map((m) => `- [${m.kind}${m.project_id ? "" : ", global"}] ${m.content.slice(0, 1500)}`).join("\n");
}
