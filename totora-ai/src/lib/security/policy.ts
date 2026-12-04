/**
 * Motor de autorizaciones. Deniega por defecto: toda acción no listada está prohibida.
 *  - AUTO: el agente la ejecuta sin intervención.
 *  - APPROVAL: requiere aprobación explícita del owner/admin (tabla approvals).
 *  - FORBIDDEN: nunca se ejecuta.
 */
export type Decision = "allow" | "approval" | "deny";

export const AUTO_ACTIONS = [
  "research",
  "plan",
  "memory.read",
  "memory.write",
  "repo.read",
  "code.write",
  "git.branch.create",
  "git.commit",
  "pr.create",
  "ci.read",
  "test.run",
  "sandbox.exec",
  "deploy.preview",
  "deploy.read",
  "ai.call",
] as const;

export const APPROVAL_ACTIONS = [
  "deploy.production",
  "git.push.default_branch",
  "code.delete",
  "security.change",
  "db.production.change",
  "dependency.install.unlisted",
  "repo.create",
  "vercel.project.create",
  "paid.service",
] as const;

export const FORBIDDEN_ACTIONS = [
  "secret.expose",
  "project.delete",
  "repo.delete",
  "audit.disable",
  "owner.permissions.modify",
  "git.force_push",
] as const;

export type Action =
  | (typeof AUTO_ACTIONS)[number]
  | (typeof APPROVAL_ACTIONS)[number]
  | (typeof FORBIDDEN_ACTIONS)[number];

export interface PolicyContext {
  /** Acciones aprobadas en esta tarea ("action:approvalId"). */
  approvedActions?: string[];
  /** Presupuesto restante de la tarea (USD). */
  taskBudgetRemaining?: number;
  /** Presupuesto restante del mes (USD). */
  monthBudgetRemaining?: number;
  /** Coste estimado de la acción (USD). */
  estimatedCost?: number;
}

export interface PolicyResult {
  decision: Decision;
  action: string;
  reason: string;
}

export function classify(action: string): Decision {
  if ((FORBIDDEN_ACTIONS as readonly string[]).includes(action)) return "deny";
  if ((APPROVAL_ACTIONS as readonly string[]).includes(action)) return "approval";
  if ((AUTO_ACTIONS as readonly string[]).includes(action)) return "allow";
  return "deny";
}

export function decide(action: string, ctx: PolicyContext = {}): PolicyResult {
  const base = classify(action);
  if (base === "deny") {
    return { decision: "deny", action, reason: `Acción prohibida o desconocida: ${action}` };
  }
  const cost = ctx.estimatedCost ?? 0;
  if (ctx.taskBudgetRemaining !== undefined && cost > 0 && ctx.taskBudgetRemaining < cost) {
    return { decision: "deny", action, reason: "Presupuesto de la tarea agotado" };
  }
  if (ctx.monthBudgetRemaining !== undefined && cost > 0 && ctx.monthBudgetRemaining < cost) {
    return { decision: "deny", action, reason: "Presupuesto mensual agotado" };
  }
  if (base === "approval") {
    const approved = (ctx.approvedActions ?? []).some((a) => a === action || a.startsWith(`${action}:`));
    return approved
      ? { decision: "allow", action, reason: "Aprobada por el administrador" }
      : { decision: "approval", action, reason: `La acción ${action} requiere autorización` };
  }
  return { decision: "allow", action, reason: "Acción automática permitida" };
}

const SECURITY_PATHS = [
  /^\.github\/workflows\//,
  /(^|\/)\.env(\.|$)/,
  /(^|\/)supabase\/migrations\//,
  /(^|\/)(middleware|proxy)\.(t|j)s$/,
  /(^|\/)(auth|security|permissions?|rls)[^/]*\.(t|j)sx?$/i,
  /\.pem$|\.key$/,
  /(^|\/)CODEOWNERS$/,
];

/** Clasifica un cambio de fichero propuesto por el Developer. */
export function actionForFileChange(change: { path: string; op: "write" | "delete" }): Action {
  if (change.path.includes("..") || change.path.startsWith("/")) return "secret.expose";
  if (/(^|\/)\.env(\.local|\.production)?$/.test(change.path) && change.op === "write") return "secret.expose";
  if (SECURITY_PATHS.some((re) => re.test(change.path))) return "security.change";
  if (change.op === "delete") return "code.delete";
  return "code.write";
}

/** Dependencias que el agente puede instalar sin aprobación. */
export const DEPENDENCY_ALLOWLIST = new Set([
  "react", "react-dom", "next", "typescript", "zod", "vitest", "@types/node", "@types/react",
  "tailwindcss", "@tailwindcss/postcss", "postcss", "eslint", "eslint-config-next", "@playwright/test",
  "@supabase/supabase-js", "@supabase/ssr", "pg", "date-fns", "clsx", "lucide-react",
  "pytest", "requests", "fastapi", "pydantic", "uvicorn", "httpx",
]);

export function actionForDependency(name: string): Action {
  return DEPENDENCY_ALLOWLIST.has(name) ? "code.write" : "dependency.install.unlisted";
}
