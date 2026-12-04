import { expect, test, type BrowserContext } from "@playwright/test";
import { SignJWT } from "jose";
import { Client } from "pg";
import { E2E_ENV } from "../../playwright.config";

async function db() {
  const c = new Client({ connectionString: E2E_ENV.DATABASE_URL });
  await c.connect();
  return c;
}

/** Crea un usuario real en auth.users (el trigger crea perfil y configuración) y una sesión firmada. */
async function login(context: BrowserContext, role: "owner" | "member" = "owner") {
  const c = await db();
  const email = `e2e-${Math.random().toString(36).slice(2)}@test.local`;
  const id = (await c.query("insert into auth.users (email) values ($1) returning id", [email])).rows[0].id as string;
  await c.query("update public.profiles set role = $2 where id = $1", [id, role]);
  await c.end();
  const now = Math.floor(Date.now() / 1000);
  const accessToken = await new SignJWT({ sub: id, email, role: "authenticated", aud: "authenticated" })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setIssuedAt(now)
    .setExpirationTime(now + 3600)
    .sign(new TextEncoder().encode(E2E_ENV.SUPABASE_JWT_SECRET));
  const session = {
    access_token: accessToken, refresh_token: "e2e-refresh", token_type: "bearer", expires_in: 3600, expires_at: now + 3600,
    user: { id, email, aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() },
  };
  await context.addCookies([{
    name: "sb-127-auth-token",
    value: `base64-${Buffer.from(JSON.stringify(session)).toString("base64url")}`,
    domain: "localhost", path: "/", httpOnly: false, sameSite: "Lax",
  }]);
  return { id, email };
}

test.describe("sin sesión", () => {
  test("la raíz redirige al login y el login se renderiza", async ({ page }) => {
    await page.goto("/");
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.getByRole("heading", { name: /TOTORA/ })).toBeVisible();
    await expect(page.getByLabel("Correo")).toBeVisible();
    await expect(page.getByLabel("Contraseña")).toBeVisible();
  });

  test("conserva la ruta solicitada en ?next=", async ({ page }) => {
    await page.goto("/tareas");
    await expect(page).toHaveURL(/\/login\?next=%2Ftareas$/);
  });

  test("las APIs responden 401 y el health es público", async ({ request }) => {
    expect((await request.post("/api/tasks", { data: { title: "x", objective: "y" } })).status()).toBe(401);
    const h = await request.get("/api/health");
    expect([200, 503]).toContain(h.status());
    expect((await h.json()).database).toBe("ok");
  });

  test("cron de mantenimiento exige el secreto", async ({ request }) => {
    expect((await request.get("/api/cron/maintenance")).status()).toBe(401);
    expect((await request.get("/api/cron/maintenance", { headers: { authorization: `Bearer ${E2E_ENV.CRON_SECRET}` } })).status()).toBe(200);
  });

  test("un token con firma inválida no da acceso", async ({ page, context }) => {
    await login(context);
    const [cookie] = await context.cookies();
    const s = JSON.parse(Buffer.from(cookie.value.slice(7), "base64url").toString());
    s.access_token = s.access_token.replace(/\.[^.]+$/, ".firmafalsa");
    await context.addCookies([{ ...cookie, value: `base64-${Buffer.from(JSON.stringify(s)).toString("base64url")}` }]);
    await page.goto("/");
    await expect(page).toHaveURL(/\/login/);
  });
});

