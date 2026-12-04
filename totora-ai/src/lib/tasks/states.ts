export const TASK_STATUSES = [
  "CREATED", "PLANNING", "QUEUED", "RUNNING", "TESTING", "REVIEW",
  "WAITING_APPROVAL", "COMPLETED", "FAILED", "CANCELLED",
] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export const AGENT_ROLES = ["project_manager", "architect", "developer", "qa_security", "devops"] as const;
export type AgentRole = (typeof AGENT_ROLES)[number];

export const TASK_KINDS = ["plan", "design", "implement", "review", "deliver", "deploy", "research", "custom"] as const;
export type TaskKind = (typeof TASK_KINDS)[number];

/** Espejo de task_transition_guard() en la base de datos. */
export const TRANSITIONS: Record<TaskStatus, readonly TaskStatus[]> = {
  CREATED: ["PLANNING", "QUEUED", "CANCELLED"],
  PLANNING: ["QUEUED", "WAITING_APPROVAL", "FAILED", "CANCELLED"],
  QUEUED: ["RUNNING", "WAITING_APPROVAL", "CANCELLED"],
  RUNNING: ["TESTING", "REVIEW", "WAITING_APPROVAL", "COMPLETED", "FAILED", "QUEUED", "CANCELLED"],
  TESTING: ["RUNNING", "REVIEW", "COMPLETED", "FAILED", "QUEUED", "CANCELLED"],
  REVIEW: ["COMPLETED", "FAILED", "QUEUED", "WAITING_APPROVAL", "CANCELLED"],
  WAITING_APPROVAL: ["QUEUED", "FAILED", "CANCELLED"],
  COMPLETED: [],
  FAILED: ["QUEUED"],
  CANCELLED: [],
};

export function canTransition(from: TaskStatus, to: TaskStatus): boolean {
  return from === to || TRANSITIONS[from].includes(to);
}

export const TERMINAL: readonly TaskStatus[] = ["COMPLETED", "FAILED", "CANCELLED"];

export const STATUS_LABEL_ES: Record<TaskStatus, string> = {
  CREATED: "Creada", PLANNING: "Planificando", QUEUED: "En cola", RUNNING: "Ejecutando",
  TESTING: "Probando", REVIEW: "En revisión", WAITING_APPROVAL: "Esperando aprobación",
  COMPLETED: "Completada", FAILED: "Fallida", CANCELLED: "Cancelada",
};

export const AGENT_LABEL_ES: Record<AgentRole, string> = {
  project_manager: "Project Manager",
  architect: "Software Architect",
  developer: "Developer",
  qa_security: "QA Security Auditor",
  devops: "DevOps Engineer",
};
