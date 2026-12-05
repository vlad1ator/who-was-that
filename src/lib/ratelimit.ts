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

/**
 * Visitors: VISITOR_LIMIT (default 30) calls per endpoint per 10 minutes per IP. The owner is not limited.
 * A whole hackathon can share one Wi-Fi IP, so keep this generous; it only exists to stop a runaway loop.
 */
export function visitorAllowed(req: Request, bucket: string): boolean {
  const limit = Number(process.env.VISITOR_LIMIT) || 30;
  return rateLimit(`${bucket}:${clientKey(req)}`, limit, 10 * 60 * 1000);
}

export function _resetRateLimits() {
  hits.clear();
}
