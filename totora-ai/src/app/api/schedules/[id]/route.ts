import { z } from "zod";
import { withUser } from "@/lib/db";
import { apiRoute, HttpError, parseBody } from "@/lib/server/api";
import { uuid } from "@/lib/server/schemas";

export const PATCH = apiRoute<{ id: string }>(async ({ req, user, params }) => {
  const id = uuid.parse(params.id);
  const b = await parseBody(req, z.object({ enabled: z.boolean() }));
  return withUser(user.id, async (db) => {
    const r = await db.query("update public.schedules set enabled = $2 where id = $1 returning id", [id, b.enabled]);
    if (!r.rowCount) throw new HttpError(404, "Programación no encontrada");
    await db.query("select public.log_audit('schedule.update', $1, 'allowed', $2)", [id, JSON.stringify(b)]);
    return { ok: true };
  });
});
