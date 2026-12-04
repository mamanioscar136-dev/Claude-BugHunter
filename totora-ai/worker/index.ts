/**
 * TOTORA AI — worker persistente (fuera de funciones serverless).
 * Reclama tareas de la cola de Postgres (FOR UPDATE SKIP LOCKED), mantiene
 * leases con heartbeat, recupera tareas interrumpidas, encola programaciones
 * y se apaga de forma ordenada con SIGTERM/SIGINT.
 */
import { hostname } from "node:os";
import { randomUUID } from "node:crypto";
import { getPool } from "../src/lib/db";
import { config } from "../src/lib/config";
import { dockerAvailable } from "../src/lib/sandbox";
import { executeTask } from "../src/lib/agents/runner";
import type { Services, TaskRow } from "../src/lib/agents/context";

const VERSION = "0.1.0";
const LEASE_SECONDS = 120;

export interface WorkerOptions {
  workerId?: string;
  concurrency?: number;
  pollMs?: number;
  services?: Partial<Services>;
  log?: (msg: string) => void;
}

export class Worker {
  readonly id: string;
  private active = new Map<string, Promise<unknown>>();
  private stopping = false;
  private timers: NodeJS.Timeout[] = [];
  private services!: Services;
  private readonly log: (msg: string) => void;

  constructor(private readonly opts: WorkerOptions = {}) {
    this.id = opts.workerId ?? `${hostname()}-${randomUUID().slice(0, 8)}`;
    this.log = opts.log ?? ((m) => console.log(`[worker ${this.id}] ${new Date().toISOString()} ${m}`));
    this.services = { db: opts.services?.db ?? getPool(), sandboxEnabled: false, ...opts.services } as Services;
  }

  get activeCount() {
    return this.active.size;
  }

  async start() {
    if (this.opts.services?.sandboxEnabled === undefined) {
      this.services.sandboxEnabled = config.sandboxRuntime === "docker" && (await dockerAvailable());
    }
    this.log(`iniciado (concurrencia ${this.concurrency}, sandbox ${this.services.sandboxEnabled ? "docker" : "NO disponible"})`);
    await this.heartbeat();
    await this.maintenance();
    this.timers.push(setInterval(() => this.heartbeat().catch((e) => this.log(`heartbeat error: ${e.message}`)), 15_000));
    this.timers.push(setInterval(() => this.maintenance().catch((e) => this.log(`mantenimiento error: ${e.message}`)), 30_000));
    this.timers.push(setInterval(() => this.tick().catch((e) => this.log(`tick error: ${e.message}`)), this.opts.pollMs ?? config.workerPollMs));
  }

  private get concurrency() {
    return this.opts.concurrency ?? config.workerConcurrency;
  }

  async heartbeat(status: "running" | "draining" | "stopped" = this.stopping ? "draining" : "running") {
    await this.services.db.query("select public.worker_heartbeat($1,$2,$3,$4,$5)", [this.id, hostname(), VERSION, this.active.size, status]);
  }

  /** Recuperación de leases expirados + programaciones vencidas. */
  async maintenance() {
    const rec = await this.services.db.query("select public.recover_expired_leases() as n");
    if (rec.rows[0].n > 0) this.log(`recuperadas ${rec.rows[0].n} tarea(s) interrumpidas`);
    const sch = await this.services.db.query("select public.enqueue_due_schedules() as n");
    if (sch.rows[0].n > 0) this.log(`encoladas ${sch.rows[0].n} programación(es)`);
  }

  /** Un ciclo de sondeo: reclama tantas tareas como huecos libres haya. */
  async tick(): Promise<string[]> {
    if (this.stopping) return [];
    const free = this.concurrency - this.active.size;
    if (free <= 0) return [];
    const r = await this.services.db.query("select * from public.claim_tasks($1,$2,$3)", [this.id, free, LEASE_SECONDS]);
    const ids: string[] = [];
    for (const task of r.rows as TaskRow[]) {
      ids.push(task.id);
      this.log(`ejecutando ${task.id} [${task.kind}/${task.assigned_agent}] ${task.title}`);
      const p = executeTask(task, this.id, this.services, LEASE_SECONDS)
        .then((o) => this.log(`tarea ${task.id} -> ${o.status}${o.error ? ` (${o.error})` : ""}`))
        .catch((e) => this.log(`tarea ${task.id} error inesperado: ${e.message}`))
        .finally(() => this.active.delete(task.id));
      this.active.set(task.id, p);
    }
    return ids;
  }

  async drain() {
    await Promise.allSettled([...this.active.values()]);
  }

  async stop(timeoutMs = 60_000) {
    this.stopping = true;
    this.log(`deteniendo; esperando ${this.active.size} tarea(s)`);
    await this.heartbeat("draining").catch(() => {});
    await Promise.race([this.drain(), new Promise((r) => setTimeout(r, timeoutMs))]);
    for (const t of this.timers) clearInterval(t);
    await this.heartbeat("stopped").catch(() => {});
  }
}

if (require.main === module) {
  const w = new Worker();
  w.start().catch((e) => {
    console.error(`No se pudo iniciar el worker: ${e.message}`);
    process.exit(1);
  });
  const shutdown = async (sig: string) => {
    console.log(`señal ${sig} recibida`);
    await w.stop();
    await getPool().end();
    process.exit(0);
  };
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));
}
