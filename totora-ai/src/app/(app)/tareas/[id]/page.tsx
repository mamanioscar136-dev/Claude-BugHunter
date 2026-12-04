import Link from "next/link";
import { notFound } from "next/navigation";
import { ActionButton, AutoRefresh } from "@/components/client";
import { Badge, Card, Empty, PageHeader, Stat, btnCls, btnDangerCls, btnGhostCls, fmtDate, fmtDuration, fmtUsd } from "@/components/ui";
import { requireUser } from "@/lib/server/auth";
import { getTask } from "@/lib/server/queries";
import { AGENT_LABEL_ES, TERMINAL, type AgentRole, type TaskStatus } from "@/lib/tasks/states";

const PIPELINE: TaskStatus[] = ["QUEUED", "RUNNING", "TESTING", "REVIEW", "COMPLETED"];

export default async function TaskPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const data = await getTask(user.id, id);
  if (!data) notFound();
  const { task: t, events, children, approvals, tests } = data;
  const terminal = TERMINAL.includes(t.status);
  const result = t.result as { pull_request?: { html_url?: string }; deployment?: { url?: string }; answer?: string; [k: string]: unknown } | null;
  const stepIdx = PIPELINE.indexOf(t.status);
  return (
    <>
      {!terminal && <AutoRefresh seconds={3} />}
      <PageHeader
        title={t.title}
        subtitle={`${AGENT_LABEL_ES[t.assigned_agent as AgentRole]} · ${t.kind}${t.project_name ? ` · ${t.project_name}` : ""}`}
        actions={
          <>
            {!terminal && <ActionButton url={`/api/tasks/${t.id}/cancel`} className={btnDangerCls} confirm="¿Cancelar esta tarea?">Cancelar</ActionButton>}
            {t.status === "FAILED" && <ActionButton url={`/api/tasks/${t.id}/retry`} className={btnGhostCls}>Reintentar</ActionButton>}
          </>
        }
      />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Badge value={t.status} />
        {t.parent_id && <Link href={`/tareas/${t.parent_id}`} className="text-xs text-muted hover:text-text">← tarea madre</Link>}
        {stepIdx >= 0 && (
          <ol className="ml-2 flex items-center gap-1 text-xs" aria-label="Progreso">
            {PIPELINE.map((s, i) => (
              <li key={s} className={`rounded px-2 py-0.5 ${i <= stepIdx ? "bg-accent/15 text-accent" : "bg-panel-2 text-muted"}`}>{s}</li>
            ))}
          </ol>
        )}
      </div>
      {approvals.filter((a) => a.status === "pending").map((a) => (
        <div key={a.id} className="mb-4 rounded-xl border border-warn/40 bg-warn/10 p-4 text-sm">
          <div className="font-medium text-warn">Autorización requerida: {a.action}</div>
          <p className="mt-1">{a.summary}</p>
          <div className="mt-3 flex gap-2">
            <ActionButton url={`/api/approvals/${a.id}`} body={{ approve: true }} className={btnCls} confirm={`¿Autorizar ${a.action}?`}>Autorizar</ActionButton>
            <ActionButton url={`/api/approvals/${a.id}`} body={{ approve: false, reason: "Rechazado desde la tarea" }} className={btnDangerCls}>Rechazar</ActionButton>
          </div>
        </div>
      ))}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        <Stat label="Intentos" value={`${t.attempts}/${t.max_attempts}`} />
        <Stat label="Coste" value={fmtUsd(t.spent_usd)} hint={`Máx. ${fmtUsd(t.max_budget_usd, 2)}`} />
        <Stat label="Duración" value={fmtDuration(t.duration_ms)} />
        <Stat label="Prioridad" value={t.priority} />
        <Stat label="Creada" value={<span className="text-base">{fmtDate(t.created_at)}</span>} />
      </div>
      <div className="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-3">
        <Card title="Registro de operaciones" className="xl:col-span-2">
          {events.length === 0 ? <Empty>Sin eventos todavía</Empty> : (
            <ol className="space-y-1 font-mono text-xs">
              {events.map((e) => (
                <li key={e.id} className="flex gap-2">
                  <span className="shrink-0 text-muted">{new Date(e.created_at).toLocaleTimeString("es")}</span>
                  <span className={e.level === "error" ? "text-danger" : e.level === "warn" ? "text-warn" : ""}>{e.message}</span>
                </li>
              ))}
            </ol>
          )}
        </Card>
        <div className="flex flex-col gap-4">
          <Card title="Objetivo"><p className="whitespace-pre-wrap text-sm">{t.objective}</p></Card>
          {t.error && <Card title="Error"><p className="whitespace-pre-wrap text-sm text-danger">{t.error}</p></Card>}
          {children.length > 0 && (
            <Card title="Subtareas">
              <ul className="space-y-2 text-sm">
                {children.map((c) => (
                  <li key={c.id} className="flex items-center justify-between gap-2"><Link href={`/tareas/${c.id}`} className="hover:underline">{c.title}</Link><Badge value={c.status} /></li>
                ))}
              </ul>
            </Card>
          )}
        </div>
      </div>
      {tests.length > 0 && (
        <Card title="Informe de pruebas" className="mt-4">
          <ul className="space-y-2 text-sm">
            {tests.map((r) => (
              <li key={r.id}>
                <details>
                  <summary className="flex cursor-pointer items-center gap-2"><Badge value={r.status} /> <span className="font-mono">{r.kind}</span> {!r.mandatory && <span className="text-xs text-muted">(opcional)</span>} <span className="text-muted">{r.summary}</span></summary>
                  {r.output && <pre className="mt-2 max-h-80 overflow-auto rounded-lg bg-black/40 p-3 text-xs">{r.output}</pre>}
                </details>
              </li>
            ))}
          </ul>
        </Card>
      )}
      {result && (
        <Card title="Resultado" className="mt-4">
          {result.pull_request?.html_url && <p className="mb-2 text-sm">Pull Request: <a className="text-accent hover:underline" href={result.pull_request.html_url} target="_blank" rel="noreferrer">{result.pull_request.html_url}</a></p>}
          {result.deployment?.url && <p className="mb-2 text-sm">Preview: <a className="text-accent hover:underline" href={result.deployment.url} target="_blank" rel="noreferrer">{result.deployment.url}</a></p>}
          {result.answer && <p className="mb-2 whitespace-pre-wrap text-sm">{result.answer}</p>}
          <details>
            <summary className="cursor-pointer text-sm text-muted">JSON completo</summary>
            <pre className="mt-2 max-h-[32rem] overflow-auto rounded-lg bg-black/40 p-3 text-xs">{JSON.stringify(result, null, 2)}</pre>
          </details>
        </Card>
      )}
    </>
  );
}
