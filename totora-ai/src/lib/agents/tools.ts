import type { Db } from "../db";
import { config } from "../config";
import { GitHubClient, getInstallationToken } from "../github/client";
import { VercelClient } from "../vercel";
import { NonRetryableError } from "./context";

export type GitHubToolFactory = (db: Db, ownerId: string, repo: string) => Promise<GitHubClient>;
export type VercelToolFactory = () => VercelClient;

/** GitHub App: token de instalación efímero, limitado al repositorio del proyecto. */
export const defaultGitHubFactory: GitHubToolFactory = async (db, ownerId, repo) => {
  if (!config.githubAppId || !config.githubAppPrivateKey) {
    throw new NonRetryableError("GitHub App no configurada (GITHUB_APP_ID / GITHUB_APP_PRIVATE_KEY)");
  }
  const r = await db.query("select installation_id from public.github_installations where owner_id = $1", [ownerId]);
  if (!r.rowCount) throw new NonRetryableError("El usuario no ha instalado la GitHub App");
  const token = await getInstallationToken({
    appId: config.githubAppId,
    privateKey: config.githubAppPrivateKey,
    installationId: Number(r.rows[0].installation_id),
    repositories: [repo.split("/")[1]],
  });
  return new GitHubClient(token);
};

export const defaultVercelFactory: VercelToolFactory = () => {
  if (!config.vercelToken) throw new NonRetryableError("Vercel no configurado (VERCEL_TOKEN)");
  return new VercelClient(config.vercelToken, config.vercelTeamId);
};
