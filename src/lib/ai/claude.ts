// One place that talks to the Claude API with structured output and graceful fallbacks.

import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import type { z } from "zod";

let client: Anthropic | null = null;
function getClient(): Anthropic {
  if (!client) {
    client = new Anthropic({
      apiKey: process.env.ANTHROPIC_API_KEY,
      // Worst case about 30 s (two tries), then the template fallback still beats the phone's 40 s timeout.
      maxRetries: 1,
      timeout: Number(process.env.CLAUDE_TIMEOUT_MS) || 15_000,
    });
  }
  return client;
}

export interface StructuredCallInput<T extends z.ZodType> {
  model: string;
  system: string;
  user: string;
  schema: T;
  maxTokens?: number;
  effort?: "low" | "medium" | "high" | null;
  /** Per-call limits, for quick second passes. Defaults come from the client. */
  timeoutMs?: number;
  maxRetries?: number;
}

function extractJson(text: string): unknown {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("No JSON object in the reply");
  return JSON.parse(text.slice(start, end + 1));
}

/**
 * Tries structured output first. If the API rejects an option (for example effort on a
 * model that doesn't take it), retries without it, then falls back to plain JSON.
 */
export async function callStructured<T extends z.ZodType>(input: StructuredCallInput<T>): Promise<z.infer<T>> {
  const c = getClient();
  const base = {
    model: input.model,
    max_tokens: input.maxTokens ?? 1500,
    system: input.system,
    messages: [{ role: "user" as const, content: input.user }],
  };

  const opts = {
    ...(input.timeoutMs ? { timeout: input.timeoutMs } : {}),
    ...(input.maxRetries !== undefined ? { maxRetries: input.maxRetries } : {}),
  };
  const attempts: (() => Promise<z.infer<T>>)[] = [];

  if (input.effort) {
    attempts.push(async () => {
      const msg = await c.messages.parse(
        {
          ...base,
          output_config: { format: zodOutputFormat(input.schema), effort: input.effort },
        },
        opts,
      );
      if (msg.parsed_output == null) throw new Error("Empty structured output");
      return msg.parsed_output as z.infer<T>;
    });
  }
  attempts.push(async () => {
    const msg = await c.messages.parse({ ...base, output_config: { format: zodOutputFormat(input.schema) } }, opts);
    if (msg.parsed_output == null) throw new Error("Empty structured output");
    return msg.parsed_output as z.infer<T>;
  });
  attempts.push(async () => {
    const msg = await c.messages.create(
      {
        ...base,
        system: `${input.system}\n\nReply with one JSON object only, no prose.`,
      },
      opts,
    );
    const text = msg.content
      .map((b) => (b.type === "text" ? b.text : ""))
      .join("")
      .trim();
    return input.schema.parse(extractJson(text));
  });

  let lastError: unknown;
  for (const attempt of attempts) {
    try {
      return await attempt();
    } catch (err) {
      lastError = err;
      const status = (err as { status?: number }).status;
      // Only a rejected option (400) or an unparseable answer is worth another request shape.
      // Timeouts, network errors, auth, rate limits and outages would just burn the clock.
      const reshapeable = status === 400 || (status === undefined && !(err instanceof Anthropic.APIConnectionError));
      if (!reshapeable) break;
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}
