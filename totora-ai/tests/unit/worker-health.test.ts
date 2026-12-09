import { describe, expect, it } from "vitest";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Worker } from "../../worker/index";
import type { Services } from "../../src/lib/agents/context";

/** Base de datos de prueba: responde a todo hasta que se "cae". */
function fakeDb() {
  const state = { down: false, heartbeats: 0 };
  const db = {
    async query(sql: string) {
      if (state.down) throw new Error("connection terminated");
      if (sql.includes("worker_heartbeat")) state.heartbeats++;
      if (sql.includes("claim_tasks")) return { rows: [] };
      return { rows: [{ n: 0 }] };
    },
  } as unknown as Services["db"];
  return { db, state };
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("salud del worker", () => {
  it("escribe el archivo de vida solo tras latidos correctos y avisa cuando la base de datos no vuelve", async () => {
    const healthFile = path.join(mkdtempSync(path.join(tmpdir(), "wh-")), "alive");
    const { db, state } = fakeDb();
    const reasons: string[] = [];
    const w = new Worker({
      workerId: "health-test",
      pollMs: 10_000,
      heartbeatMs: 20,
      healthFile,
      maxHeartbeatFailures: 3,
      onUnrecoverable: (r) => reasons.push(r),
      log: () => {},
      services: { db, sandboxEnabled: false },
    });

    await w.start();
    expect(existsSync(healthFile)).toBe(true);
    await wait(80);
    const lastOk = Number(readFileSync(healthFile, "utf8"));
    expect(Date.now() - lastOk).toBeLessThan(1000);
    expect(state.heartbeats).toBeGreaterThan(1);
    expect(reasons).toEqual([]);

    state.down = true;
    await wait(150);
    // Sin latidos correctos el archivo deja de actualizarse (el HEALTHCHECK lo verá viejo)…
    expect(Number(readFileSync(healthFile, "utf8"))).toBeLessThanOrEqual(Date.now() - 100);
    // …y tras 3 fallos seguidos el worker pide salir.
    expect(reasons.length).toBeGreaterThan(0);
    expect(reasons[0]).toMatch(/3 latidos seguidos fallidos/);

    state.down = false;
    await w.stop(100);
  });

  it("un fallo aislado no provoca la salida: el contador se reinicia al recuperar la conexión", async () => {
    const { db, state } = fakeDb();
    const reasons: string[] = [];
    const w = new Worker({
      workerId: "health-test-2",
      pollMs: 10_000,
      heartbeatMs: 20,
      maxHeartbeatFailures: 3,
      onUnrecoverable: (r) => reasons.push(r),
      log: () => {},
      services: { db, sandboxEnabled: false },
    });
    await w.start();
    for (let i = 0; i < 4; i++) {
      state.down = true;
      await wait(30); // ~1 fallo
      state.down = false;
      await wait(50); // latidos correctos
    }
    expect(reasons).toEqual([]);
    await w.stop(100);
  });
});

describe("pool de Postgres", () => {
  it("una conexión inactiva cortada por el servidor no tumba el proceso", async () => {
    process.env.DATABASE_URL ??= "postgres://postgres:postgres@localhost:5432/postgres";
    const { getPool } = await import("../../src/lib/db");
    const pool = getPool();
    expect(pool.listenerCount("error")).toBeGreaterThan(0);
    // Sin manejador, emit("error") lanzaría la excepción (Unhandled 'error' event).
    expect(() => pool.emit("error", new Error("terminating connection due to administrator command"))).not.toThrow();
  });
});
