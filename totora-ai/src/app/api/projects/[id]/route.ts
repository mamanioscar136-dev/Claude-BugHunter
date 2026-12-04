import { withUser } from "@/lib/db";
import { apiRoute, HttpError, parseBody } from "@/lib/server/api";
import { ProjectUpdate, uuid } from "@/lib/server/schemas";

const COLUMNS = new Set(["name", "description", "status", "github_repo", "vercel_project_id"]);

/** Actualiza un proyecto. Nunca se borran: se archivan (status = archived). */
export const PATCH = apiRoute<{ id: string }>(async ({ req, user, params }) => {
  const id = uuid.parse(params.id);
  const b = await parseBody(req, ProjectUpdate);
  const fields = Object.entries(b).filter(([k, v]) => v !== undefined && COLUMNS.has(k));
  if (!fields.length) throw new HttpError(400, "Nada que actualizar");
  return withUser(user.id, async (db) => {
    const sets = fields.map(([k], i) => `${k} = $${i + 2}`).join(", ");
    const r = await db.query(`update public.projects set ${sets} where id = $1 returning id`, [id, ...fields.map(([, v]) => v)]);
    if (!r.rowCount) throw new HttpError(404, "Proyecto no encontrado");
    await db.query("select public.log_audit('project.update', $1, 'allowed', $2)", [id, JSON.stringify(b)]);
    return { id };
  });
});
