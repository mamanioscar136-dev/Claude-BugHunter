import type { Db } from "../db";
import { BudgetExceededError } from "../ai/types";
import { redact } from "../security/redact";
import { NonRetryableError, TaskCancelled, TaskContext, WaitingApproval, type Services, type TaskRow } from "./context";
import { HANDLERS } from "./handlers";

export interface RunOutcome {
  status: string;
  error?: string;
}

/**
 * Ejecuta una tarea reclamada: heartbeat del lease, cancelación cooperativa,
 * aprobaciones, reintentos (vía finish_task) y encadenado de subtareas.
 */
export async function executeTask(task: TaskRow, workerId: string, services: Services, leaseSeconds = 120): Promise<RunOutcome> {
  const db: Db = services.db;
  const abort = new AbortController();
  const hb = setInterval(async () => {
    try {
      const r = await db.query("select public.heartbeat_task($1,$2,$3) as ok", [task.id, workerId, leaseSeconds]);
      if (!r.rows[0].ok) abort.abort();
    } catch {
      /* el siguiente latido lo reintentará; si el lease expira, recover_expired_leases recupera la tarea */
    }
  }, Math.max(1000, (leaseSeconds * 1000) / 4));

  const ctx = new TaskContext(task, workerId, services, abort.signal);
  const finish = async (status: string, result: unknown, error: string | null, retryable = true) => {
    const r = await db.query("select public.finish_task($1,$2,$3,$4,$5,$6) as s", [
      task.id, workerId, status, result === null ? null : JSON.stringify(result), error ? redact(error).slice(0, 4000) : null, retryable,
    ]);
    return r.rows[0].s as string;
  };

  try {
    const handler = HANDLERS[task.kind];
    if (!handler) throw new NonRetryableError(`Tipo de tarea desconocido: ${task.kind}`);
    await ctx.log(`Inicio (intento ${task.attempts}/${task.max_attempts}) por ${task.assigned_agent}`);
    const output = await handler(ctx);
    ctx.ensureNotCancelled();
    const merged = { ...(ctx.task.result ?? {}), ...output };
    const status = await finish("COMPLETED", merged, null);
    // Encadenado: las subtareas creadas pasan a la cola solo cuando la madre se completa.
    await db.query("update public.tasks set status = 'QUEUED', run_after = now() where parent_id = $1 and status = 'CREATED'", [task.id]);
    return { status };
  } catch (e) {
    const err = e as Error;
    if (e instanceof WaitingApproval) {
      return { status: await finish("WAITING_APPROVAL", null, null) };
    }
    if (e instanceof TaskCancelled || abort.signal.aborted) {
      const status = await finish("CANCELLED", null, "Cancelada por el administrador", false).catch(() => "CANCELLED");
      await cancelChildren(db, task.id);
      return { status, error: err.message };
    }
    const retryable = !(e instanceof NonRetryableError || e instanceof BudgetExceededError || err.name === "ZodError");
    await ctx.log(`Error: ${err.message}`, { name: err.name }, "error").catch(() => {});
    const status = await finish("FAILED", null, `${err.name}: ${err.message}`, retryable).catch(() => "FAILED");
    if (status === "FAILED") await cancelChildren(db, task.id);
    return { status, error: err.message };
  } finally {
    clearInterval(hb);
  }
}

async function cancelChildren(db: Db, parentId: string) {
  await db.query("update public.tasks set status = 'CANCELLED' where parent_id = $1 and status = 'CREATED'", [parentId]).catch(() => {});
}
