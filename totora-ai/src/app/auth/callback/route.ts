import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { createServerClient } from "@supabase/ssr";

/** ¿El token viene de un enlace de recuperación de contraseña? (claim `amr` de Supabase Auth). */
export function isRecoverySession(accessToken: string): boolean {
  try {
    const payload = JSON.parse(Buffer.from(accessToken.split(".")[1], "base64url").toString("utf8"));
    return Array.isArray(payload.amr) && payload.amr.some((a: { method?: string }) => a?.method === "recovery");
  } catch {
    return false;
  }
}

/**
 * Intercambia el código de confirmación de email / recuperación de contraseña por una sesión.
 * Si viene de "¿Olvidaste tu contraseña?", lleva a /auth/new-password para elegir otra.
 */
export async function GET(request: Request) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get("code");
  if (code && process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY) {
    const store = await cookies();
    const supabase = createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY, {
      cookies: { getAll: () => store.getAll(), setAll: (l) => l.forEach(({ name, value, options }) => store.set(name, value, options)) },
    });
    const { data, error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) {
      const recovery = data.session ? isRecoverySession(data.session.access_token) : false;
      return NextResponse.redirect(`${origin}${recovery ? "/auth/new-password" : "/"}`);
    }
    return NextResponse.redirect(`${origin}/login?error=link`);
  }
  return NextResponse.redirect(`${origin}/login`);
}
