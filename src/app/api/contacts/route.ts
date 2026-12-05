import { isOwner } from "@/lib/auth";
import { contactPatchFromBody, promisesFromBody } from "@/lib/contactInput";
import { fail, json, readJson, str } from "@/lib/http";
import { getStore } from "@/lib/store";

export async function GET(req: Request) {
  if (!isOwner(req)) return fail(401, "Unlock as the owner to see saved contacts.");
  const url = new URL(req.url);
  const store = await getStore();
  const contacts = await store.listContacts({
    query: str(url.searchParams.get("q"), 200) || undefined,
    since: str(url.searchParams.get("since"), 40) || undefined,
    limit: 200,
  });
  return json({ contacts, store: store.kind });
}

export async function POST(req: Request) {
  if (!isOwner(req)) return fail(401, "Unlock as the owner to save contacts.");
  const body = await readJson<{ contact?: Record<string, unknown>; promises?: unknown }>(req, 400_000);
  if (!body?.contact) return fail(400, "Missing contact.");
  const store = await getStore();
  try {
    const created = await store.createContact(contactPatchFromBody(body.contact), promisesFromBody(body.promises));
    return json({ contact: created, store: store.kind });
  } catch (err) {
    console.error("[contacts.create]", err);
    return fail(502, err instanceof Error ? err.message : "Save failed.");
  }
}
