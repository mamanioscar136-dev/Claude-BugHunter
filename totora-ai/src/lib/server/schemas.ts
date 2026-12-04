import { z } from "zod";
import { AGENT_ROLES, TASK_KINDS } from "../tasks/states";
import { MEMORY_KINDS } from "../memory";

export const uuid = z.string().uuid();
const repoRe = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

export const ProjectCreate = z.object({
  name: z.string().trim().min(1).max(120),
  slug: z.string().trim().regex(/^[a-z0-9][a-z0-9-]{0,62}$/, "slug: minúsculas, números y guiones"),
  description: z.string().max(4000).default(""),
  github_repo: z.string().regex(repoRe).nullable().optional(),
  vercel_project_id: z.string().max(100).nullable().optional(),
  start_objective: z.string().max(8000).optional(),
});

export const ProjectUpdate = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  description: z.string().max(4000).optional(),
  status: z.enum(["active", "paused", "archived"]).optional(),
  github_repo: z.string().regex(repoRe).nullable().optional(),
  vercel_project_id: z.string().max(100).nullable().optional(),
});

export const TaskCreate = z.object({
  title: z.string().trim().min(1).max(200),
  objective: z.string().trim().min(1).max(20000),
  kind: z.enum(TASK_KINDS).default("plan"),
  project_id: uuid.nullable().optional(),
  priority: z.number().int().min(0).max(100).default(50),
  max_budget_usd: z.number().min(0).max(1000).optional(),
});

export const AGENT_FOR_KIND: Record<(typeof TASK_KINDS)[number], (typeof AGENT_ROLES)[number]> = {
  plan: "project_manager",
  design: "architect",
  implement: "developer",
  review: "qa_security",
  deliver: "devops",
  deploy: "devops",
  research: "project_manager",
  custom: "project_manager",
};

export const ApprovalDecision = z.object({ approve: z.boolean(), reason: z.string().max(1000).optional() });

export const ChatSend = z.object({
  conversation_id: uuid.nullable().optional(),
  project_id: uuid.nullable().optional(),
  message: z.string().trim().min(1).max(20000),
  mode: z.enum(["chat", "task"]).default("chat"),
});

export const MemoryCreate = z.object({
  kind: z.enum(MEMORY_KINDS),
  content: z.string().trim().min(1).max(20000),
  project_id: uuid.nullable().optional(),
});

export const SettingsUpdate = z.object({
  agent_paused: z.boolean().optional(),
  provider: z.enum(["openai", "anthropic", "openai_compatible"]).optional(),
  model: z.string().trim().min(1).max(100).optional(),
  monthly_budget_usd: z.number().min(0).max(100000).optional(),
  per_task_budget_usd: z.number().min(0).max(10000).optional(),
  max_concurrent_tasks: z.number().int().min(1).max(20).optional(),
});

export const ScheduleCreate = z.object({
  name: z.string().trim().min(1).max(120),
  interval_minutes: z.number().int().min(5).max(43200),
  project_id: uuid.nullable().optional(),
  kind: z.enum(TASK_KINDS).default("research"),
  objective: z.string().trim().min(1).max(8000),
});
