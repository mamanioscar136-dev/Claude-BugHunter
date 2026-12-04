import Link from "next/link";
import { AutoRefresh } from "@/components/client";
import { Badge, Card, Empty, PageHeader, Stat, fmtDate, fmtUsd } from "@/components/ui";
import { requireUser } from "@/lib/server/auth";
import { dashboard } from "@/lib/server/queries";

export default async function Home() {
  const user = await requireUser();
  const d = await dashboard(user.id);
  const s = d.byStatus;
  const active = (s.RUNNING ?? 0) + (s.TESTING ?? 0) + (s.REVIEW ?? 0);
  const pending = (s.QUEUED ?? 0) + (s.CREATED ?? 0) + (s.WAITING_APPROVAL ?? 0);
  const worker = d.workers.find((w) => w.status !== "stopped");
  const workerAlive = worker && worker.age < 60;
  const budget = Number(d.settings?.monthly_budget_usd ?? 0);
  const cost = Number(d.usage.cost);
  return (
    <>
      <AutoRefresh seconds={8} />
      <PageHeader
        title="Inicio"
        subtitle="Estado general de TOTORA AI"
        actions={<Link href="/chat" className="rounded-lg bg-accent px-3 py-2 text-sm font-medium text-black">Nueva instrucción</Link>}
      />
      {d.pendingApprovals > 0 && (
        <Link href="/seguridad" className="mb-4 block rounded-xl border border-warn/40 bg-warn/10 p-3 text-sm text-warn">
          {d.pendingApprovals} acción(es) esperan tu autorización →
        </Link>
      )}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Agente" value={d.settings?.agent_paused ? "En pausa" : "Activo"} tone={d.settings?.agent_paused ? "warn" : "ok"} hint={`Modelo: ${d.settings?.model ?? "—"}`} />
        <Stat label="Worker" value={workerAlive ? "En línea" : "Sin conexión"} tone={workerAlive ? "ok" : "danger"} hint={worker ? `Último latido hace ${worker.age}s` : "Ningún worker registrado"} />
        <Stat label="Tareas activas" value={active} hint={`${pending} pendientes`} />
        <Stat label="Proyectos" value={d.projects} hint={`${s.COMPLETED ?? 0} tareas completadas`} />
        <Stat label="Tokens (mes)" value={(Number(d.usage.tin) + Number(d.usage.tout)).toLocaleString("es")} hint={`${Number(d.usage.tin).toLocaleString("es")} entrada · ${Number(d.usage.tout).toLocaleString("es")} salida`} />
        <Stat label="Gasto (mes)" value={fmtUsd(cost, 2)} tone={cost > budget * 0.8 ? "warn" : "default"} hint={`Presupuesto ${fmtUsd(budget, 2)}`} />
        <Stat label="Fallidas" value={s.FAILED ?? 0} tone={(s.FAILED ?? 0) > 0 ? "danger" : "default"} />
        <Stat label="Esperando aprobación" value={s.WAITING_APPROVAL ?? 0} tone={(s.WAITING_APPROVAL ?? 0) > 0 ? "warn" : "default"} />
      </div>

      <div className="mt-6 grid grid-cols-1 gap-4 xl:grid-cols-3">
        <Card title="Actividad reciente" className="xl:col-span-2">
          {d.recent.length === 0 ? (
            <Empty>Aún no hay actividad. Envía una instrucción desde el chat para empezar.</Empty>
          ) : (
            <ul className="space-y-2 text-sm">
              {d.recent.map((e) => (
                <li key={e.id} className="flex gap-3">
                  <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${e.level === "error" ? "bg-danger" : e.level === "warn" ? "bg-warn" : "bg-accent"}`} />
                  <div className="min-w-0">
                    <Link href={`/tareas/${e.task_id}`} className="font-medium hover:underline">{e.title}</Link>
                    <span className="text-muted"> · {e.agent ?? "sistema"} · {fmtDate(e.created_at)}</span>
                    <div className="truncate text-muted">{e.message}</div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <div className="flex flex-col gap-4">
          <Card title="Últimos errores" right={<Link href="/errores" className="text-xs text-muted hover:text-text">Ver todos</Link>}>
            {d.errors.length === 0 ? <Empty>Sin errores recientes</Empty> : (
              <ul className="space-y-2 text-sm">
                {d.errors.map((e) => (
                  <li key={e.id}><Link className="hover:underline" href={`/tareas/${e.task_id}`}>{e.title}</Link><div className="truncate text-danger">{e.message}</div></li>
                ))}
              </ul>
            )}
          </Card>
          <Card title="Últimos despliegues" right={<Link href="/despliegues" className="text-xs text-muted hover:text-text">Ver todos</Link>}>
            {d.deploys.length === 0 ? <Empty>Sin despliegues</Empty> : (
              <ul className="space-y-2 text-sm">
                {d.deploys.map((x) => (
                  <li key={x.id} className="flex items-center justify-between gap-2">
                    <span className="truncate">{x.project_name} · {x.environment}</span>
                    <Badge value={x.state} />
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>
    </>
  );
}
