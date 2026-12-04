import { describe, expect, it } from "vitest";
import { OpenAIProvider } from "../../src/lib/ai/openai";
import { withRetry } from "../../src/lib/ai/retry";
import { AIError } from "../../src/lib/ai/types";
import { costUsd } from "../../src/lib/ai/pricing";
import { parseJsonResponse } from "../../src/lib/ai/gateway";
import { createAppJwt } from "../../src/lib/github/client";
import { generateKeyPairSync, createVerify } from "node:crypto";

const noSleep = { sleep: async () => {} };

describe("proveedor OpenAI", () => {
  it("envía la petición correcta y lee el uso de tokens", async () => {
    let body: { messages: unknown[]; response_format: unknown } = { messages: [], response_format: null };
    const fetchImpl = (async (_url: string, init: RequestInit) => {
      body = JSON.parse(String(init.body));
      return new Response(JSON.stringify({ model: "gpt-4o-mini", choices: [{ message: { content: '{"ok":true}' }, finish_reason: "stop" }], usage: { prompt_tokens: 12, completion_tokens: 3 } }), { status: 200 });
    }) as typeof fetch;
    const p = new OpenAIProvider("sk-test", "https://api.example/v1", "openai", fetchImpl, noSleep);
    const r = await p.chat({ model: "gpt-4o-mini", system: "S", messages: [{ role: "user", content: "hola" }], json: true });
    expect(body.messages[0]).toEqual({ role: "system", content: "S" });
    expect(body.response_format).toEqual({ type: "json_object" });
    expect(r).toMatchObject({ text: '{"ok":true}', tokensIn: 12, tokensOut: 3 });
  });
  it("reintenta 429/5xx y no reintenta 401", async () => {
    let n = 0;
    const flaky = (async () => (++n < 3 ? new Response("{}", { status: 503 }) : new Response(JSON.stringify({ model: "m", choices: [{ message: { content: "x" }, finish_reason: "stop" }] }), { status: 200 }))) as typeof fetch;
    await new OpenAIProvider("k", "u", "openai", flaky, noSleep).chat({ model: "m", messages: [{ role: "user", content: "a" }] });
    expect(n).toBe(3);
    let m = 0;
    const unauthorized = (async () => { m++; return new Response(JSON.stringify({ error: { message: "bad key" } }), { status: 401 }); }) as typeof fetch;
    await expect(new OpenAIProvider("k", "u", "openai", unauthorized, noSleep).chat({ model: "m", messages: [{ role: "user", content: "a" }] })).rejects.toThrow(/401/);
    expect(m).toBe(1);
  });
  it("withRetry respeta el límite", async () => {
    let n = 0;
    await expect(withRetry(async () => { n++; throw new AIError("x", 500, true); }, { retries: 2, ...noSleep })).rejects.toThrow();
    expect(n).toBe(3);
  });
});

describe("utilidades", () => {
  it("calcula costes y usa precio conservador para modelos desconocidos", () => {
    expect(costUsd("claude-opus-5-5", 1_000_000, 1_000_000)).toBeCloseTo(24);
    expect(costUsd("modelo-desconocido", 1_000_000, 0)).toBe(10);
  });
  it("extrae JSON de respuestas con bloques de código", () => {
    expect(parseJsonResponse('Aquí:\n```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(parseJsonResponse('{"b":[1,2]}')).toEqual({ b: [1, 2] });
  });
  it("firma un JWT RS256 válido para la GitHub App", () => {
    const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const jwt = createAppJwt("123", privateKey.export({ type: "pkcs1", format: "pem" }).toString(), 1_000_000);
    const [h, p, s] = jwt.split(".");
    const v = createVerify("RSA-SHA256");
    v.update(`${h}.${p}`);
    expect(v.verify(publicKey, Buffer.from(s, "base64url"))).toBe(true);
    expect(JSON.parse(Buffer.from(p, "base64url").toString())).toEqual({ iat: 999_940, exp: 1_000_540, iss: "123" });
  });
});
