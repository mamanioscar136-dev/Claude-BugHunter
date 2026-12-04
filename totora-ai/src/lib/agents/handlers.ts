import { spawn } from "node:child_process";
import { callModel, parseJsonResponse } from "../ai/gateway";
import { formatMemoriesForPrompt, recallMemories, storeMemory } from "../memory";
import { actionForDependency, actionForFileChange } from "../security/policy";
import { wrapUntrusted } from "../security/injection";
import { safeRelativePath, Workspace } from "../sandbox";
import type { TaskKind } from "../tasks/states";
import { NonRetryableError, type TaskContext } from "./context";
import { runQualityChecks, type QAReport } from "./qa";
import { ArchitectureSchema, DevOutputSchema, PrSchema, ReviewSchema, SpecSchema, type Architecture, type DevOutput, type Spec } from "./schemas";
import { defaultGitHubFactory, defaultVercelFactory } from "./tools";

export type Handler = (ctx: TaskContext) => Promise<Record<string, unknown>>;

interface ProjectRow {
  id: string;
  name: string;
  slug: string;
  description: string;
  github_repo: string | null;
  vercel_project_id: string | null;
}

async function loadProject(ctx: TaskContext): Promise<ProjectRow | null> {
  if (!ctx.task.project_id) return null;
  const r = await ctx.db.query(
    "select id, name, slug, description, github_repo, vercel_project_id from public.projects where id = $1 and owner_id = $2",
    [ctx.task.project_id, ctx.task.owner_id],
  );
  return r.rows[0] ?? null;
}

async function memoriesFor(ctx: TaskContext, query: string) {
  const mems = await recallMemories(ctx.db, { ownerId: ctx.task.owner_id, projectId: ctx.task.project_id }, query, 8, true, ctx.services.embedder);
  if (mems.length) await ctx.log(`Memoria contextual recuperada (${mems.length})`, { ids: mems.map((m) => m.id) }, "debug");
  return formatMemoriesForPrompt(mems);
}

async function remember(ctx: TaskContext, kind: Parameters<typeof storeMemory>[2], content: string, metadata: Record<string, unknown> = {}) {
  await storeMemory(ctx.db, { ownerId: ctx.task.owner_id, projectId: ctx.task.project_id }, kind, content, { task_id: ctx.task.id, ...metadata }, ctx.services.embedder);
}

function projectHeader(p: ProjectRow | null) {
  return p ? `Proyecto: ${p.name} (${p.slug})\nDescripción: ${p.description || "-"}\nRepositorio: ${p.github_repo ?? "sin repositorio"}` : "Sin proyecto asociado";
}

// ---------------------------------------------------------------------------
// AGENTE 1: PROJECT MANAGER
// ---------------------------------------------------------------------------
const plan: Handler = async (ctx) => {
  const project = await loadProject(ctx);
  const mem = await memoriesFor(ctx, ctx.task.objective);
  const raw = await ctx.askAgent<unknown>(
    "project_manager",
    `${projectHeader(project)}\n\nMemoria relevante:\n${mem}\n\nSolicitud del administrador:\n${ctx.task.objective}`,
  );
  const spec = SpecSchema.parse(raw);
  await ctx.saveCheckpoint({ spec });
  await remember(ctx, "decision", `Especificación: ${spec.summary}\nRequisitos: ${spec.requirements.join("; ")}\nCriterios: ${spec.acceptance_criteria.join("; ")}`);
  const childId = await ctx.createChildTask({
    title: `Arquitectura: ${ctx.task.title}`,
    objective: spec.summary,
    kind: "design",
    agent: "architect",
    input: { spec },
  });
  return { spec, next_task: childId };
};

// ---------------------------------------------------------------------------
// AGENTE 2: SOFTWARE ARCHITECT
// ---------------------------------------------------------------------------
const design: Handler = async (ctx) => {
  const spec = SpecSchema.parse(ctx.task.input.spec ?? { summary: ctx.task.objective });
  const project = await loadProject(ctx);
  const mem = await memoriesFor(ctx, `${spec.summary} arquitectura tecnologías`);
  const raw = await ctx.askAgent<unknown>(
    "architect",
    `${projectHeader(project)}\n\nMemoria relevante:\n${mem}\n\nEspecificación:\n${JSON.stringify(spec, null, 2)}`,
  );
  const architecture = ArchitectureSchema.parse(raw);
  await ctx.saveCheckpoint({ architecture });
  await remember(ctx, "architecture", `Arquitectura (${architecture.runtime}): ${architecture.stack.join(", ")}\nModelo de datos: ${architecture.data_model}\nAPIs: ${architecture.apis.map((a) => `${a.method} ${a.path}`).join(", ")}`);
  await remember(ctx, "technology", `Tecnologías elegidas: ${architecture.stack.join(", ")}`);
  const childId = await ctx.createChildTask({
    title: `Implementación: ${ctx.task.title.replace(/^Arquitectura: /, "")}`,
    objective: spec.summary,
    kind: "implement",
    agent: "developer",
    input: { spec, architecture, requires_qa: true },
  });
  return { architecture, next_task: childId };
};

