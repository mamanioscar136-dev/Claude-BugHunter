import { getPool, withUser } from "@/lib/db";
import { apiRoute, HttpError, parseBody } from "@/lib/server/api";
import { MemoryCreate } from "@/lib/server/schemas";
import { storeMemory } from "@/lib/memory";

export const POST = apiRoute(async ({ req, user }) => {
  const b = await parseBody(req, MemoryCreate);
  // El proyecto debe pertenecer al usuario (comprobado con RLS) antes de escribir con el pool de servicio.
  if (b.project_id) {
    const ok = await withUser(user.id, async (db) => (await db.query("select 1 from public.projects where id = $1", [b.project_id])).rowCount);
    if (!ok) throw new HttpError(404, "Proyecto no encontrado");
  }
  const id = await storeMemory(getPool(), { ownerId: user.id, projectId: b.project_id ?? null }, b.kind, b.content, { source: "manual" });
  await withUser(user.id, (db) => db.query("select public.log_audit('memory.create', $1, 'allowed', '{}'::jsonb)", [id]));
  return { id };
});
