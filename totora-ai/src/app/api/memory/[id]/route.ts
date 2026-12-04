import { withUser } from "@/lib/db";
import { apiRoute, HttpError } from "@/lib/server/api";
import { uuid } from "@/lib/server/schemas";

/** Olvidar una memoria propia (RLS: solo del usuario autenticado). */
export const DELETE = apiRoute<{ id: string }>(async ({ user, params }) => {
  const id = uuid.parse(params.id);
  return withUser(user.id, async (db) => {
    const r = await db.query("delete from public.memories where id = $1 returning id", [id]);
    if (!r.rowCount) throw new HttpError(404, "Memoria no encontrada");
    await db.query("select public.log_audit('memory.forget', $1, 'allowed', '{}'::jsonb)", [id]);
    return { ok: true };
  });
});
