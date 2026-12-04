import { NextResponse } from "next/server";
import { getPool } from "@/lib/db";

export const dynamic = "force-dynamic";

/** Salud pública mínima: no expone datos de usuarios ni configuración. */
export async function GET() {
  try {
    const r = await getPool().query("select max(last_seen_at) last_seen from public.worker_heartbeats where status <> 'stopped'");
    const last = r.rows[0]?.last_seen ? new Date(r.rows[0].last_seen) : null;
    const workerOk = !!last && Date.now() - last.getTime() < 60_000;
    return NextResponse.json({ ok: true, database: "ok", worker: workerOk ? "ok" : "stale" }, { status: workerOk ? 200 : 503 });
  } catch {
    return NextResponse.json({ ok: false, database: "error" }, { status: 503 });
  }
}
