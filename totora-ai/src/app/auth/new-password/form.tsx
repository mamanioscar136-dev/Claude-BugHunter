"use client";
import { createBrowserClient } from "@supabase/ssr";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { btnCls, inputCls } from "@/components/ui";

export function NewPasswordForm({ url, anonKey }: { url: string; anonKey: string }) {
  const [password, setPassword] = useState("");
  const [repeat, setRepeat] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const router = useRouter();

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (password !== repeat) return setMsg("Las contraseñas no coinciden.");
    setBusy(true);
    setMsg(null);
    const { error } = await createBrowserClient(url, anonKey).auth.updateUser({ password });
    setBusy(false);
    if (error) {
      return setMsg(
        /session/i.test(error.message)
          ? "El enlace caducó o se abrió en otro navegador. Pide uno nuevo desde la pantalla de acceso."
          : error.message,
      );
    }
    router.replace("/");
    router.refresh();
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-3">
      <label className="text-sm">
        Nueva contraseña
        <input className={`${inputCls} mt-1`} type="password" autoComplete="new-password" minLength={8} required value={password} onChange={(e) => setPassword(e.target.value)} />
      </label>
      <label className="text-sm">
        Repítela
        <input className={`${inputCls} mt-1`} type="password" autoComplete="new-password" minLength={8} required value={repeat} onChange={(e) => setRepeat(e.target.value)} />
      </label>
      <button className={btnCls} disabled={busy}>{busy ? "…" : "Guardar y entrar"}</button>
      {msg && <p role="alert" className="text-sm text-danger">{msg}</p>}
    </form>
  );
}
