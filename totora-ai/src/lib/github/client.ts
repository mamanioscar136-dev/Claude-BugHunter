import { createSign } from "node:crypto";

const API = "https://api.github.com";

export class GitHubError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = "GitHubError";
  }
}

const b64url = (b: Buffer | string) => Buffer.from(b).toString("base64url");

/** JWT RS256 de la GitHub App (válido 9 min, iat con margen por desfase de reloj). */
export function createAppJwt(appId: string, privateKeyPem: string, now = Math.floor(Date.now() / 1000)): string {
  const header = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const payload = b64url(JSON.stringify({ iat: now - 60, exp: now + 540, iss: appId }));
  const signer = createSign("RSA-SHA256");
  signer.update(`${header}.${payload}`);
  return `${header}.${payload}.${b64url(signer.sign(privateKeyPem))}`;
}

/** Permisos mínimos solicitados para cada token de instalación. */
export const MIN_PERMISSIONS = {
  contents: "write",
  pull_requests: "write",
  actions: "read",
  checks: "read",
  metadata: "read",
} as const;

interface CachedToken {
  token: string;
  expiresAt: number;
}
const tokenCache = new Map<string, CachedToken>();

/**
 * Token de instalación de corta duración (1 h), restringido a los repositorios
 * indicados y a permisos mínimos. Se cachea en memoria hasta 5 min antes de expirar.
 */
