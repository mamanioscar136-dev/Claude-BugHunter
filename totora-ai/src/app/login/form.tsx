"use client";
import { createBrowserClient } from "@supabase/ssr";
import { useState } from "react";
import { btnCls, inputCls } from "@/components/ui";

export function LoginForm({ url, anonKey }: { url: string; anonKey: string }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [mode, setMode] = useState<"login" | "signup" | "reset">("login");
  const [msg, setMsg] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    const supabase = createBrowserClient(url, anonKey);
    if (mode === "reset") {
      const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: `${location.origin}/auth/callback` });
      setBusy(false);
      if (error) return setMsg({ tone: "err", text: error.message });
      // Mismo mensaje exista o no la cuenta, para no revelar qué correos están registrados.
      return setMsg({ tone: "ok", text: "Si hay una cuenta con ese correo, te enviamos un enlace. Ábrelo en este mismo navegador." });
    }
    const { error } =
      mode === "login"
        ? await supabase.auth.signInWithPassword({ email, password })
        : await supabase.auth.signUp({ email, password, options: { emailRedirectTo: `${location.origin}/auth/callback` } });
    setBusy(false);
    if (error) {
      const text = /invalid login credentials/i.test(error.message) ? "Correo o contraseña incorrectos." : error.message;
      return setMsg({ tone: "err", text });
    }
    if (mode === "signup") return setMsg({ tone: "ok", text: "Cuenta creada. Revisa tu correo para confirmarla." });
    const next = new URLSearchParams(location.search).get("next");
    location.href = next && next.startsWith("/") && !next.startsWith("//") ? next : "/";
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-3">
      <label className="text-sm">
        Correo
        <input className={`${inputCls} mt-1`} type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
      </label>
      {mode !== "reset" && <label className="text-sm">
        Contraseña
        <input className={`${inputCls} mt-1`} type="password" autoComplete={mode === "login" ? "current-password" : "new-password"} minLength={8} required value={password} onChange={(e) => setPassword(e.target.value)} />
      </label>}
      <button className={btnCls} disabled={busy}>{busy ? "…" : mode === "login" ? "Entrar" : mode === "signup" ? "Crear cuenta" : "Enviar enlace"}</button>
      <button type="button" className="text-sm text-muted hover:text-text" onClick={() => { setMode(mode === "login" ? "signup" : "login"); setMsg(null); }}>
        {mode === "login" ? "¿No tienes cuenta? Regístrate" : "¿Ya tienes cuenta? Inicia sesión"}
      </button>
      {mode === "login" && (
        <button type="button" className="text-sm text-muted hover:text-text" onClick={() => { setMode("reset"); setMsg(null); }}>
          ¿Olvidaste tu contraseña?
        </button>
      )}
      {msg && <p role="alert" className={`text-sm ${msg.tone === "ok" ? "text-accent" : "text-danger"}`}>{msg.text}</p>}
    </form>
  );
}
