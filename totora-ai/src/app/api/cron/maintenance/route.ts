import { NextResponse } from "next/server";
import { getPool } from "@/lib/db";
import { config } from "@/lib/config";

export const dynamic = "force-dynamic";

/**
 * Vercel Cron (ver vercel.json). Complementa al worker persistente, no lo sustituye:
 * recupera leases expirados, encola programaciones y alerta si el worker no late.
 */
export async function GET(req: Request) {
  if (!config.cronSecret || req.headers.get("authorization") !== `Bearer ${config.cronSecret}`) {
    return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  }
  const pool = getPool();
  const recovered = (await pool.query("select public.recover_expired_leases() n")).rows[0].n;
  const scheduled = (await pool.query("select public.enqueue_due_schedules() n")).rows[0].n;
  const hb = (await pool.query("select max(last_seen_at) last from public.worker_heartbeats where status <> 'stopped'")).rows[0].last;
  const workerStale = !hb || Date.now() - new Date(hb).getTime() > 120_000;
  const queued = (await pool.query("select count(*)::int n from public.tasks where status = 'QUEUED' and run_after <= now()")).rows[0].n;
  let alerted = false;
  if (workerStale && queued > 0 && process.env.ALERT_WEBHOOK_URL) {
    const r = await fetch(process.env.ALERT_WEBHOOK_URL, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: `⚠️ TOTORA AI: el worker no responde y hay ${queued} tarea(s) en cola.` }),
    }).catch(() => null);
    alerted = !!r?.ok;
  }
  await pool.query("insert into public.audit_log (owner_id, actor, action, decision, details) values (null, 'system:cron', 'maintenance', 'allowed', $1)", [
    JSON.stringify({ recovered, scheduled, workerStale, queued, alerted }),
  ]);
  return NextResponse.json({ recovered, scheduled, workerStale, queued, alerted });
}
