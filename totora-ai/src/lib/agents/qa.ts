import { scanForInjection } from "../security/injection";
import { redact } from "../security/redact";
import { runInSandbox, type SandboxImage, type Workspace } from "../sandbox";

export interface CheckResult {
  kind: "build" | "lint" | "unit" | "integration" | "ui" | "security" | "typecheck";
  status: "passed" | "failed" | "error" | "skipped";
  mandatory: boolean;
  summary: string;
  output: string;
  durationMs?: number;
}

export interface QAReport {
  passed: boolean;
  checks: CheckResult[];
  generatedAt: string;
}

export interface StaticFinding {
  file: string;
  line: number;
  rule: string;
  severity: "critical" | "high" | "medium";
}

const RULES: { rule: string; severity: StaticFinding["severity"]; re: RegExp; ext?: RegExp }[] = [
  { rule: "hardcoded-secret", severity: "critical", re: /(gh[pousr]_[A-Za-z0-9]{20,}|sk-(ant-|proj-)?[A-Za-z0-9_-]{20,}|AKIA[0-9A-Z]{16}|-----BEGIN [A-Z ]*PRIVATE KEY)/ },
  { rule: "hardcoded-password", severity: "high", re: /(password|passwd|secret|api_?key)\s*[:=]\s*["'][^"'\s]{6,}["']/i },
  { rule: "eval", severity: "high", re: /\beval\s*\(|new Function\s*\(/, ext: /\.(m?[jt]sx?)$/ },
  { rule: "shell-injection", severity: "high", re: /\b(exec|execSync)\s*\(\s*[`'"].*\$\{/, ext: /\.(m?[jt]sx?)$/ },
  { rule: "python-shell", severity: "high", re: /subprocess\.\w+\([^)]*shell\s*=\s*True|os\.system\(/, ext: /\.py$/ },
  { rule: "sql-concat", severity: "high", re: /(select|insert|update|delete)\b[^;\n]*["'`]\s*\+\s*\w|f["'](select|insert|update|delete)\b[^"']*\{/i },
  { rule: "xss-dangerous-html", severity: "medium", re: /dangerouslySetInnerHTML|\.innerHTML\s*=/, ext: /\.(m?[jt]sx?)$/ },
  { rule: "tls-disabled", severity: "high", re: /rejectUnauthorized\s*:\s*false|verify\s*=\s*False|NODE_TLS_REJECT_UNAUTHORIZED/ },
];

export function staticSecurityScan(files: { path: string; content: string }[]): StaticFinding[] {
  const out: StaticFinding[] = [];
  for (const f of files) {
    if (/(^|\/)(node_modules|\.git)\//.test(f.path) || /\.(lock|min\.js|map|svg|png)$/.test(f.path)) continue;
    const lines = f.content.split("\n");
    for (const r of RULES) {
      if (r.ext && !r.ext.test(f.path)) continue;
      lines.forEach((l, i) => {
        if (r.re.test(l)) out.push({ file: f.path, line: i + 1, rule: r.rule, severity: r.severity });
      });
    }
  }
  return out;
}

export interface RunChecksInput {
  workspace: Workspace;
  runtime: "node" | "python";
  commands: { build?: string | null; test?: string | null; lint?: string | null };
  files: { path: string; content: string }[];
  installTimeoutMs?: number;
  runner?: typeof runInSandbox;
}

const clip = (s: string, n = 8000) => (s.length > n ? `${s.slice(0, n / 2)}\n...[recortado]...\n${s.slice(-n / 2)}` : s);

/** Comprueba que un comando propuesto por el modelo no intente escapar de su función. */
export function validateCommand(cmd: string): string | null {
  if (cmd.length > 300) return "Comando demasiado largo";
  if (/\b(curl|wget|nc|ncat|ssh|scp|docker|sudo|chmod\s+[0-7]*s)\b/.test(cmd)) return "Comando con herramientas no permitidas";
  return null;
}

/**
 * QA obligatoria: análisis estático de seguridad, instalación aislada,
 * compilación, lint y pruebas unitarias en sandbox sin red.
 * passed = todas las comprobaciones obligatorias en "passed".
 */
export async function runQualityChecks(input: RunChecksInput): Promise<QAReport> {
  const run = input.runner ?? runInSandbox;
  const image: SandboxImage = input.runtime === "python" ? "python:3.12-alpine" : "node:22-alpine";
  const checks: CheckResult[] = [];

  const findings = staticSecurityScan(input.files);
  const blocking = findings.filter((f) => f.severity !== "medium");
  checks.push({
    kind: "security",
    status: blocking.length ? "failed" : "passed",
    mandatory: true,
    summary: findings.length ? `${findings.length} hallazgo(s), ${blocking.length} bloqueante(s)` : "Sin hallazgos",
    output: JSON.stringify(findings.slice(0, 100), null, 2),
  });
  const injection = input.files.filter((f) => scanForInjection(f.content).suspicious).map((f) => f.path);
  if (injection.length) {
    checks.push({ kind: "security", status: "passed", mandatory: false, summary: `Texto sospechoso de prompt-injection en: ${injection.join(", ")}`, output: "" });
  }

  const has = (p: string) => input.files.some((f) => f.path === p);
  let installCmd: string | null = null;
  if (input.runtime === "node" && has("package.json")) installCmd = "npm install --ignore-scripts --no-audit --no-fund --loglevel=error";
  if (input.runtime === "python" && has("requirements.txt")) installCmd = "pip install --target /work/.deps --only-binary=:all: -q -r requirements.txt";
  if (installCmd) {
    const r = await run({ image, command: installCmd, workdir: input.workspace.dir, network: "egress", timeoutMs: input.installTimeoutMs ?? 300_000 });
    const ok = r.exitCode === 0 && !r.timedOut;
    checks.push({ kind: "build", status: ok ? "passed" : "failed", mandatory: true, summary: ok ? "Dependencias instaladas" : "Fallo instalando dependencias", output: clip(r.stdout + r.stderr), durationMs: r.durationMs });
    if (!ok) return finalize(checks);
  }

  const pythonPath = input.runtime === "python" ? "PYTHONPATH=/work:/work/.deps " : "";
  const steps: [CheckResult["kind"], string | null | undefined, boolean][] = [
    ["build", input.commands.build, true],
    ["lint", input.commands.lint, false],
    ["unit", input.commands.test, true],
  ];
  for (const [kind, cmd, mandatory] of steps) {
    if (!cmd) {
      if (kind === "unit") checks.push({ kind, status: "failed", mandatory: true, summary: "No se definieron pruebas unitarias", output: "" });
      continue;
    }
    const invalid = validateCommand(cmd);
    if (invalid) {
      checks.push({ kind, status: "error", mandatory: true, summary: invalid, output: cmd });
      continue;
    }
    const r = await run({ image, command: `${pythonPath}${cmd}`, workdir: input.workspace.dir, network: "none", timeoutMs: 300_000 });
    const ok = r.exitCode === 0 && !r.timedOut;
    checks.push({
      kind, status: ok ? "passed" : "failed", mandatory,
      summary: r.timedOut ? "Tiempo agotado" : `exit ${r.exitCode}: ${cmd}`,
      output: clip(redact(r.stdout + "\n" + r.stderr)), durationMs: r.durationMs,
    });
  }
  checks.push({ kind: "ui", status: "skipped", mandatory: false, summary: "Pruebas de interfaz: no configuradas para este entregable", output: "" });
  return finalize(checks);
}

function finalize(checks: CheckResult[]): QAReport {
  const passed = checks.filter((c) => c.mandatory).every((c) => c.status === "passed");
  return { passed, checks, generatedAt: new Date().toISOString() };
}
