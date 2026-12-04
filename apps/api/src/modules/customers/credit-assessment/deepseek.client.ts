import { Logger } from "@nestjs/common";

// A minimal chat-completions client for the credit assessment's AI review.
// DeepSeek's API is OpenAI-compatible: POST /chat/completions with a bearer key.
// https://api-docs.deepseek.com/

export const CREDIT_AI_CLIENT = Symbol("CREDIT_AI_CLIENT");

export interface CreditAiClient {
  readonly model: string;
  /** Returns the model's reply text, which the caller parses as JSON. Throws on any failure. */
  completeJson(system: string, user: string): Promise<string>;
}

const DEFAULT_BASE_URL = "https://api.deepseek.com";
const DEFAULT_MODEL = "deepseek-chat";
const TIMEOUT_MS = 60_000;

export class DeepSeekClient implements CreditAiClient {
  private readonly log = new Logger("DeepSeekClient");
  private readonly baseUrl: string;
  readonly model: string;

  constructor(
    private readonly apiKey: string,
    opts: { baseUrl?: string; model?: string } = {},
  ) {
    this.baseUrl = (opts.baseUrl || DEFAULT_BASE_URL).replace(/\/+$/, "");
    this.model = opts.model || DEFAULT_MODEL;
  }

  async completeJson(system: string, user: string): Promise<string> {
    const res = await fetch(`${this.baseUrl}/chat/completions`, {
      method: "POST",
      headers: { authorization: `Bearer ${this.apiKey}`, "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({
        model: this.model,
        messages: [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
        response_format: { type: "json_object" },
        temperature: 0.1,
        max_tokens: 2000,
        stream: false,
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const text = await res.text();
    if (!res.ok) {
      // Log status only — the body can echo the prompt back.
      this.log.warn(`DeepSeek returned HTTP ${res.status}`);
      throw new Error(`DeepSeek returned HTTP ${res.status}${res.status === 401 ? " (check DEEPSEEK_API_KEY)" : res.status === 402 ? " (account out of balance)" : ""}`);
    }
    let body: { choices?: { message?: { content?: string } }[] };
    try {
      body = JSON.parse(text);
    } catch {
      throw new Error("DeepSeek returned a non-JSON response");
    }
    const content = body.choices?.[0]?.message?.content;
    if (!content) throw new Error("DeepSeek returned an empty answer");
    return content;
  }
}

/** null when no key is configured — the assessment then runs on the rules alone. */
export function creditAiClientFromEnv(): CreditAiClient | null {
  const key = process.env.DEEPSEEK_API_KEY?.trim();
  if (!key) {
    new Logger("CreditAssessment").warn("DEEPSEEK_API_KEY not set — credit assessments run on the rules only, without the AI review.");
    return null;
  }
  return new DeepSeekClient(key, { baseUrl: process.env.DEEPSEEK_BASE_URL, model: process.env.DEEPSEEK_MODEL });
}
