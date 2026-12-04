import { spawn } from "node:child_process";
import { mkdtemp, mkdir, writeFile, rm, chmod, readFile, readdir, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { redact } from "./security/redact";

/**
 * Ejecución aislada en contenedores Docker efímeros:
 *  - sin red por defecto (--network none); la red solo se habilita para instalar
 *    dependencias con scripts de instalación desactivados,
 *  - sin capacidades, sin escalada de privilegios, usuario sin privilegios,
 *  - sistema de ficheros raíz de solo lectura, límites de CPU/memoria/procesos,
 *  - ninguna variable de entorno del anfitrión (ni claves ni credenciales),
 *  - tiempo máximo con kill forzado.
 */
export const ALLOWED_IMAGES = ["node:22-alpine", "python:3.12-alpine"] as const;
export type SandboxImage = (typeof ALLOWED_IMAGES)[number];

export interface SandboxRunOptions {
  image: SandboxImage;
  command: string;
  workdir: string;
  timeoutMs?: number;
  network?: "none" | "egress";
  memoryMb?: number;
  cpus?: number;
}

export interface SandboxResult {
  exitCode: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  durationMs: number;
}

const MAX_OUTPUT = 200_000;

export function buildDockerArgs(name: string, o: SandboxRunOptions): string[] {
  if (!(ALLOWED_IMAGES as readonly string[]).includes(o.image)) throw new Error(`Imagen no permitida: ${o.image}`);
  if (!path.isAbsolute(o.workdir)) throw new Error("workdir debe ser absoluto");
  return [
    "run", "--rm", "--name", name,
    "--network", o.network === "egress" ? "bridge" : "none",
    "--memory", `${o.memoryMb ?? 1024}m`, "--memory-swap", `${o.memoryMb ?? 1024}m`,
    "--cpus", String(o.cpus ?? 1),
    "--pids-limit", "256",
    "--cap-drop", "ALL",
    "--security-opt", "no-new-privileges",
    "--read-only",
    "--tmpfs", "/tmp:rw,exec,size=512m",
    "--user", "1000:1000",
    "-e", "HOME=/tmp", "-e", "CI=1", "-e", "npm_config_cache=/tmp/.npm",
    "-v", `${o.workdir}:/work:rw`, "-w", "/work",
    o.image, "sh", "-c", o.command,
  ];
}

export async function runInSandbox(o: SandboxRunOptions): Promise<SandboxResult> {
  const name = `totora-sbx-${randomUUID().slice(0, 12)}`;
  const args = buildDockerArgs(name, o);
  const started = Date.now();
  return new Promise((resolve, reject) => {
    // env mínimo: el proceso docker no hereda secretos del worker
    const child = spawn("docker", args, { env: { PATH: process.env.PATH ?? "/usr/bin:/bin" } as unknown as NodeJS.ProcessEnv, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    child.stdout.on("data", (d) => { if (stdout.length < MAX_OUTPUT) stdout += d.toString(); });
    child.stderr.on("data", (d) => { if (stderr.length < MAX_OUTPUT) stderr += d.toString(); });
    const timer = setTimeout(() => {
      timedOut = true;
      spawn("docker", ["kill", name], { env: { PATH: process.env.PATH ?? "" } as unknown as NodeJS.ProcessEnv });
    }, o.timeoutMs ?? 300_000);
    child.on("error", (e) => { clearTimeout(timer); reject(e); });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ exitCode: code, stdout: redact(stdout), stderr: redact(stderr), timedOut, durationMs: Date.now() - started });
    });
  });
}

/** Normaliza y valida una ruta relativa dentro del espacio de trabajo. */
export function safeRelativePath(p: string): string {
  const norm = path.posix.normalize(p.replace(/\\/g, "/")).replace(/^\.\/+/, "");
  if (!norm || norm.startsWith("../") || norm === ".." || path.posix.isAbsolute(norm) || norm.split("/").includes(".git")) {
    throw new Error(`Ruta no permitida: ${p}`);
  }
  return norm;
}

export class Workspace {
  private constructor(readonly dir: string) {}

  static async create(prefix = "totora-ws-"): Promise<Workspace> {
    const base = process.env.SANDBOX_WORKDIR ?? tmpdir();
    await mkdir(base, { recursive: true });
    const dir = await mkdtemp(path.join(base, prefix));
    await chmod(dir, 0o777);
    return new Workspace(dir);
  }

  async write(rel: string, content: string) {
    const safe = safeRelativePath(rel);
    const full = path.join(this.dir, safe);
    await mkdir(path.dirname(full), { recursive: true, mode: 0o777 });
    await writeFile(full, content, { mode: 0o666 });
  }

  async read(rel: string): Promise<string> {
    return readFile(path.join(this.dir, safeRelativePath(rel)), "utf8");
  }

  async remove(rel: string) {
    await rm(path.join(this.dir, safeRelativePath(rel)), { force: true });
  }

  async list(sub = ""): Promise<string[]> {
    const out: string[] = [];
    const walk = async (d: string, prefix: string) => {
      for (const e of await readdir(d)) {
        if (e === "node_modules" || e === ".git" || e === ".deps" || e === "__pycache__") continue;
        const full = path.join(d, e);
        const rel = prefix ? `${prefix}/${e}` : e;
        if ((await stat(full)).isDirectory()) await walk(full, rel);
        else out.push(rel);
      }
    };
    await walk(path.join(this.dir, sub), sub);
    return out.sort();
  }

  async destroy() {
    await rm(this.dir, { recursive: true, force: true });
  }
}

export async function dockerAvailable(): Promise<boolean> {
  return new Promise((resolve) => {
    const p = spawn("docker", ["info", "--format", "{{.ServerVersion}}"], { stdio: "ignore" });
    p.on("error", () => resolve(false));
    p.on("close", (c) => resolve(c === 0));
  });
}
