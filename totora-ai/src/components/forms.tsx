"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { apiCall } from "./client";
import { btnCls, btnGhostCls, inputCls } from "./ui";

type Opt = { id: string; name: string };

function useSubmit() {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setErr(null);
    try {
      await fn();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return { busy, err, run };
}

const ErrorText = ({ err }: { err: string | null }) => (err ? <p role="alert" className="text-sm text-danger">{err}</p> : null);

export function NewProjectForm() {
  const router = useRouter();
  const { busy, err, run } = useSubmit();
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [touchedSlug, setTouchedSlug] = useState(false);
  const toSlug = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 63);
  return (
    <form
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        run(async () => {
          const r = await apiCall("/api/projects", "POST", {
            name, slug,
            description: String(f.get("description") ?? ""),
            github_repo: String(f.get("github_repo") ?? "").trim() || null,
            vercel_project_id: String(f.get("vercel_project_id") ?? "").trim() || null,
            start_objective: String(f.get("start_objective") ?? ""),
          });
          router.push(r.task_id ? `/tareas/${r.task_id}` : `/proyectos/${r.id}`);
        });
      }}
    >
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <label className="text-sm">Nombre
          <input className={`${inputCls} mt-1`} required maxLength={120} value={name} onChange={(e) => { setName(e.target.value); if (!touchedSlug) setSlug(toSlug(e.target.value)); }} />
        </label>
        <label className="text-sm">Identificador (slug)
          <input className={`${inputCls} mt-1 font-mono`} required pattern="[a-z0-9][a-z0-9-]{0,62}" value={slug} onChange={(e) => { setTouchedSlug(true); setSlug(e.target.value); }} />
        </label>
      </div>
      <label className="text-sm">Descripción
        <textarea name="description" rows={2} className={`${inputCls} mt-1`} maxLength={4000} />
      </label>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <label className="text-sm">Repositorio GitHub (opcional)
          <input name="github_repo" placeholder="organizacion/repositorio" className={`${inputCls} mt-1 font-mono`} pattern="[A-Za-z0-9_.\-]+/[A-Za-z0-9_.\-]+" />
        </label>
        <label className="text-sm">ID de proyecto Vercel (opcional)
          <input name="vercel_project_id" placeholder="prj_..." className={`${inputCls} mt-1 font-mono`} />
        </label>
      </div>
      <label className="text-sm">¿Qué quieres construir? (lenguaje natural)
        <textarea name="start_objective" rows={6} className={`${inputCls} mt-1`} placeholder="Ej.: Una API REST de reservas con autenticación, pruebas unitarias y despliegue de prueba en Vercel…" />
        <span className="mt-1 block text-xs text-muted">Si lo rellenas, se crea una tarea para el Project Manager, que coordinará al resto de agentes.</span>
      </label>
      <div className="flex items-center gap-3">
        <button className={btnCls} disabled={busy}>{busy ? "Creando…" : "Crear proyecto"}</button>
        <ErrorText err={err} />
      </div>
    </form>
  );
}

export function NewTaskForm({ projects, defaultProject }: { projects: Opt[]; defaultProject?: string }) {
  const router = useRouter();
  const { busy, err, run } = useSubmit();
  return (
    <form
      className="grid gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        run(async () => {
          const r = await apiCall("/api/tasks", "POST", {
            title: String(f.get("title")),
            objective: String(f.get("objective")),
            kind: String(f.get("kind")),
            project_id: String(f.get("project_id") ?? "") || null,
            priority: Number(f.get("priority") ?? 50),
          });
          router.push(`/tareas/${r.id}`);
        });
      }}
    >
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="text-sm sm:col-span-2">Título<input name="title" required maxLength={200} className={`${inputCls} mt-1`} /></label>
        <label className="text-sm">Tipo
          <select name="kind" className={`${inputCls} mt-1`} defaultValue="plan">
            <option value="plan">Proyecto completo (PM → … → DevOps)</option>
            <option value="research">Investigación</option>
            <option value="review">Auditoría de seguridad</option>
            <option value="deploy">Despliegue a producción (requiere aprobación)</option>
          </select>
        </label>
      </div>
      <label className="text-sm">Objetivo<textarea name="objective" required rows={4} className={`${inputCls} mt-1`} /></label>
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="text-sm sm:col-span-2">Proyecto
          <select name="project_id" className={`${inputCls} mt-1`} defaultValue={defaultProject ?? ""}>
            <option value="">— Sin proyecto —</option>
            {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
        <label className="text-sm">Prioridad (0-100)<input name="priority" type="number" min={0} max={100} defaultValue={50} className={`${inputCls} mt-1`} /></label>
      </div>
      <div className="flex items-center gap-3"><button className={btnCls} disabled={busy}>{busy ? "…" : "Crear tarea"}</button><ErrorText err={err} /></div>
    </form>
  );
}

