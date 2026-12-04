import { AIError, type AIProvider, type ChatRequest, type ChatResponse, type EmbedResponse, type ProviderName } from "./types";
import { isRetryableStatus, parseRetryAfter, withRetry, type RetryOptions } from "./retry";

/** Proveedor OpenAI (y cualquier API compatible con /chat/completions). */
export class OpenAIProvider implements AIProvider {
  constructor(
    private readonly apiKey: string,
    private readonly baseUrl = "https://api.openai.com/v1",
    readonly name: ProviderName = "openai",
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly retry: RetryOptions = {},
  ) {
    if (!apiKey) throw new AIError("API key de OpenAI no configurada");
  }

  private async post<T>(path: string, body: unknown, signal?: AbortSignal): Promise<T> {
    return withRetry(async () => {
      const res = await this.fetchImpl(`${this.baseUrl}${path}`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${this.apiKey}` },
        body: JSON.stringify(body),
        signal,
      });
      if (!res.ok) {
        const text = await res.text().catch(() => "");
        let msg = text.slice(0, 500);
        try {
          msg = JSON.parse(text)?.error?.message ?? msg;
        } catch {}
        throw new AIError(`OpenAI ${res.status}: ${msg}`, res.status, isRetryableStatus(res.status), parseRetryAfter(res.headers.get("retry-after")));
      }
      return (await res.json()) as T;
    }, this.retry);
  }

  async chat(req: ChatRequest): Promise<ChatResponse> {
    const messages = [
      ...(req.system ? [{ role: "system", content: req.system }] : []),
      ...req.messages.map((m) => ({ role: m.role, content: m.content })),
    ];
    const data = await this.post<{
      model: string;
      choices: { message: { content: string | null }; finish_reason: string }[];
      usage?: { prompt_tokens: number; completion_tokens: number };
    }>(
      "/chat/completions",
      {
        model: req.model,
        messages,
        max_tokens: req.maxTokens ?? 4096,
        ...(req.json ? { response_format: { type: "json_object" } } : {}),
      },
      req.signal,
    );
    const choice = data.choices?.[0];
    if (!choice) throw new AIError("Respuesta de OpenAI sin choices");
    return {
      text: choice.message.content ?? "",
      tokensIn: data.usage?.prompt_tokens ?? 0,
      tokensOut: data.usage?.completion_tokens ?? 0,
      model: data.model ?? req.model,
      provider: this.name,
      stopReason: choice.finish_reason,
    };
  }

  async embed(texts: string[], model: string): Promise<EmbedResponse> {
    const data = await this.post<{ data: { embedding: number[]; index: number }[]; usage?: { total_tokens: number }; model: string }>(
      "/embeddings",
      { model, input: texts },
    );
    const vectors = [...data.data].sort((a, b) => a.index - b.index).map((d) => d.embedding);
    return { vectors, tokens: data.usage?.total_tokens ?? 0, model: data.model ?? model };
  }
}
