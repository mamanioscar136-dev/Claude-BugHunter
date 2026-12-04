import { describe, expect, it } from "vitest";
import { VercelClient, VercelError } from "../../src/lib/vercel";

/** Doble de fetch que registra las peticiones y devuelve respuestas programadas. */
function fakeFetch(responses: { status?: number; body: unknown }[]) {
  const calls: { url: string; init: RequestInit }[] = [];
  const impl = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const r = responses.shift() ?? { body: {} };
    return new Response(JSON.stringify(r.body), { status: r.status ?? 200, headers: { "content-type": "application/json" } });
  }) as unknown as typeof fetch;
  return { calls, impl };
}

describe("cliente Vercel", () => {
  it("exige token y lo envía solo en la cabecera, con el equipo como parámetro", async () => {
    expect(() => new VercelClient("")).toThrow(VercelError);
    const f = fakeFetch([{ body: { projects: [] } }]);
    await new VercelClient("tok_123", "team_abc", f.impl).listProjects();
    expect(f.calls[0].url).toBe("https://api.vercel.com/v10/projects?limit=50&teamId=team_abc");
    expect((f.calls[0].init.headers as Record<string, string>).authorization).toBe("Bearer tok_123");
  });

  it("crea despliegues preview sin target y producción con target explícito", async () => {
    const f = fakeFetch([{ body: { id: "dpl_1", url: "a.vercel.app" } }, { body: { id: "dpl_2", url: "b.vercel.app" } }]);
    const v = new VercelClient("t", undefined, f.impl);
    await v.createDeployment({ name: "app", projectId: "prj_1", repoId: 42, ref: "totora/abc", target: "preview" });
    await v.createDeployment({ name: "app", projectId: "prj_1", repoId: 42, ref: "main", target: "production" });
    const preview = JSON.parse(String(f.calls[0].init.body));
    const prod = JSON.parse(String(f.calls[1].init.body));
    expect(f.calls[0].url).toBe("https://api.vercel.com/v13/deployments");
    expect(preview).toEqual({ name: "app", project: "prj_1", gitSource: { type: "github", repoId: 42, ref: "totora/abc" } });
    expect(prod.target).toBe("production");
  });

  it("extrae solo las líneas de error del log de compilación", async () => {
    const f = fakeFetch([{ body: [
      { type: "stdout", text: "Installing dependencies" },
      { type: "stderr", text: "Type error: Property 'x' does not exist" },
      { type: "stderr", payload: { text: "npm ERR! code ELIFECYCLE" } },
      { type: "stdout", text: "Build failed" },
    ] }]);
    const errors = await new VercelClient("t", undefined, f.impl).getBuildErrors("dpl_1");
    expect(errors).toEqual(["Type error: Property 'x' does not exist", "npm ERR! code ELIFECYCLE", "Build failed"]);
  });

  it("propaga el mensaje de error de la API con el estado HTTP", async () => {
    const f = fakeFetch([{ status: 403, body: { error: { message: "Not authorized" } } }]);
    const err = await new VercelClient("t", undefined, f.impl).getDeployment("dpl_x").catch((e) => e);
    expect(err).toBeInstanceOf(VercelError);
    expect(err.status).toBe(403);
    expect(err.message).toContain("Not authorized");
  });
});
