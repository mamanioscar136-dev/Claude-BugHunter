import "server-only";
import { NextResponse } from "next/server";
import { ZodError, type ZodType } from "zod";
import { getSessionUser, type SessionUser } from "./auth";
import { redact } from "../security/redact";

export class HttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

/** Envoltorio de rutas API: autenticación obligatoria, validación y errores sin filtrar secretos. */
export function apiRoute<P = Record<string, string>>(
  handler: (ctx: { req: Request; user: SessionUser; params: P }) => Promise<unknown>,
) {
  return async (req: Request, routeCtx: { params: Promise<P> }) => {
    try {
      const user = await getSessionUser();
      if (!user) return NextResponse.json({ error: "No autenticado" }, { status: 401 });
      if (req.method !== "GET") {
        // Protección CSRF: solo peticiones del mismo origen
        const origin = req.headers.get("origin");
        const host = req.headers.get("host");
        if (origin && host && new URL(origin).host !== host) return NextResponse.json({ error: "Origen no permitido" }, { status: 403 });
      }
      const out = await handler({ req, user, params: (await routeCtx?.params) ?? ({} as P) });
      return NextResponse.json(out ?? { ok: true });
    } catch (e) {
      if (e instanceof HttpError) return NextResponse.json({ error: e.message }, { status: e.status });
      if (e instanceof ZodError) return NextResponse.json({ error: "Datos inválidos", issues: e.issues.map((i) => `${i.path.join(".")}: ${i.message}`) }, { status: 400 });
      const msg = (e as Error).message ?? "Error";
      if (/row-level security|permission denied|Permisos insuficientes/.test(msg)) return NextResponse.json({ error: "Permiso denegado" }, { status: 403 });
      if (/no encontrad|not found/i.test(msg)) return NextResponse.json({ error: redact(msg) }, { status: 404 });
      console.error("[api]", redact(msg));
      return NextResponse.json({ error: "Error interno" }, { status: 500 });
    }
  };
}

export async function parseBody<T>(req: Request, schema: ZodType<T>): Promise<T> {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    throw new HttpError(400, "JSON inválido");
  }
  return schema.parse(body);
}

export async function requireRole(db: { query: (q: string, v?: unknown[]) => Promise<{ rows: { role: string }[] }> }, userId: string, roles: string[]) {
  const r = await db.query("select role from public.profiles where id = $1", [userId]);
  if (!r.rows[0] || !roles.includes(r.rows[0].role)) throw new HttpError(403, "Permisos insuficientes");
}
