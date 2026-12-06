"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { api } from "@/client/api";
import { forgetPhoto } from "@/client/fullPhoto";
import { useStatus } from "@/client/hooks";
import { addLocalNote, deleteLocalContact, getLocalContact, setLocalPromise, updateLocalContact } from "@/client/local";
import { downloadLocalVCard } from "@/client/vcard";
import { ContactPhotoViewer } from "@/components/ContactPhoto";
import { Banner, Button, Card, Chip, cx, Field, inputClass, Spinner, TopBar } from "@/components/ui";
import { formatDue } from "@/lib/dates";
import { buildMailto, looksLikeEmail } from "@/lib/email/mailto";
import { categoryLabel, tierLabel } from "@/lib/tiers";
import type { ContactWithRelations, PromiseItem } from "@/lib/types";

export default function PersonView({ id }: { id: string }) {
  const router = useRouter();
  const { status } = useStatus();
  const owner = !!status?.owner;
  const [c, setC] = useState<ContactWithRelations | null>(null);
  const [local, setLocal] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [armDelete, setArmDelete] = useState(false);
  const [editing, setEditing] = useState<{ name: string; role: string; company: string } | null>(null);

  const saveDetails = async () => {
    if (!editing || !c) return;
    const patch = {
      name: editing.name.trim() || null,
      role: editing.role.trim() || null,
      company: editing.company.trim() || null,
    };
    setBusy(true);
    try {
      if (local) updateLocalContact(id, patch);
      else await api.updateContact(id, patch);
      setC({ ...c, ...patch });
      setEditing(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save.");
    } finally {
      setBusy(false);
    }
  };
  const [showEmail, setShowEmail] = useState(false);
  const [showTranscript, setShowTranscript] = useState(false);
  const [viewing, setViewing] = useState(false);
  const [savingCard, setSavingCard] = useState(false);

  const saveLocalCard = async () => {
    if (!c) return;
    setSavingCard(true);
    try {
      await downloadLocalVCard(c);
    } catch {
      setError("Couldn't make the contact card.");
    } finally {
      setSavingCard(false);
    }
  };

  const [tick, setTick] = useState(0);
  const reload = useCallback(() => setTick((t) => t + 1), []);

  useEffect(() => {
    if (!status) return;
    let alive = true;
    (async () => {
      const l = getLocalContact(id);
      let next: ContactWithRelations | null = l;
      let err: string | null = null;
      if (!l) {
        if (!owner) err = "Not found on this phone.";
        else {
          try {
            next = (await api.getContact(id)).contact;
          } catch (e) {
            err = e instanceof Error ? e.message : "Couldn't load.";
          }
        }
      }
      if (!alive) return;
      setLocal(!!l);
      if (next) setC(next);
      setError(err);
    })();
    return () => {
      alive = false;
    };
  }, [id, owner, status, tick]);

  const togglePromise = async (p: PromiseItem) => {
    const next = p.status === "open" ? "done" : "open";
    setC((cur) => (cur ? { ...cur, promises: cur.promises.map((x) => (x.id === p.id ? { ...x, status: next } : x)) } : cur));
    try {
      if (local) setLocalPromise(id, p.id, next);
      else await api.setPromise(p.id, next);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't update.");
      reload();
    }
  };

  const saveNote = async () => {
    const text = note.trim();
    if (!text) return;
    setBusy(true);
    try {
      if (local) addLocalNote(id, text, "note");
      else await api.addNote(id, text);
      setNote("");
      reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save the note.");
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!armDelete) {
      setArmDelete(true);
      setTimeout(() => setArmDelete(false), 4000);
      return;
    }
    try {
      if (local) deleteLocalContact(id);
      else await api.deleteContact(id);
      void forgetPhoto(id);
      router.push("/people");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't delete.");
    }
  };

  if (!c) {
    return (
      <div className="flex min-h-dvh flex-col">
        <TopBar title="Person" back="/people" />
        <div className="flex flex-1 items-center justify-center px-5 text-stone-500">{error ? <Banner tone="red">{error}</Banner> : <Spinner />}</div>
      </div>
    );
  }

  const mine = c.promises.filter((p) => p.owner === "me");
  const theirs = c.promises.filter((p) => p.owner === "them");
  const privateNotes = c.notes.filter((n) => n.kind === "private");
  const notes = c.notes.filter((n) => n.kind === "note");
  const met = new Date(c.metAt);

  return (
    <div className="safe-bottom flex min-h-dvh flex-col">
      <TopBar
        title={c.name || "Unnamed"}
        back="/people"
        right={
          !editing ? (
            <button
              className="rounded-full px-3 py-1.5 text-sm font-semibold text-coral-700"
              onClick={() => setEditing({ name: c.name || "", role: c.role || "", company: c.company || "" })}
            >
              Edit
            </button>
          ) : null
        }
      />
      <div className="flex-1 space-y-4 px-5 pb-8">
        {error ? <Banner tone="red">{error}</Banner> : null}

        {editing ? (
          <Card className="space-y-3">
            <Field label="Name">
              <input
                className={inputClass}
                value={editing.name}
                autoCapitalize="words"
                autoCorrect="off"
                onChange={(e) => setEditing({ ...editing, name: e.target.value })}
              />
            </Field>
            <Field label="Role">
              <input className={inputClass} value={editing.role} onChange={(e) => setEditing({ ...editing, role: e.target.value })} />
            </Field>
            <Field label="Company">
              <input className={inputClass} value={editing.company} onChange={(e) => setEditing({ ...editing, company: e.target.value })} />
            </Field>
            <p className="text-xs text-stone-500">Only changes this card. The email already sent stays as it was.</p>
            <div className="flex gap-2">
              <Button className="flex-1" disabled={busy} onClick={() => void saveDetails()}>
                {busy ? <Spinner /> : null} Save
              </Button>
              <Button variant="secondary" className="flex-1" onClick={() => setEditing(null)}>
                Cancel
              </Button>
            </div>
          </Card>
        ) : null}

        <div className="flex items-center gap-4">
          {c.selfieThumb ? (
            <button type="button" onClick={() => setViewing(true)} aria-label="Open photo" className="shrink-0 rounded-3xl">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={c.selfieThumb} alt="Selfie" className="size-20 rounded-3xl object-cover" />
            </button>
          ) : (
            <div className="flex size-20 items-center justify-center rounded-3xl bg-coral-100 text-3xl font-bold text-coral-700">
              {(c.name || "?").slice(0, 1).toUpperCase()}
            </div>
          )}
          <div className="min-w-0 space-y-1">
            <p className="text-sm text-stone-600">{[c.role, c.company].filter(Boolean).join(", ") || "Role unknown"}</p>
            {c.email ? <p className="truncate text-sm font-semibold">{c.email}</p> : null}
            <p className="text-xs text-stone-500">
              Met {met.toLocaleDateString("en-US", { month: "short", day: "numeric" })} at{" "}
              {met.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}
              {c.eventName ? ` · ${c.eventName}` : ""}
              {c.location ? ` · ${c.location}` : ""}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {c.priority ? <Chip tone={c.priority === 1 ? "coral" : c.priority === 2 ? "amber" : "stone"}>Priority {c.priority}</Chip> : null}
          {owner && c.tier ? <Chip>{tierLabel(c.tier)}</Chip> : null}
          {owner ? <Chip>{categoryLabel(c.category)}</Chip> : null}
          {c.emailStatus === "sent" ? <Chip tone="green">Emailed</Chip> : c.emailStatus === "mailto" ? <Chip tone="green">Mail opened</Chip> : null}
        </div>

        {local ? (
          <button type="button" className={saveCardClass} disabled={savingCard} onClick={() => void saveLocalCard()}>
            {savingCard ? <Spinner /> : <ContactCardIcon />} Save to Contacts
          </button>
        ) : (
          // Opens as a contact sheet on iPhone ("Create New Contact"), photo included.
          <a className={saveCardClass} href={api.vcardUrl(id)}>
            <ContactCardIcon /> Save to Contacts
          </a>
        )}

        {c.building || c.topics.length ? (
          <Card className="space-y-2">
            {c.building ? <p><span className="font-semibold">Building:</span> {c.building}</p> : null}
            {c.topics.length ? <p><span className="font-semibold">Talked about:</span> {c.topics.join(", ")}</p> : null}
            {c.interests.length ? <p><span className="font-semibold">Into:</span> {c.interests.join(", ")}</p> : null}
          </Card>
        ) : null}

        {c.nextStepText ? (
          <Card className="space-y-1 border-coral-200 bg-coral-50">
            <p className="text-xs font-bold uppercase tracking-wide text-coral-700">Next step</p>
            <p className="font-semibold">{c.nextStepText}</p>
            {c.nextStepDue ? <p className="text-sm text-stone-600">{formatDue(c.nextStepDue)}</p> : null}
          </Card>
        ) : null}

        {mine.length || theirs.length ? (
          <Card className="space-y-4">
            <PromiseList title="I owe" items={mine} onToggle={togglePromise} />
            <PromiseList title="They owe" items={theirs} onToggle={togglePromise} />
          </Card>
        ) : null}

        {c.privateNote || c.privateSummary || c.priorityReason || privateNotes.length ? (
          <Card className="space-y-2 border-stone-300 bg-stone-100">
            <p className="text-xs font-bold uppercase tracking-wide text-stone-600">Private · never shared</p>
            {c.priorityReason ? <p className="font-semibold">{c.priorityReason}</p> : null}
            {c.privateSummary ? <p className="text-stone-700">{c.privateSummary}</p> : null}
            {(privateNotes.length ? privateNotes.map((n) => n.text) : c.privateNote ? [c.privateNote] : []).map((t, i) => (
              <p key={i} className="text-sm text-stone-500">“{t}”</p>
            ))}
          </Card>
        ) : null}

        {notes.length ? (
          <Card className="space-y-2">
            <p className="text-xs font-bold uppercase tracking-wide text-stone-500">Notes</p>
            {notes.map((n) => (
              <p key={n.id} className="text-sm">
                <span className="text-stone-400">{new Date(n.createdAt).toLocaleDateString("en-US", { month: "short", day: "numeric" })} · </span>
                {n.text}
              </p>
            ))}
          </Card>
        ) : null}

        <Card className="space-y-3">
          <textarea className={cx(inputClass, "min-h-24")} placeholder="Add a note" value={note} onChange={(e) => setNote(e.target.value)} />
          <Button variant="secondary" className="w-full" disabled={!note.trim() || busy} onClick={() => void saveNote()}>
            {busy ? <Spinner /> : null} Save note
          </Button>
        </Card>

        {c.emailBody ? (
          <Card className="space-y-2">
            <button className="flex w-full items-center justify-between text-left" onClick={() => setShowEmail((v) => !v)}>
              <span className="text-xs font-bold uppercase tracking-wide text-stone-500">
                Follow-up email{c.emailSentAt ? ` · ${new Date(c.emailSentAt).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}` : ""}
              </span>
              <span className="text-sm text-coral-700">{showEmail ? "Hide" : "Show"}</span>
            </button>
            {showEmail ? (
              <>
                <p className="font-semibold">{c.emailSubject}</p>
                <pre className="whitespace-pre-wrap font-sans text-sm leading-relaxed text-stone-800">{c.emailBody}</pre>
                {c.email && looksLikeEmail(c.email) && c.emailStatus !== "sent" ? (
                  <a
                    className="inline-flex min-h-11 items-center rounded-2xl border border-stone-300 px-4 text-sm font-semibold"
                    href={buildMailto(c.email, c.emailSubject || "", c.emailBody)}
                  >
                    Open in Mail
                  </a>
                ) : null}
              </>
            ) : null}
          </Card>
        ) : null}

        {c.transcript ? (
          <Card className="space-y-2">
            <button className="flex w-full items-center justify-between text-left" onClick={() => setShowTranscript((v) => !v)}>
              <span className="text-xs font-bold uppercase tracking-wide text-stone-500">What you said together</span>
              <span className="text-sm text-coral-700">{showTranscript ? "Hide" : "Show"}</span>
            </button>
            {showTranscript ? <p className="text-sm text-stone-700">{c.transcript}</p> : null}
          </Card>
        ) : null}

        <Button variant="danger" className="w-full" onClick={() => void remove()}>
          {armDelete ? "Tap again to delete" : "Delete"}
        </Button>
      </div>
      {viewing ? <ContactPhotoViewer c={c} local={local} onClose={() => setViewing(false)} /> : null}
    </div>
  );
}

const saveCardClass =
  "inline-flex min-h-11 items-center gap-2 rounded-2xl border border-stone-300 bg-white px-4 text-sm font-semibold text-stone-900 active:scale-[0.98] disabled:opacity-50";

function ContactCardIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden>
      <rect x="3" y="4.5" width="18" height="15" rx="3" stroke="currentColor" strokeWidth="2" />
      <circle cx="9.5" cy="11" r="2.3" stroke="currentColor" strokeWidth="1.8" />
      <path d="M5.8 16.5c.6-1.7 2-2.6 3.7-2.6s3.1.9 3.7 2.6M15 10h3M15 13.5h3" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

function PromiseList({ title, items, onToggle }: { title: string; items: PromiseItem[]; onToggle: (p: PromiseItem) => void }) {
  if (!items.length) return null;
  return (
    <div className="space-y-2">
      <p className="text-xs font-bold uppercase tracking-wide text-stone-500">{title}</p>
      {items.map((p) => (
        <label key={p.id} className="flex items-start gap-3">
          <input type="checkbox" className="mt-1 size-5 accent-coral-500" checked={p.status === "done"} onChange={() => onToggle(p)} />
          <span className={cx("flex-1", p.status === "done" && "text-stone-400 line-through")}>
            {p.text}
            {p.due ? <span className="ml-1 text-xs text-stone-500">· {formatDue(p.due)}</span> : p.dueHint ? <span className="ml-1 text-xs text-stone-500">· {p.dueHint}</span> : null}
          </span>
        </label>
      ))}
    </div>
  );
}
