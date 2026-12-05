// One place that talks to the Claude API with structured output and graceful fallbacks.

import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import type { z } from "zod";

let client: Anthropic | null = null;
function getClient(): Anthropic {
  if (!client) {
    client = new Anthropic({
      apiKey: process.env.ANTHROPIC_API_KEY,
      maxRetries: 1,
      timeout: 25_000,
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

  const attempts: (() => Promise<z.infer<T>>)[] = [];

  if (input.effort) {
    attempts.push(async () => {
      const msg = await c.messages.parse({
        ...base,
        output_config: { format: zodOutputFormat(input.schema), effort: input.effort },
      });
      if (msg.parsed_output == null) throw new Error("Empty structured output");
      return msg.parsed_output as z.infer<T>;
    });
  }
  attempts.push(async () => {
    const msg = await c.messages.parse({ ...base, output_config: { format: zodOutputFormat(input.schema) } });
    if (msg.parsed_output == null) throw new Error("Empty structured output");
    return msg.parsed_output as z.infer<T>;
  });
  attempts.push(async () => {
    const msg = await c.messages.create({
      ...base,
      system: `${input.system}\n\nReply with one JSON object only, no prose.`,
    });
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
      // Auth and rate-limit errors won't be fixed by a different request shape.
      if (status === 401 || status === 403 || status === 429) break;
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}
