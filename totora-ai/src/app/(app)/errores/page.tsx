import Link from "next/link";
import { ActionButton } from "@/components/client";
import { Badge, Card, Empty, PageHeader, btnGhostCls, fmtDate } from "@/components/ui";
import { requireUser } from "@/lib/server/auth";
import { listErrors } from "@/lib/server/queries";

export const metadata = { title: "Errores" };

export default async function ErrorsPage() {
  const user = await requireUser();
  const { events, failed, aiErrors } = await listErrors(user.id);
  return (
    <>
      <PageHeader title="Errores" subtitle="Fallos de tareas, eventos de error y errores de proveedores de IA" />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Card title="Tareas fallidas">
          {failed.length === 0 ? <Empty>Ninguna</Empty> : (
            <ul className="divide-y divide-line/60 text-sm">
              {failed.map((t) => (
                <li key={t.id} className="flex items-start justify-between gap-3 py-2">
                  <div className="min-w-0">
                    <Link href={`/tareas/${t.id}`} className="hover:underline">{t.title}</Link>
                    <div className="truncate text-xs text-danger" title={t.error ?? ""}>{t.error}</div>
                    <div className="text-xs text-muted">{fmtDate(t.finished_at)}</div>
                  </div>
                  <ActionButton url={`/api/tasks/${t.id}/retry`} className={btnGhostCls}>Reintentar</ActionButton>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card title="Errores de IA">
          {aiErrors.length === 0 ? <Empty>Ninguno</Empty> : (
            <ul className="divide-y divide-line/60 text-sm">
              {aiErrors.map((e) => (
                <li key={e.id} className="py-2">
                  <div className="flex items-center gap-2"><Badge value={e.status} /> <span className="font-mono text-xs">{e.provider}/{e.model}</span> <span className="text-xs text-muted">{fmtDate(e.created_at)}</span></div>
                  <div className="mt-1 text-xs text-muted">{e.error}</div>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card title="Eventos de error" className="xl:col-span-2">
          {events.length === 0 ? <Empty>Ninguno</Empty> : (
            <ul className="divide-y divide-line/60 text-sm">
              {events.map((e) => (
                <li key={e.id} className="py-2">
                  <Link href={`/tareas/${e.task_id}`} className="hover:underline">{e.title}</Link>
                  <span className="text-xs text-muted"> · {e.agent} · {fmtDate(e.created_at)}</span>
                  <div className="text-danger">{e.message}</div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}
