import Link from "next/link";
import { ActionButton, AutoRefresh } from "@/components/client";
import { NewTaskForm, ScheduleForm } from "@/components/forms";
import { Badge, Card, Empty, PageHeader, Table, btnGhostCls, fmtDate, fmtDuration, fmtUsd, td } from "@/components/ui";
import { requireUser } from "@/lib/server/auth";
import { listSchedules, listTasks, projectOptions } from "@/lib/server/queries";
import { AGENT_LABEL_ES, STATUS_LABEL_ES, TASK_STATUSES, type AgentRole, type TaskStatus } from "@/lib/tasks/states";

export const metadata = { title: "Tareas automáticas" };

export default async function TasksPage({ searchParams }: { searchParams: Promise<{ estado?: string }> }) {
  const user = await requireUser();
  const { estado } = await searchParams;
  const status = TASK_STATUSES.includes(estado as TaskStatus) ? estado : undefined;
  const [tasks, schedules, projects] = await Promise.all([listTasks(user.id, status), listSchedules(user.id), projectOptions(user.id)]);
  return (
    <>
      <AutoRefresh seconds={5} />
      <PageHeader title="Tareas automáticas" subtitle="Cola centralizada compartida por todos los agentes" />
      <div className="mb-3 flex flex-wrap gap-1 text-xs">
        <Link href="/tareas" className={`rounded-md px-2 py-1 ${!status ? "bg-panel-2" : "text-muted"}`}>Todas</Link>
        {TASK_STATUSES.map((s) => (
          <Link key={s} href={`/tareas?estado=${s}`} className={`rounded-md px-2 py-1 ${status === s ? "bg-panel-2" : "text-muted"}`}>{STATUS_LABEL_ES[s]}</Link>
        ))}
      </div>
      <Card>
        {tasks.length === 0 ? <Empty>No hay tareas{status ? " con este estado" : ""}.</Empty> : (
          <Table head={["Tarea", "Proyecto", "Agente", "Estado", "Intentos", "Coste / presupuesto", "Duración", "Creada"]}>
            {tasks.map((t) => (
              <tr key={t.id}>
                <td className={td}>
                  <Link className="hover:underline" href={`/tareas/${t.id}`}>{t.title}</Link>
                  {t.cancel_requested && t.status !== "CANCELLED" && <span className="ml-2 text-xs text-warn">cancelando…</span>}
                </td>
                <td className={`${td} text-muted`}>{t.project_name ?? "—"}</td>
                <td className={`${td} text-muted`}>{AGENT_LABEL_ES[t.assigned_agent as AgentRole]}</td>
                <td className={td}><Badge value={t.status} /></td>
                <td className={`${td} tabular-nums`}>{t.attempts}/{t.max_attempts}</td>
                <td className={`${td} tabular-nums`}>{fmtUsd(t.spent_usd)} / {fmtUsd(t.max_budget_usd, 2)}</td>
                <td className={`${td} tabular-nums`}>{fmtDuration(t.duration_ms)}</td>
                <td className={`${td} text-muted`}>{fmtDate(t.created_at)}</td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
      <div className="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Card title="Nueva tarea"><NewTaskForm projects={projects} /></Card>
        <Card title="Tareas programadas">
          <ScheduleForm projects={projects} />
          <ul className="mt-4 divide-y divide-line/60 text-sm">
            {schedules.map((s) => (
              <li key={s.id} className="flex items-center justify-between gap-2 py-2">
                <div>
                  <div>{s.name} <span className="text-xs text-muted">· cada {s.interval_minutes} min · {s.project_name ?? "sin proyecto"}</span></div>
                  <div className="text-xs text-muted">Próxima: {fmtDate(s.next_run_at)} · Última: {fmtDate(s.last_run_at)}</div>
                </div>
                <ActionButton url={`/api/schedules/${s.id}`} method="PATCH" body={{ enabled: !s.enabled }} className={btnGhostCls}>{s.enabled ? "Desactivar" : "Activar"}</ActionButton>
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </>
  );
}
