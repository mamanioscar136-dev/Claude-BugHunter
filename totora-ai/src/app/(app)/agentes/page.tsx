import { Card, PageHeader, fmtUsd } from "@/components/ui";
import { requireUser } from "@/lib/server/auth";
import { agentStats } from "@/lib/server/queries";
import { AGENT_LABEL_ES, AGENT_ROLES } from "@/lib/tasks/states";

export const metadata = { title: "Agentes" };

const DESCRIPTIONS: Record<string, { tasks: string[]; tools: string }> = {
  project_manager: { tasks: ["Recibe solicitudes", "Analiza requisitos", "Crea especificaciones", "Divide en entregables", "Prioriza y supervisa"], tools: "Memoria, cola de tareas" },
  architect: { tasks: ["Diseña la arquitectura", "Elige tecnologías", "Modelo de datos", "Define APIs", "Diagrama Mermaid y escalabilidad"], tools: "Memoria, especificación" },
  developer: { tasks: ["Escribe y modifica código", "Crea interfaces", "Conecta APIs", "Corrige fallos de pruebas (hasta 3 iteraciones)"], tools: "Sandbox Docker, lectura de repositorio" },
  qa_security: { tasks: ["Análisis estático de seguridad", "Compilación y pruebas en sandbox", "Revisión de vulnerabilidades", "Informe QA obligatorio"], tools: "Sandbox Docker sin red, escáner" },
  devops: { tasks: ["Crea ramas y commits", "Abre Pull Requests", "Despliegues de prueba en Vercel", "Producción solo con aprobación"], tools: "GitHub App, Vercel API" },
};

export default async function AgentsPage() {
  const user = await requireUser();
  const stats = await agentStats(user.id);
  return (
    <>
      <PageHeader title="Agentes" subtitle="Cinco agentes especializados que comparten memoria y una cola centralizada de tareas" />
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {AGENT_ROLES.map((role, i) => {
          const rows = stats.filter((s) => s.assigned_agent === role);
          const n = (st: string) => rows.find((r) => r.status === st)?.n ?? 0;
          const total = rows.reduce((a, r) => a + r.n, 0);
          const spent = rows.reduce((a, r) => a + Number(r.spent), 0);
          return (
            <Card key={role}>
              <div className="flex items-center gap-2">
                <span className="grid h-8 w-8 place-items-center rounded-lg bg-accent/15 font-mono text-accent">{i + 1}</span>
                <h2 className="font-medium">{AGENT_LABEL_ES[role]}</h2>
              </div>
              <ul className="mt-3 list-inside list-disc space-y-0.5 text-sm text-muted">
                {DESCRIPTIONS[role].tasks.map((t) => <li key={t}>{t}</li>)}
              </ul>
              <div className="mt-2 text-xs text-muted">Herramientas: {DESCRIPTIONS[role].tools}</div>
              <div className="mt-3 grid grid-cols-4 gap-2 text-center text-xs">
                <div><div className="text-lg font-semibold tabular-nums">{total}</div>total</div>
                <div><div className="text-lg font-semibold tabular-nums text-cyan-300">{n("RUNNING") + n("TESTING") + n("REVIEW")}</div>activas</div>
                <div><div className="text-lg font-semibold tabular-nums text-accent">{n("COMPLETED")}</div>hechas</div>
                <div><div className="text-lg font-semibold tabular-nums text-danger">{n("FAILED")}</div>fallidas</div>
              </div>
              <div className="mt-2 text-right text-xs text-muted">Coste acumulado {fmtUsd(spent)}</div>
            </Card>
          );
        })}
      </div>
    </>
  );
}
