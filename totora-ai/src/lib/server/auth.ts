import "server-only";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { createServerClient } from "@supabase/ssr";
import { jwtVerify } from "jose";
import { config } from "../config";

export interface SessionUser {
  id: string;
  email: string | null;
}

export function supabaseConfigured() {
  return Boolean(config.supabaseUrl && config.supabaseAnonKey);
}

async function serverClient() {
  const store = await cookies();
  return createServerClient(config.supabaseUrl!, config.supabaseAnonKey!, {
    cookies: {
      getAll: () => store.getAll(),
      setAll: (list) => {
        try {
          list.forEach(({ name, value, options }) => store.set(name, value, options));
        } catch {
          /* en Server Components no se pueden escribir cookies; el proxy refresca la sesión */
        }
      },
    },
  });
}

/**
 * Usuario autenticado verificado criptográficamente:
 *  - con SUPABASE_JWT_SECRET (HS256) se verifica localmente con jose,
 *  - si no, supabase.auth.getClaims() (JWKS asimétricas o validación remota).
 */
export async function getSessionUser(): Promise<SessionUser | null> {
  if (!supabaseConfigured()) return null;
  const supabase = await serverClient();
  if (config.supabaseJwtSecret) {
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (!token) return null;
    try {
      const { payload } = await jwtVerify(token, new TextEncoder().encode(config.supabaseJwtSecret), { audience: "authenticated", algorithms: ["HS256"] });
      return payload.sub ? { id: payload.sub, email: (payload.email as string) ?? null } : null;
    } catch {
      return null;
    }
  }
  const { data, error } = await supabase.auth.getClaims();
  if (error || !data?.claims?.sub) return null;
  return { id: data.claims.sub, email: (data.claims.email as string) ?? null };
}

export async function requireUser(): Promise<SessionUser> {
  const u = await getSessionUser();
  if (!u) redirect("/login");
  return u;
}
