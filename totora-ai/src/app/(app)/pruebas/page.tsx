import Link from "next/link";
import { Badge, Card, Empty, PageHeader, Stat, Table, fmtDate, fmtDuration, td } from "@/components/ui";
import { requireUser } from "@/lib/server/auth";
import { listTestRuns } from "@/lib/server/queries";

export const metadata = { title: "Pruebas" };

export default async function TestsPage() {
  const user = await requireUser();
  const runs = await listTestRuns(user.id);
  const count = (s: string) => runs.filter((r) => r.status === s).length;
  return (
    <>
      <PageHeader title="Pruebas" subtitle="Resultados reales de compilación, lint, pruebas unitarias y seguridad ejecutadas en el sandbox" />
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Ejecuciones" value={runs.length} />
        <Stat label="Aprobadas" value={count("passed")} tone="ok" />
        <Stat label="Fallidas" value={count("failed") + count("error")} tone={count("failed") ? "danger" : "default"} />
        <Stat label="Omitidas" value={count("skipped")} />
      </div>
      <Card>
        {runs.length === 0 ? <Empty>Aún no se han ejecutado pruebas</Empty> : (
          <Table head={["Tipo", "Estado", "Obligatoria", "Detalle", "Tarea", "Duración", "Fecha"]}>
            {runs.map((r) => (
              <tr key={r.id}>
                <td className={`${td} font-mono`}>{r.kind}</td>
                <td className={td}><Badge value={r.status} /></td>
                <td className={td}>{r.mandatory ? "sí" : "no"}</td>
                <td className={`${td} max-w-sm truncate text-muted`} title={r.summary}>{r.summary}</td>
                <td className={td}>{r.task_id ? <Link className="hover:underline" href={`/tareas/${r.task_id}`}>{r.task_title}</Link> : "—"}</td>
                <td className={`${td} tabular-nums`}>{fmtDuration(r.duration_ms)}</td>
                <td className={`${td} text-muted`}>{fmtDate(r.created_at)}</td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
    </>
  );
}