export function ChatBox({ conversationId, projects }: { conversationId: string | null; projects: Opt[] }) {
  const router = useRouter();
  const { busy, err, run } = useSubmit();
  const [text, setText] = useState("");
  const [project, setProject] = useState("");
  const send = (mode: "chat" | "task") =>
    run(async () => {
      const r = await apiCall("/api/chat", "POST", { conversation_id: conversationId, project_id: project || null, message: text, mode });
      setText("");
      if (!conversationId) router.push(`/chat?c=${r.conversation_id}`);
      else router.refresh();
    });
  return (
    <div className="sticky bottom-0 border-t border-line bg-bg/95 pt-3 backdrop-blur">
      {!conversationId && (
        <select aria-label="Proyecto" className={`${inputCls} mb-2 sm:w-64`} value={project} onChange={(e) => setProject(e.target.value)}>
          <option value="">Sin proyecto (memoria global)</option>
          {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      )}
      <textarea
        aria-label="Mensaje"
        className={`${inputCls} min-h-[84px]`}
        placeholder="Escribe una instrucción… (Ctrl+Enter para enviar)"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && text.trim()) send("chat"); }}
      />
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button className={btnCls} disabled={busy || !text.trim()} onClick={() => send("chat")}>{busy ? "Pensando…" : "Enviar"}</button>
        <button className={btnGhostCls} disabled={busy || !text.trim()} onClick={() => send("task")} title="Crea una tarea autónoma para el equipo de agentes">Enviar como tarea</button>
        <ErrorText err={err} />
      </div>
    </div>
  );
}

export function MemoryForm({ projects }: { projects: Opt[] }) {
  const router = useRouter();
  const { busy, err, run } = useSubmit();
  return (
    <form
      className="grid gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        const form = e.currentTarget;
        const f = new FormData(form);
        run(async () => {
          await apiCall("/api/memory", "POST", { kind: f.get("kind"), content: f.get("content"), project_id: String(f.get("project_id") ?? "") || null });
          form.reset();
          router.refresh();
        });
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <select name="kind" className={inputCls} defaultValue="preference" aria-label="Tipo">
          <option value="preference">Preferencia</option>
          <option value="decision">Decisión técnica</option>
          <option value="architecture">Arquitectura</option>
          <option value="technology">Tecnología</option>
          <option value="solution">Solución</option>
          <option value="error">Error</option>
        </select>
        <select name="project_id" className={inputCls} aria-label="Proyecto">
          <option value="">Global (todas mis tareas)</option>
          {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </div>
      <textarea name="content" required rows={3} className={inputCls} placeholder="Ej.: Prefiero Tailwind y componentes accesibles" />
      <div className="flex items-center gap-3"><button className={btnCls} disabled={busy}>Guardar memoria</button><ErrorText err={err} /></div>
    </form>
  );
}

export function SettingsForm({ settings, models }: { settings: Record<string, unknown>; models: { provider: string; model: string; label: string }[] }) {
  const router = useRouter();
  const { busy, err, run } = useSubmit();
  const [ok, setOk] = useState(false);
  return (
    <form
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        const [provider, model] = String(f.get("model")).split("|");
        run(async () => {
          await apiCall("/api/settings", "PATCH", {
            provider, model,
            monthly_budget_usd: Number(f.get("monthly_budget_usd")),
            per_task_budget_usd: Number(f.get("per_task_budget_usd")),
            max_concurrent_tasks: Number(f.get("max_concurrent_tasks")),
          });
          setOk(true);
          router.refresh();
        });
      }}
    >
      <label className="text-sm">Modelo de IA
        <select name="model" className={`${inputCls} mt-1`} defaultValue={`${settings.provider}|${settings.model}`}>
          {models.map((m) => <option key={m.model} value={`${m.provider}|${m.model}`}>{m.label} ({m.provider})</option>)}
          {!models.some((m) => m.model === settings.model) && <option value={`${settings.provider}|${settings.model}`}>{String(settings.model)} ({String(settings.provider)})</option>}
        </select>
      </label>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <label className="text-sm">Presupuesto mensual (USD)<input name="monthly_budget_usd" type="number" step="0.01" min={0} defaultValue={String(settings.monthly_budget_usd)} className={`${inputCls} mt-1`} /></label>
        <label className="text-sm">Presupuesto por tarea (USD)<input name="per_task_budget_usd" type="number" step="0.01" min={0} defaultValue={String(settings.per_task_budget_usd)} className={`${inputCls} mt-1`} /></label>
        <label className="text-sm">Tareas simultáneas<input name="max_concurrent_tasks" type="number" min={1} max={20} defaultValue={String(settings.max_concurrent_tasks)} className={`${inputCls} mt-1`} /></label>
      </div>
      <div className="flex items-center gap-3">
        <button className={btnCls} disabled={busy}>Guardar</button>
        {ok && !err && <span className="text-sm text-accent">Guardado</span>}
        <ErrorText err={err} />
      </div>
    </form>
  );
}

