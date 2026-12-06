"use client";

// The photo viewer for a contact: the card's thumbnail at once, the full-size selfie when it loads.

import { useCallback } from "react";
import { loadFullPhoto } from "@/client/fullPhoto";
import PhotoViewer from "@/components/PhotoViewer";
import type { Contact } from "@/lib/types";

export function ContactPhotoViewer({
  c,
  local,
  onClose,
}: {
  c: Pick<Contact, "id" | "name" | "selfieThumb">;
  local: boolean;
  onClose: () => void;
}) {
  const id = c.id;
  const load = useCallback(() => loadFullPhoto({ id }, local), [id, local]);
  if (!c.selfieThumb) return null;
  return <PhotoViewer thumb={c.selfieThumb} loadFull={load} alt={c.name ? `Photo with ${c.name}` : "Photo"} onClose={onClose} />;
}
