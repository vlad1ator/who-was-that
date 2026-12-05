import { correctTranscript } from "@/lib/config/owner";
// Speech to text. Deepgram by default; mock mode returns canned notes.
// To switch providers, add a function with the same signature and change `transcribe`.

import { nextMockTranscript } from "@/lib/ai/mockData";

export interface TranscribeResult {
  transcript: string;
  provider: "deepgram" | "mock";
  mock: boolean;
  confidence?: number;
}

export interface TranscribeOptions {
  mode: "together" | "private";
  live: boolean;
  keyterms?: string[];
  fetchImpl?: typeof fetch;
}

export class SttError extends Error {}

export function deepgramUrl(keyterms: string[] = []): string {
  const params = new URLSearchParams({
    model: process.env.DEEPGRAM_MODEL || "nova-3",
    smart_format: "true",
    punctuate: "true",
    language: "en",
  });
  for (const k of keyterms.slice(0, 50)) params.append("keyterm", k);
  return `https://api.deepgram.com/v1/listen?${params.toString()}`;
}

async function deepgram(
  audio: ArrayBuffer,
  mimeType: string,
  keyterms: string[],
  fetchImpl: typeof fetch,
): Promise<TranscribeResult> {
  const call = (terms: string[]) =>
    fetchImpl(deepgramUrl(terms), {
      method: "POST",
      headers: {
        Authorization: `Token ${process.env.DEEPGRAM_API_KEY}`,
        "Content-Type": (mimeType || "audio/mp4").split(";")[0].trim(),
      },
      body: audio,
      signal: AbortSignal.timeout(15_000),
    });

  let res = await call(keyterms);
  // If key terms are ever rejected, retry once without them rather than fail the moment.
  if (res.status === 400 && keyterms.length > 0) res = await call([]);

  const data = (await res.json().catch(() => ({}))) as {
    results?: { channels?: { alternatives?: { transcript?: string; confidence?: number }[] }[] };
    err_msg?: string;
    message?: string;
  };
  if (!res.ok) {
    throw new SttError(`Deepgram error ${res.status}: ${data.err_msg || data.message || "unknown"}`);
  }
  const alt = data.results?.channels?.[0]?.alternatives?.[0];
  return {
    transcript: correctTranscript((alt?.transcript || "").trim()),
    provider: "deepgram",
    mock: false,
    confidence: alt?.confidence,
  };
}

export async function transcribe(
  audio: ArrayBuffer,
  mimeType: string,
  opts: TranscribeOptions,
): Promise<TranscribeResult> {
  if (!opts.live) {
    return { transcript: nextMockTranscript(opts.mode), provider: "mock", mock: true };
  }
  return deepgram(audio, mimeType, opts.keyterms || [], opts.fetchImpl || fetch);
}
