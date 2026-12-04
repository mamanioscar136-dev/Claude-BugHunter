import { z } from "zod";
import { getPool, withUser } from "@/lib/db";
import { config } from "@/lib/config";
import { apiRoute, HttpError, parseBody, requireRole } from "@/lib/server/api";
import { createAppJwt } from "@/lib/github/client";

/**
 * Vincula la instalación de la GitHub App al usuario. Se verifica contra la API
 * de GitHub que la instalación existe y pertenece a esta App. Solo owner/admin.
 */
export const POST = apiRoute(async ({ req, user }) => {
  const b = await parseBody(req, z.object({ installation_id: z.number().int().positive() }));
  if (!config.githubAppId || !config.githubAppPrivateKey) throw new HttpError(503, "GitHub App no configurada en el servidor");
  await withUser(user.id, (db) => requireRole(db, user.id, ["owner", "admin"]));
  const res = await fetch(`https://api.github.com/app/installations/${b.installation_id}`, {
    headers: { authorization: `Bearer ${createAppJwt(config.githubAppId, config.githubAppPrivateKey)}`, accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28" },
  });
  if (!res.ok) throw new HttpError(400, `GitHub rechazó la instalación (${res.status})`);
  const inst = (await res.json()) as { account: { login: string } };
  await getPool().query(
    `insert into public.github_installations (owner_id, installation_id, account_login) values ($1,$2,$3)
     on conflict (owner_id) do update set installation_id = excluded.installation_id, account_login = excluded.account_login`,
    [user.id, b.installation_id, inst.account.login],
  );
  await withUser(user.id, (db) => db.query("select public.log_audit('github.link', $1, 'allowed', $2)", [String(b.installation_id), JSON.stringify({ account: inst.account.login })]));
  return { account: inst.account.login };
});
