import { withUser } from "@/lib/db";
import { apiRoute } from "@/lib/server/api";
import { uuid } from "@/lib/server/schemas";

export const POST = apiRoute<{ id: string }>(async ({ user, params }) => {
  const id = uuid.parse(params.id);
  return withUser(user.id, async (db) => ({ status: (await db.query("select public.request_task_cancel($1) as s", [id])).rows[0].s }));
});
