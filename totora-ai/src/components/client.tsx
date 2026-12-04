"use client";
import { useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";

/** Refresca los Server Components periódicamente (progreso de tareas en vivo). */
export function AutoRefresh({ seconds = 5 }: { seconds?: number }) {
  const router = useRouter();
  useEffect(() => {
    const t = setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, seconds * 1000);
    return () => clearInterval(t);
  }, [router, seconds]);
  return null;
}

export async function apiCall(url: string, method: string, body?: unknown) {
  const res = await fetch(url, {
    method,
    headers: body ? { "content-type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error([data.error, ...(data.issues ?? [])].filter(Boolean).join(" · ") || `Error ${res.status}`);
  return data;
}

/** Botón que llama a una API y refresca la vista; con confirmación opcional. */
export function ActionButton({
  url, method = "POST", body, children, className, confirm: confirmText,
}: { url: string; method?: string; body?: unknown; children: ReactNode; className: string; confirm?: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  return (
    <span className="inline-flex flex-col gap-1">
      <button
        className={className}
        disabled={busy}
        onClick={async () => {
          if (confirmText && !window.confirm(confirmText)) return;
          setBusy(true);
          setErr(null);
          try {
            await apiCall(url, method, body);
            router.refresh();
          } catch (e) {
            setErr((e as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        {busy ? "…" : children}
      </button>
      {err && <span role="alert" className="text-xs text-danger">{err}</span>}
    </span>
  );
}

export function ServiceWorkerRegister() {
  useEffect(() => {
    if ("serviceWorker" in navigator && process.env.NODE_ENV === "production") {
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    }
  }, []);
  return null;
}
