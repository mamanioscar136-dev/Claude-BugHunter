"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";

export const NAV = [
  { href: "/", label: "Inicio", icon: "⌂" },
  { href: "/chat", label: "Chat con TOTORA AI", icon: "✦" },
  { href: "/proyectos", label: "Mis proyectos", icon: "▦" },
  { href: "/proyectos/nuevo", label: "Crear proyecto", icon: "+" },
  { href: "/agentes", label: "Agentes", icon: "◎" },
  { href: "/tareas", label: "Tareas automáticas", icon: "≡" },
  { href: "/memoria", label: "Memoria", icon: "◈" },
  { href: "/github", label: "GitHub", icon: "⑂" },
  { href: "/despliegues", label: "Despliegues", icon: "▲" },
  { href: "/pruebas", label: "Pruebas", icon: "✓" },
  { href: "/errores", label: "Errores", icon: "!" },
  { href: "/consumo", label: "Consumo de IA", icon: "$" },
  { href: "/configuracion", label: "Configuración", icon: "⚙" },
  { href: "/seguridad", label: "Seguridad", icon: "⛨" },
];

function isActive(path: string, href: string) {
  if (href === "/") return path === "/";
  if (href === "/proyectos") return path === "/proyectos" || (path.startsWith("/proyectos/") && !path.startsWith("/proyectos/nuevo"));
  return path === href || path.startsWith(`${href}/`);
}

export function Sidebar({ email }: { email: string | null }) {
  const path = usePathname();
  const [open, setOpen] = useState(false);
  const nav = (
    <nav className="flex flex-col gap-0.5" aria-label="Navegación principal">
      {NAV.map((n) => {
        const active = isActive(path, n.href);
        return (
          <Link
            key={n.href}
            href={n.href}
            onClick={() => setOpen(false)}
            aria-current={active ? "page" : undefined}
            className={`flex items-center gap-3 rounded-lg px-3 py-2 text-sm transition-colors ${active ? "bg-accent/10 text-accent" : "text-muted hover:bg-panel-2 hover:text-text"}`}
          >
            <span className="w-4 text-center font-mono" aria-hidden>{n.icon}</span>
            {n.label}
          </Link>
        );
      })}
    </nav>
  );
  const brand = (
    <Link href="/" className="flex items-center gap-2 px-3 py-1">
      <span className="grid h-8 w-8 place-items-center rounded-lg bg-accent/15 font-mono text-accent">T</span>
      <span className="font-semibold tracking-wide">TOTORA <span className="text-accent">AI</span></span>
    </Link>
  );
  const footer = (
    <div className="mt-auto border-t border-line px-3 pt-3 text-xs text-muted">
      <div className="truncate" title={email ?? ""}>{email}</div>
      <form action="/auth/signout" method="post" className="mt-2">
        <button className="hover:text-text">Cerrar sesión</button>
      </form>
    </div>
  );
  return (
    <>
      <header className="sticky top-0 z-30 flex items-center justify-between border-b border-line bg-bg/90 px-4 py-3 backdrop-blur lg:hidden">
        {brand}
        <button aria-label="Abrir menú" aria-expanded={open} onClick={() => setOpen(!open)} className="rounded-lg border border-line px-3 py-1.5 text-sm">
          {open ? "Cerrar" : "Menú"}
        </button>
      </header>
      {open && (
        <div className="fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true">
          <div className="absolute inset-0 bg-black/60" onClick={() => setOpen(false)} />
          <aside className="absolute inset-y-0 left-0 flex w-72 flex-col gap-4 overflow-y-auto border-r border-line bg-panel p-3">
            {brand}
            {nav}
            {footer}
          </aside>
        </div>
      )}
      <aside className="sticky top-0 hidden h-screen w-64 shrink-0 flex-col gap-4 overflow-y-auto border-r border-line bg-panel p-3 lg:flex">
        {brand}
        {nav}
        {footer}
      </aside>
    </>
  );
}
