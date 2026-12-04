import { getPool, withUser } from "@/lib/db";
import { config } from "@/lib/config";
import { apiRoute, HttpError } from "@/lib/server/api";
import { uuid } from "@/lib/server/schemas";
import { VercelClient } from "@/lib/vercel";

/** Consulta a Vercel el estado real de un despliegue y lo guarda (incluye errores de compilación). */
export const POST = apiRoute<{ id: string }>(async ({ user, params }) => {
  const id = uuid.parse(params.id);
  const d = await withUser(user.id, async (db) => (await db.query("select id, external_id from public.deployments where id = $1", [id])).rows[0]);
  if (!d) throw new HttpError(404, "Despliegue no encontrado");
  if (!d.external_id) throw new HttpError(400, "Despliegue sin identificador de Vercel");
  if (!config.vercelToken) throw new HttpError(503, "Vercel no configurado (VERCEL_TOKEN)");
  const vc = new VercelClient(config.vercelToken, config.vercelTeamId);
  const info = await vc.getDeployment(d.external_id);
  const state = info.readyState ?? info.state ?? "UNKNOWN";
  const errors = state === "ERROR" ? (await vc.getBuildErrors(d.external_id)).join("\n").slice(0, 8000) : null;
  await getPool().query("update public.deployments set state = $2, error = coalesce($3, error), url = coalesce($4, url) where id = $1 and owner_id = $5", [
    id, state, errors ?? info.errorMessage ?? null, info.url ? `https://${info.url}` : null, user.id,
  ]);
  return { state, errors };
});
