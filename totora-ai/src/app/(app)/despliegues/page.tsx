import Link from "next/link";
import { ActionButton } from "@/components/client";
import { Badge, Card, Empty, PageHeader, Table, btnGhostCls, fmtDate, td } from "@/components/ui";
import { requireUser } from "@/lib/server/auth";
import { listDeployments, listProjects } from "@/lib/server/queries";

export const metadata = { title: "Despliegues" };

export default async function DeploymentsPage() {
  const user = await requireUser();
  const [deploys, projects] = await Promise.all([listDeployments(user.id), listProjects(user.id)]);
  const deployable = projects.filter((p) => p.github_repo && p.vercel_project_id && p.status === "active");
  return (
    <>
      <PageHeader title="Despliegues" subtitle="Preview automático tras cada PR. Producción siempre requiere tu autorización." />
      <Card title="Historial">
        {deploys.length === 0 ? <Empty>Sin despliegues todavía</Empty> : (
          <Table head={["Proyecto", "Entorno", "Estado", "URL", "Tarea", "Fecha", ""]}>
            {deploys.map((d) => (
              <tr key={d.id}>
                <td className={td}>{d.project_name}</td>
                <td className={td}>{d.environment === "production" ? <span className="text-warn">producción</span> : "preview"}</td>
                <td className={td}><Badge value={d.state} />{d.error && <div className="mt-1 max-w-xs truncate text-xs text-danger" title={d.error}>{d.error}</div>}</td>
                <td className={td}>{d.url ? <a href={d.url} target="_blank" rel="noreferrer" className="text-accent hover:underline">abrir</a> : "—"}</td>
                <td className={td}>{d.task_id ? <Link className="text-muted hover:text-text" href={`/tareas/${d.task_id}`}>ver</Link> : "—"}</td>
                <td className={`${td} text-muted`}>{fmtDate(d.created_at)}</td>
                <td className={td}>{d.external_id && <ActionButton url={`/api/deployments/${d.id}/refresh`} className={btnGhostCls}>Actualizar</ActionButton>}</td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
      <Card title="Solicitar despliegue a producción" className="mt-4">
        {deployable.length === 0 ? <Empty>Vincula un repositorio GitHub y un proyecto Vercel a un proyecto para habilitarlo.</Empty> : (
          <ul className="space-y-2 text-sm">
            {deployable.map((p) => (
              <li key={p.id} className="flex items-center justify-between gap-2">
                <span>{p.name} <span className="font-mono text-muted">{p.github_repo}</span></span>
                <ActionButton
                  url="/api/tasks"
                  body={{ title: `Producción: ${p.name}`, objective: `Desplegar ${p.name} en producción desde la rama principal`, kind: "deploy", project_id: p.id, priority: 80 }}
                  className={btnGhostCls}
                  confirm="Se creará una tarea de despliegue que quedará esperando tu autorización explícita. ¿Continuar?"
                >
                  Solicitar
                </ActionButton>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
