import { NewPasswordForm } from "./form";
import { supabaseConfigured } from "@/lib/server/auth";

export const metadata = { title: "Nueva contraseña" };

export default function NewPasswordPage() {
  return (
    <main className="grid min-h-screen place-items-center px-4">
      <div className="w-full max-w-sm rounded-2xl border border-line bg-panel p-6">
        <h1 className="mb-4 text-center text-xl font-semibold">Elige una nueva contraseña</h1>
        {supabaseConfigured() ? (
          <NewPasswordForm url={process.env.NEXT_PUBLIC_SUPABASE_URL!} anonKey={process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!} />
        ) : (
          <p role="alert" className="text-sm text-warn">Supabase no está configurado.</p>
        )}
      </div>
    </main>
  );
}
