import { LoginForm } from "./form";
import { supabaseConfigured } from "@/lib/server/auth";

export const metadata = { title: "Acceso" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  const configured = supabaseConfigured();
  return (
    <main className="grid min-h-screen place-items-center px-4">
      <div className="w-full max-w-sm rounded-2xl border border-line bg-panel p-6">
        <div className="mb-6 text-center">
          <div className="mx-auto mb-3 grid h-12 w-12 place-items-center rounded-xl bg-accent/15 font-mono text-xl text-accent">T</div>
          <h1 className="text-xl font-semibold">TOTORA <span className="text-accent">AI</span></h1>
          <p className="mt-1 text-sm text-muted">Agente autónomo de desarrollo de software</p>
        </div>
        {error === "link" && (
          <p role="alert" className="mb-3 rounded-lg border border-warn/40 bg-warn/10 p-3 text-sm text-warn">
            El enlace no es válido o caducó. Pide uno nuevo; ábrelo en el mismo navegador donde lo pediste.
          </p>
        )}
        {configured ? (
          <LoginForm url={process.env.NEXT_PUBLIC_SUPABASE_URL!} anonKey={process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!} />
        ) : (
          <p role="alert" className="rounded-lg border border-warn/40 bg-warn/10 p-3 text-sm text-warn">
            Supabase no está configurado. Define NEXT_PUBLIC_SUPABASE_URL y NEXT_PUBLIC_SUPABASE_ANON_KEY (ver docs/DESPLIEGUE.md).
          </p>
        )}
      </div>
    </main>
  );
}
