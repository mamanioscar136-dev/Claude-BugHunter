export type ProviderName = "openai" | "anthropic" | "openai_compatible";

export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

export interface ChatRequest {
  model: string;
  system?: string;
  messages: ChatMessage[];
  maxTokens?: number;
  /** Solicita salida JSON (OpenAI: response_format; Anthropic: instrucción + parseo). */
  json?: boolean;
  /** Esfuerzo de razonamiento (Anthropic output_config.effort). */
  effort?: "low" | "medium" | "high";
  signal?: AbortSignal;
}

export interface ChatResponse {
  text: string;
  tokensIn: number;
  tokensOut: number;
  model: string;
  provider: ProviderName;
  stopReason?: string;
}

export interface EmbedResponse {
  vectors: number[][];
  tokens: number;
  model: string;
}

export interface AIProvider {
  readonly name: ProviderName;
  chat(req: ChatRequest): Promise<ChatResponse>;
  embed?(texts: string[], model: string): Promise<EmbedResponse>;
}

export class AIError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly retryable = false,
    readonly retryAfterMs?: number,
  ) {
    super(message);
    this.name = "AIError";
  }
}

export class BudgetExceededError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BudgetExceededError";
  }
}