// ---------------------------------------------------------------------------
// AGENTE 3: DEVELOPER  +  AGENTE 4: QA SECURITY AUDITOR
// ---------------------------------------------------------------------------
const MAX_FIX_ITERATIONS = 3;

async function extractTarball(buf: Buffer, dir: string) {
  await new Promise<void>((resolve, reject) => {
    const p = spawn("tar", ["-xz", "--strip-components=1", "--no-same-owner", "--no-same-permissions", "-C", dir], { stdio: ["pipe", "ignore", "pipe"] });
    let err = "";
    p.stderr.on("data", (d) => (err += d));
    p.on("close", (c) => (c === 0 ? resolve() : reject(new Error(`tar: ${err.slice(0, 300)}`))));
    p.stdin.end(buf);
  });
}

async function authorizeChanges(ctx: TaskContext, out: DevOutput) {
  for (const f of out.files) {
    safeRelativePath(f.path);
    const action = actionForFileChange({ path: f.path, op: "write" });
    if (action !== "code.write") await ctx.authorize(action, f.path, `El Developer quiere modificar ${f.path}`);
  }
  for (const d of out.deletes) {
    safeRelativePath(d);
    await ctx.authorize(actionForFileChange({ path: d, op: "delete" }), d, `El Developer quiere eliminar ${d}`);
  }
  const pkg = out.files.find((f) => f.path === "package.json");
  if (pkg) {
    let deps: string[] = [];
    try {
      const j = JSON.parse(pkg.content);
      deps = [...Object.keys(j.dependencies ?? {}), ...Object.keys(j.devDependencies ?? {})];
    } catch {
      throw new Error("package.json generado no es JSON válido");
    }
    const unlisted = deps.filter((d) => actionForDependency(d) !== "code.write");
    if (unlisted.length) await ctx.authorize("dependency.install.unlisted", unlisted.join(","), `Dependencias fuera de la lista permitida: ${unlisted.join(", ")}`);
  }
  const req = out.files.find((f) => f.path === "requirements.txt");
  if (req) {
    const deps = req.content.split("\n").map((l) => l.trim().split(/[<>=!~\[; ]/)[0]).filter(Boolean);
    const unlisted = deps.filter((d) => actionForDependency(d.toLowerCase()) !== "code.write");
    if (unlisted.length) await ctx.authorize("dependency.install.unlisted", unlisted.join(","), `Dependencias fuera de la lista permitida: ${unlisted.join(", ")}`);
  }
}

async function persistTestRuns(ctx: TaskContext, report: QAReport) {
  for (const c of report.checks) {
    await ctx.db.query(
      `insert into public.test_runs (owner_id, project_id, task_id, kind, status, mandatory, summary, output, duration_ms)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [ctx.task.owner_id, ctx.task.project_id, ctx.task.id, c.kind, c.status, c.mandatory, c.summary.slice(0, 1000), c.output.slice(0, 50_000), c.durationMs ?? null],
    );
  }
}

const implement: Handler = async (ctx) => {
  if (!ctx.services.sandboxEnabled) throw new NonRetryableError("El entorno de ejecución aislado (Docker) no está disponible en el worker");
  const spec = SpecSchema.parse(ctx.task.input.spec ?? { summary: ctx.task.objective });
  const architecture: Architecture = ArchitectureSchema.parse(ctx.task.input.architecture ?? {});
  const project = await loadProject(ctx);
  const ws = await Workspace.create();
  try {
    let repoContext = "(proyecto nuevo, sin código previo)";
    if (project?.github_repo) {
      const gh = await (ctx.services.github ?? defaultGitHubFactory)(ctx.db, ctx.task.owner_id, project.github_repo);
      const info = await gh.getRepo(project.github_repo);
      await extractTarball(await gh.downloadTarball(project.github_repo, info.default_branch), ws.dir);
      const files = await ws.list();
      const interesting = files.filter((f) => /^(package\.json|README\.md|requirements\.txt|pyproject\.toml|tsconfig\.json)$/.test(f) || architecture.files_plan.some((p) => p.path === f)).slice(0, 15);
      const parts = [`Ficheros del repositorio (${files.length}):\n${files.slice(0, 300).join("\n")}`];
      for (const f of interesting) parts.push(wrapUntrusted(`${project.github_repo}/${f}`, await ws.read(f), 15_000));
      repoContext = parts.join("\n\n");
      await ctx.log(`Repositorio descargado en el sandbox (${files.length} ficheros)`);
    }
    const mem = await memoriesFor(ctx, `${spec.summary} errores soluciones`);

    let report: QAReport | null = null;
    let out: DevOutput | null = null;
    const prior = ctx.task.result?.dev_output ? DevOutputSchema.safeParse(ctx.task.result.dev_output) : null;
    let feedback = "";
    for (let iteration = 1; iteration <= MAX_FIX_ITERATIONS; iteration++) {
      ctx.ensureNotCancelled();
      await ctx.setPhase("RUNNING");
      if (iteration === 1 && prior?.success) {
        out = prior.data; // reanudación tras aprobación: se reutiliza el código ya generado
        await ctx.log("Reanudando con el código generado antes de la aprobación");
      } else {
        const raw = await ctx.askAgent<unknown>(
          "developer",
          [
            projectHeader(project),
            `Especificación:\n${JSON.stringify(spec, null, 2)}`,
            `Arquitectura:\n${JSON.stringify(architecture, null, 2)}`,
            `Memoria relevante:\n${mem}`,
            `Contexto del repositorio:\n${repoContext}`,
            feedback ? `Las pruebas del intento anterior fallaron. Corrige el código. Resultado de QA:\n${feedback}` : "",
          ].filter(Boolean).join("\n\n"),
          { maxTokens: 32000 },
        );
        out = DevOutputSchema.parse(raw);
        await ctx.saveCheckpoint({ dev_output: out });
      }
      await authorizeChanges(ctx, out);
      for (const f of out.files) await ws.write(f.path, f.content);
      for (const d of out.deletes) await ws.remove(d);
      await ctx.audit("code.write", project?.github_repo ?? "sandbox", "allowed", { files: out.files.map((f) => f.path), iteration });
      await ctx.log(`Iteración ${iteration}: ${out.files.length} fichero(s) escritos en el sandbox`);

      await ctx.setPhase("TESTING");
      const allFiles = await Promise.all((await ws.list()).filter((p) => !/\.(png|jpg|ico|woff2?)$/.test(p)).slice(0, 400).map(async (p) => ({ path: p, content: await ws.read(p).catch(() => "") })));
      report = await runQualityChecks({ workspace: ws, runtime: out.runtime, commands: out.commands, files: allFiles, runner: ctx.services.runner });
      await persistTestRuns(ctx, report);
      await ctx.log(`QA iteración ${iteration}: ${report.passed ? "APROBADA" : "FALLIDA"}`, { checks: report.checks.map((c) => `${c.kind}:${c.status}`) }, report.passed ? "info" : "warn");
      if (report.passed) break;
      feedback = report.checks.filter((c) => c.mandatory && c.status !== "passed").map((c) => `[${c.kind}] ${c.summary}\n${c.output.slice(-3000)}`).join("\n\n");
      await remember(ctx, "error", `Fallo de QA en "${ctx.task.title}" (iteración ${iteration}):\n${feedback.slice(0, 3000)}`);
    }
    if (!report || !out) throw new Error("Implementación sin resultado");

    // Revisión de seguridad por el agente QA (informativa; la estática es bloqueante)
    await ctx.setPhase("REVIEW");
    let review: unknown = null;
    try {
      const sample = out.files.slice(0, 20).map((f) => wrapUntrusted(f.path, f.content, 8000)).join("\n\n");
      review = ReviewSchema.parse(await ctx.askAgent<unknown>("qa_security", `Revisa este código generado:\n\n${sample}`));
    } catch (e) {
      await ctx.log(`Revisión LLM no disponible: ${(e as Error).message}`, {}, "warn");
    }

    const qa_report = { ...report, llm_review: review };
    if (!report.passed) {
      await ctx.saveCheckpoint({ qa_report });
      throw new NonRetryableError(`QA no aprobada tras ${MAX_FIX_ITERATIONS} iteraciones. Revisa la pestaña Pruebas.`);
    }
    await remember(ctx, "solution", `Implementación aprobada para "${ctx.task.title}" (${out.runtime}). Ficheros: ${out.files.map((f) => f.path).join(", ")}. ${out.notes}`);
    const deliverId = project?.github_repo
      ? await ctx.createChildTask({ title: `Entrega: ${ctx.task.title.replace(/^Implementación: /, "")}`, objective: "Crear rama, commit y Pull Request; desplegar preview", kind: "deliver", agent: "devops", input: { source_task: ctx.task.id } })
      : null;
    if (!deliverId) await ctx.log("Proyecto sin repositorio GitHub: el código queda disponible en el resultado de la tarea", {}, "warn");
    return { dev_output: out, qa_report, next_task: deliverId };
  } finally {
    await ws.destroy();
  }
};

// ---------------------------------------------------------------------------
// AGENTE 5: DEVOPS ENGINEER
// ---------------------------------------------------------------------------
const deliver: Handler = async (ctx) => {
  const project = await loadProject(ctx);
  if (!project?.github_repo) throw new NonRetryableError("El proyecto no tiene repositorio GitHub vinculado");
  const sourceId = String(ctx.task.input.source_task ?? ctx.task.parent_id ?? "");
  const src = await ctx.db.query("select result, status from public.tasks where id = $1 and owner_id = $2", [sourceId, ctx.task.owner_id]);
  const result = src.rows[0]?.result as { dev_output?: DevOutput; qa_report?: QAReport } | undefined;
  if (src.rows[0]?.status !== "COMPLETED" || !result?.qa_report?.passed || !result.dev_output) {
    throw new NonRetryableError("La tarea de implementación no está completada con QA aprobada");
  }
  const out = DevOutputSchema.parse(result.dev_output);
  const gh = await (ctx.services.github ?? defaultGitHubFactory)(ctx.db, ctx.task.owner_id, project.github_repo);
  const repo = await gh.getRepo(project.github_repo);
  const branch = `totora/${sourceId.slice(0, 8)}`;

  await ctx.authorize("git.branch.create", `${project.github_repo}:${branch}`, "Crear rama de trabajo");
  await gh.createBranch(project.github_repo, branch, repo.default_branch);

  const pr = PrSchema.parse(await ctx.askAgent<unknown>("devops", `Proyecto ${project.name}. Objetivo: ${ctx.task.title}\nFicheros: ${out.files.map((f) => f.path).join(", ")}\nNotas: ${out.notes}\nQA: ${result.qa_report.checks.map((c) => `${c.kind}=${c.status}`).join(", ")}`));

  await ctx.authorize("git.commit", `${project.github_repo}:${branch}`, "Commit en rama de trabajo");
  const commitSha = await gh.commitFiles(project.github_repo, branch, pr.commit_message, [
    ...out.files.map((f) => ({ path: f.path, content: f.content })),
    ...out.deletes.map((d) => ({ path: d, content: null })),
  ]);
  await ctx.log(`Commit ${commitSha.slice(0, 7)} en ${branch}`);

  await ctx.authorize("pr.create", project.github_repo, "Abrir Pull Request");
  const qaTable = result.qa_report.checks.map((c) => `| ${c.kind} | ${c.status} | ${c.mandatory ? "sí" : "no"} | ${c.summary.replace(/\|/g, "/")} |`).join("\n");
  const prRes = await gh.openPullRequest(project.github_repo, branch, repo.default_branch, pr.pr_title,
    `${pr.pr_body}\n\n### Informe QA (TOTORA AI)\n| Comprobación | Estado | Obligatoria | Detalle |\n|---|---|---|---|\n${qaTable}\n\n_Generado por TOTORA AI. Requiere revisión humana antes de fusionar._`);
  await ctx.log(`Pull Request: ${prRes.html_url}`);

  let deployment: Record<string, unknown> | null = null;
  if (project.vercel_project_id) {
    await ctx.authorize("deploy.preview", project.vercel_project_id, "Despliegue de prueba (preview)");
    const vc = (ctx.services.vercel ?? defaultVercelFactory)();
    const d = await vc.createDeployment({ name: project.slug, projectId: project.vercel_project_id, repoId: repo.id, ref: branch, target: "preview" });
    const ins = await ctx.db.query(
      `insert into public.deployments (owner_id, project_id, task_id, environment, external_id, url, state)
       values ($1,$2,$3,'preview',$4,$5,$6) returning id`,
      [ctx.task.owner_id, project.id, ctx.task.id, d.id ?? d.uid ?? null, d.url ? `https://${d.url}` : null, d.readyState ?? d.state ?? "QUEUED"],
    );
    deployment = { id: ins.rows[0].id, url: d.url ? `https://${d.url}` : null };
  }
  await remember(ctx, "task", `Entregado "${ctx.task.title}": PR ${prRes.html_url}${deployment?.url ? `, preview ${deployment.url}` : ""}`);
  return { branch, commit: commitSha, pull_request: prRes, deployment };
};

/** Despliegue a producción: siempre requiere aprobación explícita. */
const deploy: Handler = async (ctx) => {
  const project = await loadProject(ctx);
  if (!project?.github_repo || !project.vercel_project_id) throw new NonRetryableError("El proyecto necesita repositorio GitHub y proyecto Vercel");
  await ctx.authorize("deploy.production", project.vercel_project_id, `Desplegar ${project.name} en PRODUCCIÓN`);
  const gh = await (ctx.services.github ?? defaultGitHubFactory)(ctx.db, ctx.task.owner_id, project.github_repo);
  const repo = await gh.getRepo(project.github_repo);
  const vc = (ctx.services.vercel ?? defaultVercelFactory)();
  const d = await vc.createDeployment({ name: project.slug, projectId: project.vercel_project_id, repoId: repo.id, ref: repo.default_branch, target: "production" });
  await ctx.db.query(
    `insert into public.deployments (owner_id, project_id, task_id, environment, external_id, url, state) values ($1,$2,$3,'production',$4,$5,$6)`,
    [ctx.task.owner_id, project.id, ctx.task.id, d.id ?? d.uid ?? null, d.url ? `https://${d.url}` : null, d.readyState ?? d.state ?? "QUEUED"],
  );
  return { deployment: d };
};

/** Auditoría de seguridad de un repositorio existente. */
const review: Handler = async (ctx) => {
  const project = await loadProject(ctx);
  if (!project?.github_repo) throw new NonRetryableError("El proyecto no tiene repositorio GitHub vinculado");
  const gh = await (ctx.services.github ?? defaultGitHubFactory)(ctx.db, ctx.task.owner_id, project.github_repo);
  const repo = await gh.getRepo(project.github_repo);
  const paths = (await gh.listFiles(project.github_repo, repo.default_branch)).filter((p) => /\.(ts|tsx|js|py|sql)$/.test(p) && !/node_modules|dist\//.test(p)).slice(0, 25);
  const files = (await Promise.all(paths.map(async (p) => ({ path: p, content: (await gh.readFile(project.github_repo!, p, repo.default_branch)) ?? "" }))));
  const { staticSecurityScan } = await import("./qa");
  const staticFindings = staticSecurityScan(files);
  const llm = ReviewSchema.parse(await ctx.askAgent<unknown>("qa_security", files.map((f) => wrapUntrusted(f.path, f.content, 6000)).join("\n\n")));
  await remember(ctx, "decision", `Auditoría de seguridad de ${project.github_repo}: ${llm.summary}`);
  return { static_findings: staticFindings, review: llm };
};

/** Investigación / tareas libres: respuesta del modelo con memoria contextual. */
const research: Handler = async (ctx) => {
  const project = await loadProject(ctx);
  const mem = await memoriesFor(ctx, ctx.task.objective);
  const res = await callModel(
    { db: ctx.db, ownerId: ctx.task.owner_id, projectId: ctx.task.project_id, taskId: ctx.task.id, purpose: "agent:research", providers: ctx.services.providers },
    {
      system: 'Eres TOTORA AI. Responde en español con JSON {"answer": string, "follow_up_tasks": string[]}. No inventes datos verificables que no conozcas.',
      messages: [{ role: "user", content: `${projectHeader(project)}\n\nMemoria:\n${mem}\n\nTarea:\n${ctx.task.objective}` }],
      maxTokens: 8000,
      json: true,
      signal: ctx.signal,
    },
  );
  const parsed = parseJsonResponse<{ answer: string; follow_up_tasks?: string[] }>(res.text);
  return { answer: parsed.answer, follow_up_tasks: parsed.follow_up_tasks ?? [] };
};

export const HANDLERS: Record<TaskKind, Handler> = {
  plan,
  design,
  implement,
  review,
  deliver,
  deploy,
  research,
  custom: research,
};

export type { Spec };
