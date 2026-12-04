import { withUser } from "@/lib/db";
import { apiRoute, HttpError, parseBody, requireRole } from "@/lib/server/api";
import { SettingsUpdate } from "@/lib/server/schemas";

const COLUMNS = new Set(["agent_paused", "provider", "model", "monthly_budget_usd", "per_task_budget_usd", "max_concurrent_tasks"]);

/** Panel del administrador: pausar/activar, modelo, proveedor, presupuestos y concurrencia. Auditado. */
export const PATCH = apiRoute(async ({ req, user }) => {
  const b = await parseBody(req, SettingsUpdate);
  const fields = Object.entries(b).filter(([k, v]) => v !== undefined && COLUMNS.has(k));
  if (!fields.length) throw new HttpError(400, "Nada que actualizar");
  return withUser(user.id, async (db) => {
    await requireRole(db, user.id, ["owner", "admin"]);
    const sets = fields.map(([k], i) => `${k} = $${i + 1}`).join(", ");
    await db.query(`update public.agent_settings set ${sets} where owner_id = auth.uid()`, fields.map(([, v]) => v));
    await db.query("select public.log_audit('settings.update', 'agent_settings', 'allowed', $1)", [JSON.stringify(b)]);
    return { ok: true };
  });
});