test.describe("con sesión", () => {
  test("el panel muestra las 14 secciones del menú", async ({ page, context, isMobile }) => {
    await login(context);
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Inicio" })).toBeVisible();
    if (isMobile) await page.getByRole("button", { name: /menú/i }).click();
    const nav = page.getByRole("navigation");
    for (const item of ["Inicio", "Chat con TOTORA AI", "Mis proyectos", "Crear proyecto", "Agentes", "Tareas automáticas", "Memoria", "GitHub", "Despliegues", "Pruebas", "Errores", "Consumo de IA", "Configuración", "Seguridad"]) {
      await expect(nav.getByRole("link", { name: item, exact: true })).toBeVisible();
    }
  });

  test("todas las páginas cargan sin errores", async ({ page, context }) => {
    await login(context);
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    for (const path of ["/", "/chat", "/proyectos", "/proyectos/nuevo", "/agentes", "/tareas", "/memoria", "/github", "/despliegues", "/pruebas", "/errores", "/consumo", "/configuracion", "/seguridad"]) {
      const res = await page.goto(path);
      expect(res?.status(), path).toBe(200);
      await expect(page.locator("h1").first(), path).toBeVisible();
    }
    expect(errors).toEqual([]);
  });

  test("crear un proyecto desde el formulario lo persiste y encola su tarea inicial", async ({ page, context, isMobile }) => {
    test.skip(isMobile, "flujo cubierto en escritorio");
    const { id: userId } = await login(context);
    await page.goto("/proyectos/nuevo");
    const slug = `e2e-${Date.now()}`;
    await page.getByLabel("Nombre").fill("Tienda E2E");
    await page.getByLabel(/Identificador/).fill(slug);
    await page.getByLabel(/Qué quieres construir/).fill("Una tienda con carrito");
    await page.getByRole("button", { name: /Crear proyecto/ }).click();
    // con objetivo inicial, el panel abre directamente la tarea creada para seguir su progreso
    await expect(page).toHaveURL(/\/tareas\/[0-9a-f-]{36}$/);
    await expect(page.getByRole("heading", { name: "Construir Tienda E2E" })).toBeVisible();
    await page.goto("/proyectos");
    await page.getByRole("link", { name: "Tienda E2E" }).first().click();
    await expect(page.getByRole("heading", { name: "Tienda E2E" })).toBeVisible();

    const c = await db();
    const t = await c.query("select t.status, t.kind from public.tasks t join public.projects p on p.id = t.project_id where p.slug = $1 and p.owner_id = $2", [slug, userId]);
    await c.end();
    expect(t.rows).toEqual([{ status: "QUEUED", kind: "plan" }]);
  });

  test("pausar y activar el agente desde Configuración", async ({ page, context, isMobile }) => {
    test.skip(isMobile, "flujo cubierto en escritorio");
    const { id } = await login(context);
    await page.goto("/configuracion");
    page.on("dialog", (d) => d.accept());
    await page.getByRole("button", { name: "Pausar agente" }).click();
    await expect(page.getByRole("button", { name: "Activar agente" })).toBeVisible();
    const c = await db();
    expect((await c.query("select agent_paused from public.agent_settings where owner_id = $1", [id])).rows[0].agent_paused).toBe(true);
    await page.getByRole("button", { name: "Activar agente" }).click();
    await expect(page.getByRole("button", { name: "Pausar agente" })).toBeVisible();
    expect((await c.query("select agent_paused from public.agent_settings where owner_id = $1", [id])).rows[0].agent_paused).toBe(false);
    const audit = await c.query("select count(*)::int n from public.audit_log where owner_id = $1 and action = 'settings.update'", [id]);
    await c.end();
    expect(audit.rows[0].n).toBe(2);
  });

  test("un usuario no ve tareas de otro", async ({ page, context, browser }) => {
    const c = await db();
    const otherCtx = await browser.newContext();
    const other = await login(otherCtx);
    await otherCtx.close();
    const t = await c.query("insert into public.tasks (owner_id, title, objective, kind, status, assigned_agent) values ($1,'Secreto ajeno','x','plan','QUEUED','project_manager') returning id", [other.id]);
    await c.end();
    await login(context);
    await page.goto("/tareas");
    await expect(page.getByText("Secreto ajeno")).toHaveCount(0);
    const res = await page.goto(`/tareas/${t.rows[0].id}`);
    expect(res?.status()).toBe(404);
  });
});
