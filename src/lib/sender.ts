import { strOrNull } from "@/lib/http";
import type { SenderProfile } from "@/lib/types";

/** A visitor signs their own emails. Their profile comes from their phone, never stored here. */
export function visitorSender(v: { name?: unknown; about?: unknown; link?: unknown } | undefined | null): SenderProfile | null {
  const name = strOrNull(v?.name, 80);
  if (!name) return null;
  const about = strOrNull(v?.about, 200);
  const link = strOrNull(v?.link, 200);
  return {
    kind: "visitor",
    name,
    firstName: name.split(/\s+/)[0],
    aboutMe: about,
    signature: [name, ...(link ? [link] : [])],
  };
}
