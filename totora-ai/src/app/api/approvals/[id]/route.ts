import { withUser } from "@/lib/db";
import { apiRoute, parseBody } from "@/lib/server/api";
import { ApprovalDecision, uuid } from "@/lib/server/schemas";

export const POST = apiRoute<{ id: string }>(async ({ req, user, params }) => {
  const id = uuid.parse(params.id);
  const b = await parseBody(req, ApprovalDecision);
  await withUser(user.id, (db) => db.query("select public.decide_approval($1, $2, $3)", [id, b.approve, b.reason ?? null]));
  return { ok: true };
});
