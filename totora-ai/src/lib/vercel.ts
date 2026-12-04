/** Cliente REST de Vercel. El token vive solo en el backend (VERCEL_TOKEN). */
const API = "https://api.vercel.com";

export class VercelError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = "VercelError";
  }
}

export interface VercelDeployment {
  uid?: string;
  id?: string;
  url: string;
  state?: string;
  readyState?: string;
  target?: string | null;
  createdAt?: number;
}

export class VercelClient {
  constructor(private readonly token: string, private readonly teamId?: string, private readonly fetchImpl: typeof fetch = fetch) {
    if (!token) throw new VercelError("VERCEL_TOKEN no configurado", 0);
  }

  private async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const sep = path.includes("?") ? "&" : "?";
    const url = `${API}${path}${this.teamId ? `${sep}teamId=${encodeURIComponent(this.teamId)}` : ""}`;
    const res = await this.fetchImpl(url, {
      method,
      headers: { authorization: `Bearer ${this.token}`, ...(body ? { "content-type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) {
      const t = await res.text().catch(() => "");
      let msg = t.slice(0, 300);
      try {
        msg = JSON.parse(t).error?.message ?? msg;
      } catch {}
      throw new VercelError(`Vercel ${method} ${path} -> ${res.status}: ${msg}`, res.status);
    }
    return (await res.json()) as T;
  }

  listProjects() {
    return this.request<{ projects: { id: string; name: string; framework: string | null }[] }>("GET", "/v10/projects?limit=50");
  }

  /** Crea un proyecto vinculado a un repositorio de GitHub (requiere aprobación: puede generar costes). */
  createProject(name: string, githubRepo: string, framework = "nextjs") {
    return this.request<{ id: string; name: string }>("POST", "/v11/projects", {
      name, framework, gitRepository: { type: "github", repo: githubRepo },
    });
  }

  listDeployments(projectId: string, limit = 10) {
    return this.request<{ deployments: VercelDeployment[] }>("GET", `/v6/deployments?projectId=${encodeURIComponent(projectId)}&limit=${limit}`);
  }

  getDeployment(idOrUrl: string) {
    return this.request<VercelDeployment & { errorMessage?: string }>("GET", `/v13/deployments/${encodeURIComponent(idOrUrl)}`);
  }

  /** Eventos/logs de compilación para diagnosticar errores. */
  async getBuildErrors(deploymentId: string): Promise<string[]> {
    const events = await this.request<{ type: string; text?: string; payload?: { text?: string } }[]>(
      "GET", `/v3/deployments/${encodeURIComponent(deploymentId)}/events?limit=500`,
    );
    return events
      .map((e) => e.text ?? e.payload?.text ?? "")
      .filter((t) => /error|failed|ERR!/i.test(t))
      .slice(-50);
  }

  /** Despliegue desde una rama de GitHub. target "preview" es automático; "production" exige aprobación. */
  createDeployment(opts: { name: string; projectId: string; repoId: number; ref: string; target: "preview" | "production" }) {
    return this.request<VercelDeployment>("POST", "/v13/deployments", {
      name: opts.name,
      project: opts.projectId,
      target: opts.target === "production" ? "production" : undefined,
      gitSource: { type: "github", repoId: opts.repoId, ref: opts.ref },
    });
  }

  listDomains(projectId: string) {
    return this.request<{ domains: { name: string; verified: boolean }[] }>("GET", `/v9/projects/${encodeURIComponent(projectId)}/domains`);
  }
}
