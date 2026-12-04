import Link from "next/link";
import { Badge, Card, Empty, PageHeader, fmtDate } from "@/components/ui";
import { requireUser } from "@/lib/server/auth";
import { listProjects } from "@/lib/server/queries";

export const metadata = { title: "Mis proyectos" };

export default async function ProjectsPage() {
  const user = await requireUser();
  const projects = await listProjects(user.id);
  return (
    <>
      <PageHeader title="Mis proyectos" actions={<Link href="/proyectos/nuevo" className="rounded-lg bg-accent px-3 py-2 text-sm font-medium text-black">Crear proyecto</Link>} />
      {projects.length === 0 ? (
        <Empty>No tienes proyectos todavía. <Link className="text-accent" href="/proyectos/nuevo">Crea el primero</Link>.</Empty>
      ) : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {projects.map((p) => (
            <Link key={p.id} href={`/proyectos/${p.id}`}>
              <Card className="h-full transition-colors hover:border-accent/50">
                <div className="flex items-start justify-between gap-2">
                  <h2 className="font-medium">{p.name}</h2>
                  <Badge value={p.status} label={{ active: "Activo", paused: "Pausado", archived: "Archivado" }[p.status as string]} />
                </div>
                <p className="mt-1 line-clamp-2 text-sm text-muted">{p.description || "Sin descripción"}</p>
                <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
                  <span>{p.done_count}/{p.task_count} tareas</span>
                  <span className="font-mono">{p.github_repo ?? "sin repositorio"}</span>
                  <span>Actualizado {fmtDate(p.updated_at)}</span>
                </div>
              </Card>
            </Link>
          ))}
        </div>
      )}
    </>
  );
}
