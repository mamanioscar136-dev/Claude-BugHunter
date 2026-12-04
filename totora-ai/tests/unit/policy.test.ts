import { describe, expect, it } from "vitest";
import { actionForDependency, actionForFileChange, classify, decide } from "../../src/lib/security/policy";
import { canTransition } from "../../src/lib/tasks/states";

describe("motor de autorizaciones", () => {
  it("permite automáticamente las acciones de desarrollo", () => {
    for (const a of ["plan", "code.write", "git.branch.create", "test.run", "pr.create", "deploy.preview"]) {
      expect(decide(a).decision).toBe("allow");
    }
  });
  it("exige aprobación para producción, cambios destructivos y de seguridad", () => {
    for (const a of ["deploy.production", "code.delete", "security.change", "db.production.change", "paid.service"]) {
      expect(decide(a).decision).toBe("approval");
    }
  });
  it("prohíbe acciones peligrosas y deniega lo desconocido", () => {
    for (const a of ["secret.expose", "project.delete", "audit.disable", "owner.permissions.modify", "rm -rf", "whatever"]) {
      expect(classify(a)).toBe("deny");
    }
  });
  it("una aprobación concreta desbloquea solo esa acción", () => {
    const ctx = { approvedActions: ["deploy.production:abc"] };
    expect(decide("deploy.production", ctx).decision).toBe("allow");
    expect(decide("code.delete", ctx).decision).toBe("approval");
    expect(decide("secret.expose", { approvedActions: ["secret.expose"] }).decision).toBe("deny");
  });
  it("respeta los presupuestos", () => {
    expect(decide("ai.call", { estimatedCost: 1, taskBudgetRemaining: 0.5 }).decision).toBe("deny");
    expect(decide("ai.call", { estimatedCost: 1, monthBudgetRemaining: 0.1 }).decision).toBe("deny");
  });
  it("clasifica cambios de ficheros", () => {
    expect(actionForFileChange({ path: "src/app/page.tsx", op: "write" })).toBe("code.write");
    expect(actionForFileChange({ path: "src/app/page.tsx", op: "delete" })).toBe("code.delete");
    expect(actionForFileChange({ path: ".github/workflows/ci.yml", op: "write" })).toBe("security.change");
    expect(actionForFileChange({ path: "supabase/migrations/1.sql", op: "write" })).toBe("security.change");
    expect(actionForFileChange({ path: ".env", op: "write" })).toBe("secret.expose");
    expect(actionForFileChange({ path: "../etc/passwd", op: "write" })).toBe("secret.expose");
  });
  it("lista de dependencias permitidas", () => {
    expect(actionForDependency("zod")).toBe("code.write");
    expect(actionForDependency("left-pad-evil")).toBe("dependency.install.unlisted");
  });
  it("la máquina de estados coincide con la de la BD", () => {
    expect(canTransition("QUEUED", "RUNNING")).toBe(true);
    expect(canTransition("COMPLETED", "QUEUED")).toBe(false);
    expect(canTransition("CANCELLED", "RUNNING")).toBe(false);
    expect(canTransition("FAILED", "QUEUED")).toBe(true);
  });
});
