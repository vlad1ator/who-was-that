import { ownerCookie } from "@/lib/auth";
import { json } from "@/lib/http";

export async function POST(req: Request) {
  return json({ owner: false }, { headers: { "Set-Cookie": ownerCookie(req, null) } });
}
