import { withUser } from "@/lib/db";
import { config } from "@/lib/config";
import { apiRoute, HttpError } from "@/lib/server/api";
import { GitHubClient, getInstallationToken } from "@/lib/github/client";

/** Lista los repositorios accesibles por la instalación (token efímero de solo lectura en uso). */
export const GET = apiRoute(async ({ user }) => {
  if (!config.githubAppId || !config.githubAppPrivateKey) throw new HttpError(503, "GitHub App no configurada en el servidor");
  const inst = await withUser(user.id, async (db) => (await db.query("select installation_id from public.github_installations where owner_id = auth.uid()")).rows[0]);
  if (!inst) throw new HttpError(404, "GitHub App no instalada");
  const token = await getInstallationToken({ appId: config.githubAppId, privateKey: config.githubAppPrivateKey, installationId: Number(inst.installation_id) });
  const gh = new GitHubClient(token);
  const r = await gh.request<{ repositories: { full_name: string; private: boolean; default_branch: string; html_url: string }[] }>("GET", "/installation/repositories?per_page=100");
  return { repositories: r.repositories.map(({ full_name, private: p, default_branch, html_url }) => ({ full_name, private: p, default_branch, html_url })) };
});
