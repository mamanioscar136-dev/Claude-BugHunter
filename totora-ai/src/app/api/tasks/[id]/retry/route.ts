import { withUser } from "@/lib/db";
import { apiRoute } from "@/lib/server/api";
import { uuid } from "@/lib/server/schemas";

export const POST = apiRoute<{ id: string }>(async ({ user, params }) => {
  const id = uuid.parse(params.id);
  await withUser(user.id, (db) => db.query("select public.retry_task($1)", [id]));
  return { ok: true };
});
