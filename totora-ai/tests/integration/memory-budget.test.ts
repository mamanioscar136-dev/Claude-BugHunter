import { describe, expect, it } from "vitest";
import { recallMemories, storeMemory } from "../../src/lib/memory";
import { callModel } from "../../src/lib/ai/gateway";
import { BudgetExceededError } from "../../src/lib/ai/types";
import { withUser } from "../../src/lib/db";
import { createProject, createUser, fakeEmbed, ScriptedProvider, skipDb, testPool } from "../helpers";

describe.skipIf(skipDb())("memoria semántica (pgvector)", () => {
  it("recupera por similitud y aísla por usuario y proyecto", async () => {
    const p = testPool();
    const alice = await createUser();
    const bob = await createUser();
    const pa = await createProject(alice);
    const pb = await createProject(alice);
    await storeMemory(p, { ownerId: alice, projectId: pa }, "decision", "Usamos Supabase Postgres con RLS para la base de datos", {}, fakeEmbed);
    await storeMemory(p, { ownerId: alice, projectId: pb }, "decision", "Proyecto B usa base de datos MongoDB secreta", {}, fakeEmbed);
    await storeMemory(p, { ownerId: alice, projectId: null }, "preference", "El administrador prefiere TypeScript estricto", {}, fakeEmbed);
    await storeMemory(p, { ownerId: bob, projectId: null }, "preference", "Bob prefiere base de datos Oracle", {}, fakeEmbed);

    const res = await recallMemories(p, { ownerId: alice, projectId: pa }, "qué base de datos usamos", 10, true, fakeEmbed);
    const texts = res.map((r) => r.content);
    expect(texts[0]).toContain("Supabase");
    expect(texts.join(" ")).toContain("TypeScript");
    expect(texts.join(" ")).not.toContain("MongoDB");
    expect(texts.join(" ")).not.toContain("Oracle");

    const noGlobal = await recallMemories(p, { ownerId: alice, projectId: pa }, "base de datos", 10, false, fakeEmbed);
    expect(noGlobal.every((m) => m.project_id === pa)).toBe(true);
  });

  it("sin embeddings usa búsqueda de texto completo, y RLS impide leer memorias ajenas", async () => {
    const p = testPool();
    const alice = await createUser();
    const bob = await createUser();
    await storeMemory(p, { ownerId: alice, projectId: null }, "solution", "Error EADDRINUSE solucionado cambiando el puerto", {}, async () => null);
    const r = await recallMemories(p, { ownerId: alice, projectId: null }, "EADDRINUSE", 5, true, async () => null);
    expect(r).toHaveLength(1);
    const stolen = await withUser(bob, (db) => recallMemories(db, { ownerId: alice, projectId: null }, "EADDRINUSE", 5, true, async () => null), p);
    expect(stolen).toHaveLength(0);
  });

  it("redacta secretos antes de guardar memorias", async () => {
    const p = testPool();
    const u = await createUser();
    const id = await storeMemory(p, { ownerId: u, projectId: null }, "error", "fallo con token ghp_abcdefghijklmnopqrstuvwxyz0123456", {}, async () => null);
    const c = (await p.query("select content from public.memories where id=$1", [id])).rows[0].content;
    expect(c).not.toContain("ghp_");
  });
});

describe.skipIf(skipDb())("gateway de IA: límites de gasto y registro de consumo", () => {
  it("registra consumo y bloquea al superar el presupuesto mensual", async () => {
    const p = testPool();
    const u = await createUser();
    await p.query("update public.agent_settings set monthly_budget_usd = 0.01, model = 'gpt-4o-mini' where owner_id = $1", [u]);
    const provider = new ScriptedProvider(() => "hola");
    const ctx = { db: p, ownerId: u, purpose: "chat", providers: () => provider };
    const r = await callModel(ctx, { messages: [{ role: "user", content: "hola" }], maxTokens: 100 });
    expect(r.text).toBe("hola");
    const usage = await p.query("select status, tokens_in, cost_usd from public.ai_usage where owner_id=$1", [u]);
    expect(usage.rows[0]).toMatchObject({ status: "ok", tokens_in: 1000 });

    await p.query("update public.agent_settings set monthly_budget_usd = 0 where owner_id = $1", [u]);
    await expect(callModel(ctx, { messages: [{ role: "user", content: "otra" }] })).rejects.toBeInstanceOf(BudgetExceededError);
    const blocked = await p.query("select count(*)::int n from public.ai_usage where owner_id=$1 and status='blocked'", [u]);
    expect(blocked.rows[0].n).toBe(1);
    expect(provider.calls).toHaveLength(1);
  });

  it("redacta secretos antes de enviarlos al modelo", async () => {
    const p = testPool();
    const u = await createUser();
    const provider = new ScriptedProvider(() => "ok");
    await callModel({ db: p, ownerId: u, purpose: "chat", providers: () => provider }, { messages: [{ role: "user", content: "mi clave sk-proj-abcdefghijklmnopqrstuvwxyz123" }] });
    expect(provider.calls[0].messages[0].content).not.toContain("sk-proj-abc");
  });
});