export function ProjectLinksForm({ id, github, vercel }: { id: string; github: string | null; vercel: string | null }) {
  const router = useRouter();
  const { busy, err, run } = useSubmit();
  return (
    <form
      className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end"
      onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        run(async () => {
          await apiCall(`/api/projects/${id}`, "PATCH", {
            github_repo: String(f.get("github_repo") ?? "").trim() || null,
            vercel_project_id: String(f.get("vercel_project_id") ?? "").trim() || null,
          });
          router.refresh();
        });
      }}
    >
      <label className="text-sm">Repositorio GitHub<input name="github_repo" defaultValue={github ?? ""} placeholder="org/repo" className={`${inputCls} mt-1 font-mono`} /></label>
      <label className="text-sm">Proyecto Vercel<input name="vercel_project_id" defaultValue={vercel ?? ""} placeholder="prj_..." className={`${inputCls} mt-1 font-mono`} /></label>
      <button className={btnGhostCls} disabled={busy}>Guardar</button>
      <div className="sm:col-span-3"><ErrorText err={err} /></div>
    </form>
  );
}

export function ScheduleForm({ projects }: { projects: Opt[] }) {
  const router = useRouter();
  const { busy, err, run } = useSubmit();
  return (
    <form
      className="grid gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        const form = e.currentTarget;
        const f = new FormData(form);
        run(async () => {
          await apiCall("/api/schedules", "POST", {
            name: f.get("name"), objective: f.get("objective"), kind: f.get("kind"),
            interval_minutes: Number(f.get("interval_minutes")), project_id: String(f.get("project_id") ?? "") || null,
          });
          form.reset();
          router.refresh();
        });
      }}
    >
      <div className="grid gap-3 sm:grid-cols-3">
        <input name="name" required placeholder="Nombre" className={inputCls} aria-label="Nombre" />
        <select name="kind" className={inputCls} aria-label="Tipo" defaultValue="review">
          <option value="review">Auditoría de seguridad</option>
          <option value="research">Investigación</option>
          <option value="plan">Proyecto completo</option>
        </select>
        <select name="interval_minutes" className={inputCls} aria-label="Frecuencia" defaultValue="1440">
          <option value="60">Cada hora</option>
          <option value="360">Cada 6 horas</option>
          <option value="1440">Diaria</option>
          <option value="10080">Semanal</option>
        </select>
      </div>
      <select name="project_id" className={inputCls} aria-label="Proyecto">
        <option value="">Sin proyecto</option>
        {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select>
      <textarea name="objective" required rows={2} placeholder="Objetivo de la tarea programada" className={inputCls} aria-label="Objetivo" />
      <div className="flex items-center gap-3"><button className={btnGhostCls} disabled={busy}>Programar</button><ErrorText err={err} /></div>
    </form>
  );
}

export function GitHubLinkForm({ appSlug }: { appSlug?: string }) {
  const router = useRouter();
  const { busy, err, run } = useSubmit();
  const [repos, setRepos] = useState<{ full_name: string; private: boolean }[] | null>(null);
  return (
    <div className="grid gap-3">
      {appSlug && (
        <Link className={btnCls} href={`https://github.com/apps/${appSlug}/installations/new`} target="_blank">Instalar la GitHub App</Link>
      )}
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          run(async () => {
            await apiCall("/api/github/installation", "POST", { installation_id: Number(f.get("installation_id")) });
            router.refresh();
          });
        }}
      >
        <label className="text-sm">ID de instalación<input name="installation_id" type="number" required className={`${inputCls} mt-1 w-48`} /></label>
        <button className={btnGhostCls} disabled={busy}>Vincular</button>
        <button type="button" className={btnGhostCls} disabled={busy} onClick={() => run(async () => setRepos((await apiCall("/api/github/repos", "GET")).repositories))}>Ver repositorios</button>
      </form>
      <ErrorText err={err} />
      {repos && (
        <ul className="grid gap-1 text-sm">
          {repos.length === 0 && <li className="text-muted">La instalación no tiene repositorios seleccionados.</li>}
          {repos.map((r) => <li key={r.full_name} className="font-mono">{r.full_name} {r.private && <span className="text-muted">(privado)</span>}</li>)}
        </ul>
      )}
    </div>
  );
}
