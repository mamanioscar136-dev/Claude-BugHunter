import { ActionButton } from "@/components/client";
import { MemoryForm } from "@/components/forms";
import { Badge, Card, Empty, PageHeader, btnDangerCls, fmtDate } from "@/components/ui";
import { requireUser } from "@/lib/server/auth";
import { listMemories, projectOptions } from "@/lib/server/queries";

export const metadata = { title: "Memoria" };

const KIND_ES: Record<string, string> = {
  conversation: "Conversación", decision: "Decisión", architecture: "Arquitectura", technology: "Tecnología",
  error: "Error", solution: "Solución", task: "Tarea", preference: "Preferencia",
};

export default async function MemoryPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const user = await requireUser();
  const { q } = await searchParams;
  const [all, projects] = await Promise.all([listMemories(user.id), projectOptions(user.id)]);
  const needle = q?.trim().toLowerCase();
  const memories = needle ? all.filter((m) => m.content.toLowerCase().includes(needle)) : all;
  return (
    <>
      <PageHeader title="Memoria" subtitle="Memoria persistente separada por usuario y proyecto (PostgreSQL + pgvector). Los agentes la consultan antes de cada tarea." />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <Card title="Añadir memoria" className="xl:order-2"><MemoryForm projects={projects} /></Card>
        <Card title={`Memorias (${memories.length})`} className="xl:col-span-2">
          <form className="mb-3">
            <input name="q" defaultValue={q} placeholder="Filtrar…" className="w-full rounded-lg border border-line bg-panel-2 px-3 py-2 text-sm" aria-label="Filtrar memorias" />
          </form>
          {memories.length === 0 ? <Empty>Sin memorias</Empty> : (
            <ul className="divide-y divide-line/60">
              {memories.map((m) => (
                <li key={m.id} className="flex gap-3 py-3">
                  <div className="min-w-0 flex-1">
                    <div className="mb-1 flex flex-wrap items-center gap-2 text-xs text-muted">
                      <Badge value={m.kind} label={KIND_ES[m.kind]} />
                      <span>{m.project_name ?? "Global"}</span>
                      <span>{fmtDate(m.created_at)}</span>
                      {!m.has_embedding && <span title="Sin vector: se busca por texto completo">sin embedding</span>}
                    </div>
                    <p className="whitespace-pre-wrap text-sm">{m.content}</p>
                  </div>
                  <ActionButton url={`/api/memory/${m.id}`} method="DELETE" className={btnDangerCls} confirm="¿Olvidar esta memoria?">Olvidar</ActionButton>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}
