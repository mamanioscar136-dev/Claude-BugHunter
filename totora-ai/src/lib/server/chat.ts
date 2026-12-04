import { getPool, withUser, type Db } from "../db";
import { callModel, type ProviderFactory } from "../ai/gateway";
import { formatMemoriesForPrompt, recallMemories, storeMemory, type Embedder } from "../memory";
import { UNTRUSTED_POLICY_PROMPT } from "../security/injection";
import type { Pool } from "pg";

export interface ChatInput {
  conversation_id?: string | null;
  project_id?: string | null;
  message: string;
  mode: "chat" | "task";
}

export interface ChatDeps {
  pool?: Pool;
  providers?: ProviderFactory;
  embedder?: Embedder;
}

const SYSTEM = `Eres TOTORA AI, un agente autónomo de desarrollo de software. Respondes en español, de forma clara y concreta.
Puedes explicar el estado de proyectos y tareas, proponer planes y aclarar requisitos.
Para ejecutar trabajo real (programar, probar, desplegar) el administrador debe enviar la instrucción como TAREA
(botón "Enviar como tarea"); no afirmes haber ejecutado código, pruebas o despliegues que no aparezcan en el contexto.
${UNTRUSTED_POLICY_PROMPT}`;

/**
 * Chat con historial persistente. Las escrituras del usuario pasan por RLS;
 * la respuesta del asistente y el consumo se registran con el pool de servicio
 * filtrando siempre por el propietario autenticado.
 */
export async function handleChat(userId: string, input: ChatInput, deps: ChatDeps = {}) {
  const pool = deps.pool ?? getPool();
  const { conversationId, taskId } = await withUser(userId, async (db) => {
    let convId = input.conversation_id ?? null;
    if (convId) {
      const c = await db.query("select id, project_id from public.conversations where id = $1", [convId]);
      if (!c.rowCount) throw new Error("Conversación no encontrada");
    } else {
      const c = await db.query("insert into public.conversations (owner_id, project_id, title) values (auth.uid(), $1, $2) returning id", [
        input.project_id ?? null, input.message.slice(0, 80),
      ]);
      convId = c.rows[0].id as string;
    }
    let tId: string | null = null;
    if (input.mode === "task") {
      const s = await db.query("select per_task_budget_usd from public.agent_settings where owner_id = auth.uid()");
      const t = await db.query(
        `insert into public.tasks (owner_id, project_id, title, objective, kind, status, assigned_agent, max_budget_usd, idempotency_key)
         values (auth.uid(), $1, $2, $3, 'plan', 'QUEUED', 'project_manager', $4, $5) returning id`,
        [input.project_id ?? null, input.message.split("\n")[0].slice(0, 120), input.message, s.rows[0]?.per_task_budget_usd ?? 2, `chat:${convId}:${Date.now()}`],
      );
      tId = t.rows[0].id;
      await db.query("select public.log_audit('task.create', $1, 'allowed', $2)", [tId, JSON.stringify({ source: "chat" })]);
    }
    await db.query("insert into public.messages (conversation_id, owner_id, role, content, task_id) values ($1, auth.uid(), 'user', $2, $3)", [convId, input.message, tId]);
    return { conversationId: convId!, taskId: tId };
  });

  const projectId = input.project_id ?? (await pool.query("select project_id from public.conversations where id = $1 and owner_id = $2", [conversationId, userId])).rows[0]?.project_id ?? null;
  const db: Db = pool;
  let reply: string;
  if (taskId) {
    reply = `He creado la tarea y la he puesto en cola. El Project Manager analizará los requisitos y coordinará al resto de agentes. Puedes seguir el progreso en /tareas/${taskId}.`;
  } else {
    if (/^\s*recuerda( que)?\b/i.test(input.message)) {
      await storeMemory(db, { ownerId: userId, projectId }, "preference", input.message.replace(/^\s*recuerda( que)?\s*/i, ""), { source: "chat" }, deps.embedder);
    }
    const mems = await recallMemories(db, { ownerId: userId, projectId }, input.message, 6, true, deps.embedder);
    const history = (
      await pool.query(
        "select role, content from public.messages where conversation_id = $1 and owner_id = $2 and role in ('user','assistant') order by created_at desc limit 20",
        [conversationId, userId],
      )
    ).rows.reverse() as { role: "user" | "assistant"; content: string }[];
    const res = await callModel(
      { db, ownerId: userId, projectId, purpose: "chat", providers: deps.providers },
      { system: `${SYSTEM}\n\nMemoria relevante del administrador:\n${formatMemoriesForPrompt(mems)}`, messages: history, maxTokens: 4000 },
    );
    reply = res.text;
  }
  await pool.query("insert into public.messages (conversation_id, owner_id, role, content, task_id) values ($1, $2, 'assistant', $3, $4)", [conversationId, userId, reply, taskId]);
  return { conversation_id: conversationId, reply, task_id: taskId };
}
