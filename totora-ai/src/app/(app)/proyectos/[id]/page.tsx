import Link from "next/link";
import { notFound } from "next/navigation";
import { ActionButton } from "@/components/client";
import { NewTaskForm, ProjectLinksForm } from "@/components/forms";
import { Badge, Card, Empty, PageHeader, Table, btnDangerCls, btnGhostCls, fmtDate, fmtUsd, td } from "@/components/ui";
import { requireUser } from "@/lib/server/auth";
import { getProject } from "@/lib/server/queries";
import { AGENT_LABEL_ES, type AgentRole } from "@/lib/tasks/states";

export default async function ProjectPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const data = await getProject(user.id, id);
  if (!data) notFound();
  const { project: p, tasks, deploys } = data;
  return (
    <>
      <PageHeader
        title={p.name}
        subtitle={p.description || undefined}
        actions={
          p.status === "archived" ? (
            <ActionButton url={`/api/projects/${p.id}`} method="PATCH" body={{ status: "active" }} className={btnGhostCls}>Restaurar</ActionButton>
          ) : (
            <ActionButton url={`/api/projects/${p.id}`} method="PATCH" body={{ status: "archived" }} className={btnDangerCls} confirm="¿Archivar este proyecto? No se borra ningún dato.">Archivar</ActionButton>
          )
        }
      />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <Card title="Tareas del proyecto" className="xl:col-span-2">
          {tasks.length === 0 ? <Empty>Sin tareas</Empty> : (
            <Table head={["Tarea", "Agente", "Estado", "Coste", "Creada"]}>
              {tasks.map((t) => (
                <tr key={t.id}>
                  <td className={td}><Link className="hover:underline" href={`/tareas/${t.id}`}>{t.title}</Link></td>
                  <td className={`${td} text-muted`}>{AGENT_LABEL_ES[t.assigned_agent as AgentRole]}</td>
                  <td className={td}><Badge value={t.status} /></td>
                  <td className={`${td} tabular-nums`}>{fmtUsd(t.spent_usd)}</td>
                  <td className={`${td} text-muted`}>{fmtDate(t.created_at)}</td>
                </tr>
              ))}
            </Table>
          )}
        </Card>
        <div className="flex flex-col gap-4">
          <Card title="Integraciones"><ProjectLinksForm id={p.id} github={p.github_repo} vercel={p.vercel_project_id} /></Card>
          <Card title="Despliegues">
            {deploys.length === 0 ? <Empty>Sin despliegues</Empty> : (
              <ul className="space-y-2 text-sm">
                {deploys.map((d) => (
                  <li key={d.id} className="flex items-center justify-between gap-2">
                    {d.url ? <a href={d.url} target="_blank" rel="noreferrer" className="truncate text-accent hover:underline">{d.environment}</a> : <span>{d.environment}</span>}
                    <Badge value={d.state} />
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>
      <Card title="Nueva tarea para este proyecto" className="mt-4">
        <NewTaskForm projects={[{ id: p.id, name: p.name }]} defaultProject={p.id} />
      </Card>
    </>
  );
}
