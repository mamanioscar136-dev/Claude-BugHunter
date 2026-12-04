import Link from "next/link";
import { GitHubLinkForm } from "@/components/forms";
import { Card, Empty, PageHeader, fmtDate } from "@/components/ui";
import { config } from "@/lib/config";
import { requireUser } from "@/lib/server/auth";
import { githubOverview } from "@/lib/server/queries";
import { MIN_PERMISSIONS } from "@/lib/github/client";

export const metadata = { title: "GitHub" };

export default async function GitHubPage() {
  const user = await requireUser();
  const { installation, projects } = await githubOverview(user.id);
  const appConfigured = Boolean(config.githubAppId && config.githubAppPrivateKey);
  return (
    <>
      <PageHeader title="GitHub" subtitle="Integración mediante GitHub App con permisos mínimos y tokens de instalación de 1 hora" />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Card title="Estado">
          <ul className="space-y-1 text-sm">
            <li>GitHub App en el servidor: {appConfigured ? <span className="text-accent">configurada</span> : <span className="text-danger">no configurada (GITHUB_APP_ID / GITHUB_APP_PRIVATE_KEY)</span>}</li>
            <li>Instalación vinculada: {installation ? <span className="text-accent">{installation.account_login} (#{installation.installation_id}, {fmtDate(installation.created_at)})</span> : <span className="text-warn">ninguna</span>}</li>
          </ul>
          <div className="mt-3 text-xs text-muted">
            Permisos solicitados por token: {Object.entries(MIN_PERMISSIONS).map(([k, v]) => `${k}:${v}`).join(", ")}. Cada token se limita al repositorio del proyecto.
            El agente nunca hace push a la rama principal ni force-push: trabaja en ramas <code>totora/*</code> y abre Pull Requests.
          </div>
        </Card>
        <Card title="Vincular instalación">
          {appConfigured ? <GitHubLinkForm appSlug={process.env.GITHUB_APP_SLUG} /> : <Empty>Configura la GitHub App en el servidor primero (docs/DESPLIEGUE.md).</Empty>}
        </Card>
        <Card title="Proyectos con repositorio" className="xl:col-span-2">
          {projects.length === 0 ? <Empty>Ningún proyecto tiene repositorio vinculado.</Empty> : (
            <ul className="space-y-1 text-sm">
              {projects.map((p) => (
                <li key={p.id}><Link href={`/proyectos/${p.id}`} className="hover:underline">{p.name}</Link> · <a className="font-mono text-accent hover:underline" href={`https://github.com/${p.github_repo}`} target="_blank" rel="noreferrer">{p.github_repo}</a></li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}
