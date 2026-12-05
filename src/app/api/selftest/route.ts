import { isOwner } from "@/lib/auth";
import { fail, json } from "@/lib/http";
import { runSelfTest } from "@/lib/selftest";

export const maxDuration = 60;

// Owner only: it spends a few cents of API calls and reveals which keys are set.
export async function POST(req: Request) {
  if (!isOwner(req)) return fail(401, "Unlock as the owner first.");
  return json(await runSelfTest());
}