export async function getInstallationToken(
  opts: { appId: string; privateKey: string; installationId: number; repositories?: string[]; fetchImpl?: typeof fetch },
): Promise<string> {
  const key = `${opts.installationId}:${(opts.repositories ?? []).sort().join(",")}`;
  const cached = tokenCache.get(key);
  if (cached && cached.expiresAt - 5 * 60_000 > Date.now()) return cached.token;
  const f = opts.fetchImpl ?? fetch;
  const res = await f(`${API}/app/installations/${opts.installationId}/access_tokens`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${createAppJwt(opts.appId, opts.privateKey)}`,
      accept: "application/vnd.github+json",
      "x-github-api-version": "2022-11-28",
      "content-type": "application/json",
    },
    body: JSON.stringify({
      ...(opts.repositories?.length ? { repositories: opts.repositories } : {}),
      permissions: MIN_PERMISSIONS,
    }),
  });
  if (!res.ok) throw new GitHubError(`No se pudo obtener token de instalación (${res.status})`, res.status);
  const data = (await res.json()) as { token: string; expires_at: string };
  tokenCache.set(key, { token: data.token, expiresAt: Date.parse(data.expires_at) });
  return data.token;
}

export interface FileChange {
  path: string;
  /** null = borrar el fichero */
  content: string | null;
}

export class GitHubClient {
  constructor(private readonly token: string, private readonly fetchImpl: typeof fetch = fetch) {}

  async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await this.fetchImpl(`${API}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${this.token}`,
        accept: "application/vnd.github+json",
        "x-github-api-version": "2022-11-28",
        ...(body ? { "content-type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      let msg = text.slice(0, 300);
      try {
        msg = JSON.parse(text).message ?? msg;
      } catch {}
      throw new GitHubError(`GitHub ${method} ${path} -> ${res.status}: ${msg}`, res.status);
    }
    if (res.status === 204) return undefined as T;
    return (await res.json()) as T;
  }

  getRepo(repo: string) {
    return this.request<{ id: number; full_name: string; default_branch: string; private: boolean; html_url: string }>("GET", `/repos/${repo}`);
  }

  /** Descarga el código de una rama como tar.gz (para trabajar en el sandbox). */
  async downloadTarball(repo: string, ref: string): Promise<Buffer> {
    const res = await this.fetchImpl(`${API}/repos/${repo}/tarball/${encodeURIComponent(ref)}`, {
      headers: { authorization: `Bearer ${this.token}`, accept: "application/vnd.github+json" },
      redirect: "follow",
    });
    if (!res.ok) throw new GitHubError(`No se pudo descargar ${repo}@${ref} (${res.status})`, res.status);
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > 100 * 1024 * 1024) throw new GitHubError("Repositorio demasiado grande para el sandbox", 413);
    return buf;
  }

  async readFile(repo: string, path: string, ref?: string): Promise<string | null> {
    try {
      const q = ref ? `?ref=${encodeURIComponent(ref)}` : "";
      const r = await this.request<{ content?: string; encoding?: string; type: string }>(
        "GET", `/repos/${repo}/contents/${path.split("/").map(encodeURIComponent).join("/")}${q}`,
      );
      if (r.type !== "file" || r.content === undefined) return null;
      return Buffer.from(r.content, (r.encoding as BufferEncoding) ?? "base64").toString("utf8");
    } catch (e) {
      if (e instanceof GitHubError && e.status === 404) return null;
      throw e;
    }
  }

  async listFiles(repo: string, ref: string): Promise<string[]> {
    const r = await this.request<{ tree: { path: string; type: string }[]; truncated: boolean }>(
      "GET", `/repos/${repo}/git/trees/${encodeURIComponent(ref)}?recursive=1`,
    );
    return r.tree.filter((t) => t.type === "blob").map((t) => t.path);
  }

  async getBranchSha(repo: string, branch: string): Promise<string> {
    const r = await this.request<{ object: { sha: string } }>("GET", `/repos/${repo}/git/ref/heads/${encodeURIComponent(branch)}`);
    return r.object.sha;
  }

  /** Crea la rama si no existe (idempotente). */
  async createBranch(repo: string, branch: string, fromBranch: string): Promise<string> {
    try {
      return await this.getBranchSha(repo, branch);
    } catch (e) {
      if (!(e instanceof GitHubError) || e.status !== 404) throw e;
    }
    const sha = await this.getBranchSha(repo, fromBranch);
    await this.request("POST", `/repos/${repo}/git/refs`, { ref: `refs/heads/${branch}`, sha });
    return sha;
  }

  /** Commit atómico de varios ficheros en una rama (Git Data API). Nunca fuerza el push. */
  async commitFiles(repo: string, branch: string, message: string, changes: FileChange[]): Promise<string> {
    if (!changes.length) throw new Error("Sin cambios que commitear");
    const headSha = await this.getBranchSha(repo, branch);
    const head = await this.request<{ tree: { sha: string } }>("GET", `/repos/${repo}/git/commits/${headSha}`);
    const tree = await Promise.all(
      changes.map(async (c) => {
        if (c.content === null) return { path: c.path, mode: "100644", type: "blob", sha: null };
        const blob = await this.request<{ sha: string }>("POST", `/repos/${repo}/git/blobs`, {
          content: Buffer.from(c.content, "utf8").toString("base64"),
          encoding: "base64",
        });
        return { path: c.path, mode: "100644", type: "blob", sha: blob.sha };
      }),
    );
    const newTree = await this.request<{ sha: string }>("POST", `/repos/${repo}/git/trees`, { base_tree: head.tree.sha, tree });
    const commit = await this.request<{ sha: string }>("POST", `/repos/${repo}/git/commits`, {
      message, tree: newTree.sha, parents: [headSha],
    });
    await this.request("PATCH", `/repos/${repo}/git/refs/heads/${encodeURIComponent(branch)}`, { sha: commit.sha, force: false });
    return commit.sha;
  }

  /** Abre un PR o devuelve el existente para la misma rama (idempotente). */
  async openPullRequest(repo: string, head: string, base: string, title: string, body: string) {
    const [owner] = repo.split("/");
    const existing = await this.request<{ number: number; html_url: string }[]>(
      "GET", `/repos/${repo}/pulls?state=open&head=${encodeURIComponent(`${owner}:${head}`)}`,
    );
    if (existing.length) return existing[0];
    return this.request<{ number: number; html_url: string }>("POST", `/repos/${repo}/pulls`, { title, head, base, body, draft: false });
  }

  listWorkflowRuns(repo: string, branch?: string) {
    const q = branch ? `?branch=${encodeURIComponent(branch)}&per_page=10` : "?per_page=10";
    return this.request<{ workflow_runs: { id: number; name: string; status: string; conclusion: string | null; html_url: string; head_branch: string }[] }>(
      "GET", `/repos/${repo}/actions/runs${q}`,
    );
  }

  createRepository(org: string | null, name: string, isPrivate = true) {
    const path = org ? `/orgs/${org}/repos` : "/user/repos";
    return this.request<{ full_name: string; html_url: string; default_branch: string }>("POST", path, {
      name, private: isPrivate, auto_init: true,
    });
  }
}
