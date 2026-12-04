import { Card, Empty, PageHeader, Stat, Table, fmtUsd, td } from "@/components/ui";
import { requireUser } from "@/lib/server/auth";
import { usageReport } from "@/lib/server/queries";

export const metadata = { title: "Consumo de IA" };

export default async function UsagePage() {
  const user = await requireUser();
  const u = await usageReport(user.id);
  const spent = Number(u.month.cost);
  const budget = Number(u.settings?.monthly_budget_usd ?? 0);
  const pct = budget > 0 ? Math.min(100, (spent / budget) * 100) : 0;
  const maxDay = Math.max(0.000001, ...u.byDay.map((d) => Number(d.cost)));
  return (
    <>
      <PageHeader title="Consumo de IA" subtitle="Tokens y coste registrados por cada llamada a modelos" />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Gasto del mes" value={fmtUsd(spent, 2)} tone={pct > 80 ? "warn" : "default"} hint={`${pct.toFixed(0)}% de ${fmtUsd(budget, 2)}`} />
        <Stat label="Presupuesto por tarea" value={fmtUsd(u.settings?.per_task_budget_usd, 2)} />
        <Stat label="Llamadas bloqueadas" value={u.month.blocked} tone={u.month.blocked ? "warn" : "default"} hint="por límite de gasto" />
        <Stat label="Modelos usados" value={u.byModel.length} />
      </div>
      <div className="mt-2 h-2 overflow-hidden rounded-full bg-panel-2" role="progressbar" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100} aria-label="Presupuesto consumido">
        <div className={`h-full ${pct > 80 ? "bg-warn" : "bg-accent"}`} style={{ width: `${pct}%` }} />
      </div>
      <div className="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Card title="Coste diario (30 días)">
          {u.byDay.length === 0 ? <Empty>Sin consumo</Empty> : (
            <div className="flex h-40 items-end gap-1" role="img" aria-label="Gráfico de coste diario">
              {u.byDay.map((d) => (
                <div key={String(d.d)} className="group relative flex-1">
                  <div className="rounded-t bg-accent/70" style={{ height: `${Math.max(2, (Number(d.cost) / maxDay) * 150)}px` }} />
                  <div className="pointer-events-none absolute bottom-full left-1/2 mb-1 hidden -translate-x-1/2 whitespace-nowrap rounded bg-panel-2 px-2 py-1 text-xs group-hover:block">
                    {new Date(d.d).toLocaleDateString("es")} · {fmtUsd(d.cost)}
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>
        <Card title="Por propósito">
          {u.byPurpose.length === 0 ? <Empty>Sin consumo</Empty> : (
            <Table head={["Propósito", "Llamadas", "Coste"]}>
              {u.byPurpose.map((p) => (
                <tr key={p.purpose}><td className={`${td} font-mono`}>{p.purpose}</td><td className={`${td} tabular-nums`}>{p.calls}</td><td className={`${td} tabular-nums`}>{fmtUsd(p.cost)}</td></tr>
              ))}
            </Table>
          )}
        </Card>
        <Card title="Por modelo (mes)" className="xl:col-span-2">
          {u.byModel.length === 0 ? <Empty>Sin consumo</Empty> : (
            <Table head={["Proveedor", "Modelo", "Llamadas", "Tokens entrada", "Tokens salida", "Coste"]}>
              {u.byModel.map((m) => (
                <tr key={`${m.provider}/${m.model}`}>
                  <td className={td}>{m.provider}</td><td className={`${td} font-mono`}>{m.model}</td><td className={`${td} tabular-nums`}>{m.calls}</td>
                  <td className={`${td} tabular-nums`}>{Number(m.tin).toLocaleString("es")}</td><td className={`${td} tabular-nums`}>{Number(m.tout).toLocaleString("es")}</td><td className={`${td} tabular-nums`}>{fmtUsd(m.cost)}</td>
                </tr>
              ))}
            </Table>
          )}
        </Card>
      </div>
    </>
  );
}
