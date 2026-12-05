// Best-effort, in-memory rate limit for visitor calls that spend API credit.
// On serverless each warm instance keeps its own window, which is enough to stop a runaway loop.

const hits = new Map<string, number[]>();

export function rateLimit(key: string, limit: number, windowMs: number, now = Date.now()): boolean {
  const arr = (hits.get(key) || []).filter((t) => now - t < windowMs);
  if (arr.length >= limit) {
    hits.set(key, arr);
    return false;
  }
  arr.push(now);
  hits.set(key, arr);
  if (hits.size > 5000) {
    for (const [k, v] of hits) if (v.every((t) => now - t >= windowMs)) hits.delete(k);
  }
  return true;
}

export function clientKey(req: Request): string {
  const fwd = req.headers.get("x-forwarded-for") || "";
  return fwd.split(",")[0].trim() || req.headers.get("x-real-ip") || "local";
}

/** Visitors: 12 drafts or transcriptions per 10 minutes per IP. The owner is not limited. */
export function visitorAllowed(req: Request, bucket: string): boolean {
  return rateLimit(`${bucket}:${clientKey(req)}`, 12, 10 * 60 * 1000);
}

export function _resetRateLimits() {
  hits.clear();
}
