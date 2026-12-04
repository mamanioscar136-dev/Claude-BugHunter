import { ActionButton } from "@/components/client";
import { SettingsForm } from "@/components/forms";
import { Card, PageHeader, btnCls, btnDangerCls } from "@/components/ui";
import { AVAILABLE_MODELS } from "@/lib/ai/pricing";
import { config } from "@/lib/config";
import { requireUser } from "@/lib/server/auth";
import { getSettings } from "@/lib/server/queries";

export const metadata = { title: "Configuración" };

export default async function SettingsPage() {
  const user = await requireUser();
  const { settings, profile } = await getSettings(user.id);
  const canEdit = ["owner", "admin"].includes(profile?.role);
  const providers = [
    { name: "OpenAI", ok: !!config.openaiApiKey },
    { name: "Anthropic Claude", ok: !!config.anthropicApiKey },
    { name: "Compatible OpenAI", ok: !!config.compatibleBaseUrl },
    { name: "GitHub App", ok: !!(config.githubAppId && config.githubAppPrivateKey) },
    { name: "Vercel", ok: !!config.vercelToken },
  ];
  return (
    <>
      <PageHeader title="Configuración" subtitle={`Rol: ${profile?.role ?? "—"}`} />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <Card title="Estado del agente">
          <p className="mb-3 text-sm">El agente está <strong className={settings.agent_paused ? "text-warn" : "text-accent"}>{settings.agent_paused ? "en pausa" : "activo"}</strong>. En pausa, el worker no reclama nuevas tareas (las que están en curso terminan).</p>
          {canEdit && (settings.agent_paused
            ? <ActionButton url="/api/settings" method="PATCH" body={{ agent_paused: false }} className={btnCls}>Activar agente</ActionButton>
            : <ActionButton url="/api/settings" method="PATCH" body={{ agent_paused: true }} className={btnDangerCls} confirm="¿Pausar el agente?">Pausar agente</ActionButton>)}
        </Card>
        <Card title="Modelo, presupuestos y concurrencia" className="xl:col-span-2">
          {canEdit ? <SettingsForm settings={settings} models={AVAILABLE_MODELS} /> : <p className="text-sm text-muted">Solo owner/admin pueden modificar la configuración.</p>}
        </Card>
        <Card title="Proveedores configurados en el servidor" className="xl:col-span-3">
          <p className="mb-3 text-xs text-muted">Las claves viven solo en variables de entorno del backend y del worker; nunca se envían al navegador.</p>
          <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
            {providers.map((p) => (
              <li key={p.name} className="flex items-center gap-2 rounded-lg border border-line px-3 py-2 text-sm">
                <span className={`h-2 w-2 rounded-full ${p.ok ? "bg-accent" : "bg-zinc-600"}`} /> {p.name}
                <span className="ml-auto text-xs text-muted">{p.ok ? "listo" : "sin configurar"}</span>
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </>
  );
}
