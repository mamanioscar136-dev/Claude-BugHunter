import type { ReactNode } from "react";
import { STATUS_LABEL_ES, type TaskStatus } from "@/lib/tasks/states";

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: string; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-muted">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

export function Card({ title, children, className = "", right }: { title?: string; children: ReactNode; className?: string; right?: ReactNode }) {
  return (
    <section className={`min-w-0 rounded-xl border border-line bg-panel p-4 ${className}`}>
      {title && (
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 className="text-sm font-medium uppercase tracking-wide text-muted">{title}</h2>
          {right}
        </div>
      )}
      {children}
    </section>
  );
}

export function Stat({ label, value, hint, tone = "default" }: { label: string; value: ReactNode; hint?: string; tone?: "default" | "ok" | "warn" | "danger" }) {
  const color = { default: "text-text", ok: "text-accent", warn: "text-warn", danger: "text-danger" }[tone];
  return (
    <div className="rounded-xl border border-line bg-panel p-4">
      <div className="text-xs uppercase tracking-wide text-muted">{label}</div>
      <div className={`mt-1 text-2xl font-semibold tabular-nums ${color}`}>{value}</div>
      {hint && <div className="mt-1 text-xs text-muted">{hint}</div>}
    </div>
  );
}

const STATUS_STYLE: Record<string, string> = {
  CREATED: "bg-slate-700/40 text-slate-300",
  PLANNING: "bg-sky-500/15 text-sky-300",
  QUEUED: "bg-slate-500/20 text-slate-200",
  RUNNING: "bg-cyan-500/15 text-cyan-300",
  TESTING: "bg-violet-500/15 text-violet-300",
  REVIEW: "bg-indigo-500/15 text-indigo-300",
  WAITING_APPROVAL: "bg-amber-500/15 text-amber-300",
  COMPLETED: "bg-emerald-500/15 text-emerald-300",
  FAILED: "bg-red-500/15 text-red-300",
  CANCELLED: "bg-zinc-600/30 text-zinc-400",
  passed: "bg-emerald-500/15 text-emerald-300",
  failed: "bg-red-500/15 text-red-300",
  error: "bg-red-500/15 text-red-300",
  skipped: "bg-zinc-600/30 text-zinc-400",
  pending: "bg-amber-500/15 text-amber-300",
  approved: "bg-emerald-500/15 text-emerald-300",
  rejected: "bg-red-500/15 text-red-300",
  allowed: "bg-emerald-500/10 text-emerald-300",
  denied: "bg-red-500/15 text-red-300",
  approval_required: "bg-amber-500/15 text-amber-300",
  ok: "bg-emerald-500/15 text-emerald-300",
  blocked: "bg-amber-500/15 text-amber-300",
  READY: "bg-emerald-500/15 text-emerald-300",
  BUILDING: "bg-cyan-500/15 text-cyan-300",
  ERROR: "bg-red-500/15 text-red-300",
};

export function Badge({ value, label }: { value: string; label?: string }) {
  const text = label ?? STATUS_LABEL_ES[value as TaskStatus] ?? value;
  return <span className={`inline-flex items-center whitespace-nowrap rounded-md px-2 py-0.5 text-xs font-medium ${STATUS_STYLE[value] ?? "bg-slate-700/40 text-slate-300"}`}>{text}</span>;
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="rounded-lg border border-dashed border-line p-6 text-center text-sm text-muted">{children}</div>;
}

export function Table({ head, children }: { head: string[]; children: ReactNode }) {
  return (
    <div className="-mx-4 overflow-x-auto px-4">
      <table className="w-full min-w-[560px] text-left text-sm">
        <thead>
          <tr className="border-b border-line text-xs uppercase tracking-wide text-muted">
            {head.map((h) => (
              <th key={h} className="py-2 pr-3 font-medium">{h}</th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-line/60">{children}</tbody>
      </table>
    </div>
  );
}

export const td = "py-2 pr-3 align-top";

export function fmtDate(d: string | Date | null | undefined) {
  if (!d) return "—";
  return new Intl.DateTimeFormat("es", { dateStyle: "short", timeStyle: "short" }).format(new Date(d));
}

export function fmtUsd(n: number | string | null | undefined, digits = 4) {
  return `$${Number(n ?? 0).toFixed(digits)}`;
}

export function fmtDuration(ms: number | string | null | undefined) {
  if (ms === null || ms === undefined) return "—";
  const s = Math.round(Number(ms) / 1000);
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
}

export const inputCls = "w-full rounded-lg border border-line bg-panel-2 px-3 py-2 text-sm outline-none focus:border-accent";
export const btnCls = "inline-flex items-center justify-center gap-2 rounded-lg bg-accent px-3 py-2 text-sm font-medium text-black hover:brightness-110 disabled:opacity-50";
export const btnGhostCls = "inline-flex items-center justify-center gap-2 rounded-lg border border-line px-3 py-2 text-sm hover:bg-panel-2 disabled:opacity-50";
export const btnDangerCls = "inline-flex items-center justify-center gap-2 rounded-lg border border-danger/50 px-3 py-2 text-sm text-danger hover:bg-danger/10 disabled:opacity-50";
