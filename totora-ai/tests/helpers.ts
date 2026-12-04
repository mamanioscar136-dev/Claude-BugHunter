import { Pool } from "pg";
import type { AIProvider, ChatRequest, ChatResponse } from "../src/lib/ai/types";

export const skipDb = () => process.env.TOTORA_SKIP_DB === "1";

let pool: Pool | null = null;
export function testPool(): Pool {
  if (!pool) {
    pool = new Pool({ connectionString: process.env.DATABASE_URL ?? "postgres://postgres:postgres@localhost:5432/totora_test", max: 10 });
    globalThis.__totoraPool = pool;
  }
  return pool;
}

export async function createUser(role: "owner" | "admin" | "member" = "owner"): Promise<string> {
  const p = testPool();
  const r = await p.query("insert into auth.users (email) values ($1) returning id", [`u-${Math.random().toString(36).slice(2)}@test.local`]);
  const id = r.rows[0].id as string;
  await p.query("update public.profiles set role = $2 where id = $1", [id, role]);
  return id;
}

export async function createProject(ownerId: string, extra: Partial<{ github_repo: string; vercel_project_id: string }> = {}) {
  const slug = `p-${Math.random().toString(36).slice(2, 10)}`;
  const r = await testPool().query(
    "insert into public.projects (owner_id, name, slug, github_repo, vercel_project_id) values ($1,$2,$3,$4,$5) returning id",
    [ownerId, `Proyecto ${slug}`, slug, extra.github_repo ?? null, extra.vercel_project_id ?? null],
  );
  return r.rows[0].id as string;
}

/** Doble de pruebas de un proveedor de IA: devuelve respuestas programadas. */
export class ScriptedProvider implements AIProvider {
  readonly name = "openai" as const;
  calls: ChatRequest[] = [];
  constructor(private readonly responder: (req: ChatRequest, n: number) => string) {}
  async chat(req: ChatRequest): Promise<ChatResponse> {
    this.calls.push(req);
    return { text: this.responder(req, this.calls.length), tokensIn: 1000, tokensOut: 500, model: req.model, provider: "openai" };
  }
}

/** Embedder determinista de 1536 dimensiones basado en palabras (para pruebas de pgvector). */
export async function fakeEmbed(text: string) {
  const v = new Array(1536).fill(0);
  for (const w of text.toLowerCase().split(/\W+/).filter(Boolean)) {
    let h = 0;
    for (const ch of w) h = (h * 31 + ch.charCodeAt(0)) % 1536;
    v[h] += 1;
  }
  const n = Math.sqrt(v.reduce((a, b) => a + b * b, 0)) || 1;
  return { vector: v.map((x) => x / n), tokens: 10, model: "test-embedding" };
}
