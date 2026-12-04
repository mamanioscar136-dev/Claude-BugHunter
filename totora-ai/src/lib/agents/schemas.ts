import { z } from "zod";

export const SpecSchema = z.object({
  summary: z.string().min(1),
  requirements: z.array(z.string()).default([]),
  acceptance_criteria: z.array(z.string()).default([]),
  out_of_scope: z.array(z.string()).default([]),
  milestones: z.array(z.object({ title: z.string(), objective: z.string(), priority: z.number().optional() })).default([]),
});
export type Spec = z.infer<typeof SpecSchema>;

export const ArchitectureSchema = z.object({
  stack: z.array(z.string()).default([]),
  runtime: z.enum(["node", "python"]).default("node"),
  data_model: z.string().default(""),
  apis: z.array(z.object({ method: z.string(), path: z.string(), description: z.string() })).default([]),
  files_plan: z.array(z.object({ path: z.string(), purpose: z.string() })).default([]),
  diagram_mermaid: z.string().default(""),
  risks: z.array(z.string()).default([]),
  scalability: z.string().default(""),
});
export type Architecture = z.infer<typeof ArchitectureSchema>;

export const DevOutputSchema = z.object({
  runtime: z.enum(["node", "python"]),
  files: z.array(z.object({ path: z.string().min(1).max(300), content: z.string().max(200_000) })).min(1).max(80),
  deletes: z.array(z.string()).default([]),
  commands: z.object({ build: z.string().nullable().optional(), test: z.string().min(1), lint: z.string().nullable().optional() }),
  notes: z.string().default(""),
});
export type DevOutput = z.infer<typeof DevOutputSchema>;

export const ReviewSchema = z.object({
  findings: z.array(z.object({ severity: z.enum(["critical", "high", "medium", "low"]), file: z.string(), issue: z.string(), fix: z.string() })).default([]),
  summary: z.string().default(""),
});

export const PrSchema = z.object({ pr_title: z.string().min(1).max(250), pr_body: z.string(), commit_message: z.string().min(1).max(500) });
