import Anthropic from "@anthropic-ai/sdk";
import { AIError, type AIProvider, type ChatRequest, type ChatResponse } from "./types";

/** Proveedor Anthropic Claude mediante el SDK oficial (reintentos gestionados por el SDK). */
export class AnthropicProvider implements AIProvider {
  readonly name = "anthropic" as const;
  private readonly client: Anthropic;

  constructor(apiKey: string, client?: Anthropic) {
    if (!apiKey && !client) throw new AIError("API key de Anthropic no configurada");
    this.client = client ?? new Anthropic({ apiKey, maxRetries: 3 });
  }

  async chat(req: ChatRequest): Promise<ChatResponse> {
    const system = [req.system, req.json ? "Responde únicamente con un objeto JSON válido, sin texto adicional." : undefined]
      .filter(Boolean)
      .join("\n\n");
    try {
      const response = await this.client.beta.messages.create(
        {
          model: req.model,
          max_tokens: req.maxTokens ?? 16000,
          ...(system ? { system } : {}),
          messages: req.messages.map((m) => ({ role: m.role, content: m.content })),
          ...(req.effort ? { output_config: { effort: req.effort } } : {}),
          // Ante un rechazo por política, la API reintenta con un modelo alternativo.
          betas: ["server-side-fallback-2026-07-01"],
          fallbacks: "default",
        },
        { signal: req.signal },
      );
      if (response.stop_reason === "refusal") {
        throw new AIError("El modelo rechazó la solicitud (refusal)", 200, false);
      }
      const text = response.content
        .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
        .map((b) => b.text)
        .join("");
      return {
        text,
        tokensIn: response.usage.input_tokens + (response.usage.cache_read_input_tokens ?? 0) + (response.usage.cache_creation_input_tokens ?? 0),
        tokensOut: response.usage.output_tokens,
        model: response.model,
        provider: "anthropic",
        stopReason: response.stop_reason ?? undefined,
      };
    } catch (e) {
      if (e instanceof AIError) throw e;
      if (e instanceof Anthropic.RateLimitError) throw new AIError(`Anthropic 429: ${e.message}`, 429, false);
      if (e instanceof Anthropic.AuthenticationError) throw new AIError("Anthropic: API key inválida", 401, false);
      if (e instanceof Anthropic.APIError) throw new AIError(`Anthropic ${e.status}: ${e.message}`, e.status, false);
      throw e;
    }
  }
}
