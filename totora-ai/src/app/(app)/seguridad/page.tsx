import Link from "next/link";
import { ActionButton } from "@/components/client";
import { Badge, Card, Empty, PageHeader, Table, btnCls, btnDangerCls, fmtDate, td } from "@/components/ui";
import { APPROVAL_ACTIONS, AUTO_ACTIONS, FORBIDDEN_ACTIONS } from "@/lib/security/policy";
import { requireUser } from "@/lib/server/auth";
import { securityOverview } from "@/lib/server/queries";

export const metadata = { title: "Seguridad" };

export default async function SecurityPage() {
  const user = await requireUser();
  const { approvals, audit, role } = await securityOverview(user.id);
  const pending = approvals.filter((a) => a.status === "pending");
  const canApprove = role === "owner" || role === "admin";
  return (
    <>
      <PageHeader title="Seguridad" subtitle="Autorizaciones, políticas y auditoría inmutable" />
      <Card title={`Autorizaciones pendientes (${pending.length})`}>
        {pending.length === 0 ? <Empty>No hay acciones esperando autorización</Empty> : (
          <ul className="divide-y divide-line/60">
            {pending.map((a) => (
              <li key={a.id} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="text-sm">
                  <div className="font-medium text-warn">{a.action}</div>
                  <div>{a.summary}</div>
                  <div className="text-xs text-muted"><Link href={`/tareas/${a.task_id}`} className="hover:underline">{a.task_title}</Link> · {fmtDate(a.created_at)} · {a.risk}</div>
                </div>
                {canApprove && (
                  <div className="flex gap-2">
                    <ActionButton url={`/api/approvals/${a.id}`} body={{ approve: true }} className={btnCls} confirm={`¿Autorizar ${a.action}?`}>Autorizar</ActionButton>
                    <ActionButton url={`/api/approvals/${a.id}`} body={{ approve: false, reason: "Rechazado por el administrador" }} className={btnDangerCls}>Rechazar</ActionButton>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card title="Automático"><ul className="space-y-1 font-mono text-xs">{AUTO_ACTIONS.map((a) => <li key={a}>{a}</li>)}</ul></Card>
        <Card title="Requiere autorización"><ul className="space-y-1 font-mono text-xs text-warn">{APPROVAL_ACTIONS.map((a) => <li key={a}>{a}</li>)}</ul></Card>
        <Card title="Prohibido"><ul className="space-y-1 font-mono text-xs text-danger">{FORBIDDEN_ACTIONS.map((a) => <li key={a}>{a}</li>)}</ul><p className="mt-2 text-xs text-muted">Cualquier acción no listada se deniega por defecto.</p></Card>
      </div>
      <Card title="Registro de auditoría (inmutable)" className="mt-4">
        {audit.length === 0 ? <Empty>Sin registros</Empty> : (
          <Table head={["Fecha", "Actor", "Acción", "Objetivo", "Decisión"]}>
            {audit.map((a) => (
              <tr key={a.id}>
                <td className={`${td} whitespace-nowrap text-muted`}>{fmtDate(a.created_at)}</td>
                <td className={`${td} font-mono text-xs`}>{String(a.actor).replace(/^user:.*/, "usuario")}</td>
                <td className={`${td} font-mono text-xs`}>{a.action}</td>
                <td className={`${td} max-w-xs truncate font-mono text-xs text-muted`} title={a.target ?? ""}>{a.target ?? "—"}</td>
                <td className={td}><Badge value={a.decision} /></td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
    </>
  );
}
