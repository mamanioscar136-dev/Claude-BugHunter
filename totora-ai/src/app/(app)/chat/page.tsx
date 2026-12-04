import Link from "next/link";
import { ChatBox } from "@/components/forms";
import { Empty, PageHeader, fmtDate } from "@/components/ui";
import { requireUser } from "@/lib/server/auth";
import { getConversation, listConversations, projectOptions } from "@/lib/server/queries";

export const metadata = { title: "Chat" };

export default async function ChatPage({ searchParams }: { searchParams: Promise<{ c?: string }> }) {
  const user = await requireUser();
  const { c } = await searchParams;
  const valid = c && /^[0-9a-f-]{36}$/i.test(c) ? c : null;
  const [convs, conv, projects] = await Promise.all([
    listConversations(user.id),
    valid ? getConversation(user.id, valid) : Promise.resolve(null),
    projectOptions(user.id),
  ]);
  return (
    <>
      <PageHeader title="Chat con TOTORA AI" subtitle="Conversa, aclara requisitos o envía instrucciones como tareas autónomas" />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[240px_1fr]">
        <aside className="rounded-xl border border-line bg-panel p-2 lg:max-h-[75vh] lg:overflow-y-auto">
          <Link href="/chat" className="mb-1 block rounded-lg px-3 py-2 text-sm text-accent hover:bg-panel-2">+ Nueva conversación</Link>
          {convs.map((x) => (
            <Link key={x.id} href={`/chat?c=${x.id}`} className={`block truncate rounded-lg px-3 py-2 text-sm hover:bg-panel-2 ${x.id === valid ? "bg-panel-2" : "text-muted"}`}>{x.title}</Link>
          ))}
        </aside>
        <section className="flex min-h-[60vh] flex-col rounded-xl border border-line bg-panel p-4">
          <div className="flex-1 space-y-4 pb-4">
            {!conv ? (
              <Empty>Escribe tu primera instrucción. Usa «Enviar como tarea» para que el equipo de agentes la ejecute de forma autónoma.</Empty>
            ) : (
              conv.messages.map((m) => (
                <div key={m.id} className={`flex ${m.role === "user" ? "justify-end" : "justify-start"}`}>
                  <div className={`max-w-[85%] whitespace-pre-wrap rounded-2xl px-4 py-2 text-sm ${m.role === "user" ? "bg-accent/15" : "bg-panel-2"}`}>
                    {m.content}
                    {m.task_id && <Link href={`/tareas/${m.task_id}`} className="mt-1 block text-xs text-accent hover:underline">Ver progreso de la tarea →</Link>}
                    <div className="mt-1 text-[10px] text-muted">{fmtDate(m.created_at)}</div>
                  </div>
                </div>
              ))
            )}
          </div>
          <ChatBox conversationId={conv ? conv.conversation.id : null} projects={projects} />
        </section>
      </div>
    </>
  );
}
