"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "@/client/api";
import { promoteLocalPhoto, uploadPendingPhotos } from "@/client/fullPhoto";
import { eventNameFrom, useSettings, useStatus } from "@/client/hooks";
import { listLocalContacts, listUnsynced, removeUnsynced, type UnsyncedItem } from "@/client/local";
import { ContactPhotoViewer } from "@/components/ContactPhoto";
import { Banner, Button, Chip, cx, inputClass, Spinner, TopBar } from "@/components/ui";
import { formatDue } from "@/lib/dates";
import { filterPeople, nextDue, openIOwe, PEOPLE_CHIPS, sortPeople, type PeopleChip } from "@/lib/people";
import { categoryLabel, tierLabel } from "@/lib/tiers";
import type { ContactWithRelations } from "@/lib/types";

const CHIP_LABELS: Record<PeopleChip, string> = {
  today: "Today",
  event: "This event",
  p1: "Priority 1",
  owe: "I owe",
};

// Search and chips survive opening a person and coming back (for this tab only).
const FILTER_KEY = "wwt:people-filter";

function readFilter(): { q: string; chips: PeopleChip[] } {
  try {
    const raw = JSON.parse(window.sessionStorage.getItem(FILTER_KEY) || "{}") as { q?: unknown; chips?: unknown };
    const chips = Array.isArray(raw.chips) ? raw.chips.filter((c): c is PeopleChip => (PEOPLE_CHIPS as readonly string[]).includes(c)) : [];
    return { q: typeof raw.q === "string" ? raw.q : "", chips };
  } catch {
    return { q: "", chips: [] };
  }
}

export default function PeopleView() {
  const { status } = useStatus();
  const settings = useSettings();
  const owner = !!status?.owner;
  const eventName = eventNameFrom(settings, status);
  const [contacts, setContacts] = useState<ContactWithRelations[] | null>(null);
  const [listLocal, setListLocal] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [chips, setChips] = useState<PeopleChip[]>([]);
  const restored = useRef(false);
  const [unsynced, setUnsynced] = useState<UnsyncedItem[]>([]);
  const [syncing, setSyncing] = useState(false);
  const [viewing, setViewing] = useState<ContactWithRelations | null>(null);

  const [tick, setTick] = useState(0);
  const reload = useCallback(() => setTick((t) => t + 1), []);

  useEffect(() => {
    if (!restored.current) return;
    try {
      window.sessionStorage.setItem(FILTER_KEY, JSON.stringify({ q, chips }));
    } catch {
      /* private mode */
    }
  }, [q, chips]);

  useEffect(() => {
    if (!status) return;
    let alive = true;
    (async () => {
      let next: ContactWithRelations[];
      let local = !owner;
      let err: string | null = null;
      try {
        next = owner ? (await api.listContacts()).contacts : listLocalContacts();
      } catch (e) {
        err = e instanceof Error ? e.message : "Couldn't load people.";
        next = listLocalContacts();
        local = true;
      }
      if (!alive) return;
      if (!restored.current) {
        // Back from a person card: same search and chips as before (unless they already typed).
        const f = readFilter();
        setQ((cur) => cur || f.q);
        setChips((cur) => (cur.length ? cur : f.chips));
        restored.current = true;
      }
      setContacts(next);
      setListLocal(local);
      setError(err);
      setUnsynced(listUnsynced());
    })();
    return () => {
      alive = false;
    };
  }, [status, owner, tick]);

  // Full-size photos that didn't upload yet (bad signal at the event) go up quietly now.
  useEffect(() => {
    if (owner) void uploadPendingPhotos();
  }, [owner]);

  const retrySync = async () => {
    setSyncing(true);
    for (const item of listUnsynced()) {
      try {
        const saved = await api.createContact(item.contact, item.promises);
        removeUnsynced(item.localId);
        if (item.photoKey) await promoteLocalPhoto(item.photoKey, saved.contact.id);
      } catch {
        break;
      }
    }
    setSyncing(false);
    reload();
  };

  const toggle = (k: PeopleChip) => setChips((cs) => (cs.includes(k) ? cs.filter((c) => c !== k) : [...cs, k]));

  const shown = useMemo(() => {
    if (!contacts) return [];
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    return sortPeople(filterPeople(contacts, { q, chips, eventName, todayStartIso: start.toISOString() }), chips);
  }, [contacts, q, chips, eventName]);

  const filtering = chips.length > 0 || q.trim() !== "";

  return (
    <div className="safe-bottom flex min-h-dvh flex-col">
      <TopBar title="People" back="/" right={contacts ? <Chip>{contacts.length}</Chip> : null} />
      <div className="space-y-3 px-5 pb-3">
        <div className="relative">
          <input
            className={cx(inputClass, "pr-11")}
            type="search"
            inputMode="search"
            enterKeyHint="search"
            autoCorrect="off"
            placeholder="Search name, company, event, topic"
            aria-label="Search people"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
          {q ? (
            <button
              type="button"
              aria-label="Clear search"
              className="absolute right-2 top-1/2 flex size-8 -translate-y-1/2 items-center justify-center rounded-full text-stone-500"
              onClick={() => setQ("")}
            >
              ✕
            </button>
          ) : null}
        </div>
        <div className="-mx-5 flex gap-2 overflow-x-auto px-5 pb-1" role="group" aria-label="Filters">
          <ChipButton on={chips.length === 0} onClick={() => setChips([])}>
            All
          </ChipButton>
          {PEOPLE_CHIPS.map((k) => (
            <ChipButton key={k} on={chips.includes(k)} onClick={() => toggle(k)} title={k === "event" ? eventName : undefined}>
              {CHIP_LABELS[k]}
            </ChipButton>
          ))}
        </div>
        {filtering && contacts ? (
          <p className="text-xs font-semibold text-stone-500" aria-live="polite">
            {shown.length} of {contacts.length}
            {chips.includes("event") ? ` · ${eventName}` : ""}
            {chips.includes("owe") ? " · soonest due first" : ""}
          </p>
        ) : null}
        {!owner && status ? <Banner tone="stone">These people are saved only on this phone.</Banner> : null}
        {owner && status?.services.store === "mock" ? (
          <Banner>Demo storage: these live in server memory and can vanish on redeploy. Add Supabase to keep them.</Banner>
        ) : null}
        {unsynced.length > 0 ? (
          <Banner>
            {unsynced.length} saved on this phone but not on the server yet.{" "}
            <Button variant="secondary" className="mt-2 w-full" onClick={() => void retrySync()} disabled={syncing}>
              {syncing ? <Spinner /> : null} Retry sync
            </Button>
          </Banner>
        ) : null}
        {error ? <Banner tone="red">{error}</Banner> : null}
      </div>

      <div className="flex-1 space-y-3 px-5 pb-6">
        {!contacts ? (
          <div className="flex justify-center py-10 text-stone-400">
            <Spinner />
          </div>
        ) : shown.length === 0 ? (
          <div className="space-y-3 py-10 text-center text-stone-500">
            <p>{contacts.length === 0 ? "No one here yet. Go meet someone." : "No one matches."}</p>
            {filtering && contacts.length > 0 ? (
              <button
                className="text-sm font-semibold text-coral-700"
                onClick={() => {
                  setQ("");
                  setChips([]);
                }}
              >
                Show everyone
              </button>
            ) : null}
          </div>
        ) : (
          shown.map((c) => <PersonRow key={c.id} c={c} owner={owner} onPhoto={() => setViewing(c)} />)
        )}
      </div>
      {viewing ? <ContactPhotoViewer c={viewing} local={listLocal} onClose={() => setViewing(null)} /> : null}
    </div>
  );
}

function ChipButton({ on, onClick, title, children }: { on: boolean; onClick: () => void; title?: string; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      title={title}
      onClick={onClick}
      className={cx(
        "min-h-10 shrink-0 rounded-full px-3.5 text-sm font-semibold",
        on ? "bg-stone-900 text-white" : "bg-white text-stone-700 ring-1 ring-stone-200",
      )}
    >
      {children}
    </button>
  );
}

function PersonRow({ c, owner, onPhoto }: { c: ContactWithRelations; owner: boolean; onPhoto: () => void }) {
  const mine = openIOwe(c);
  const due = nextDue(c);
  const href = `/people/${encodeURIComponent(c.id)}`;
  return (
    <div className="flex gap-3 rounded-3xl border border-stone-200 bg-white p-4 shadow-sm">
      {c.selfieThumb ? (
        <button type="button" onClick={onPhoto} aria-label={`Open photo of ${c.name || "this person"}`} className="shrink-0 self-start rounded-2xl">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={c.selfieThumb} alt="" className="size-14 rounded-2xl object-cover" />
        </button>
      ) : (
        <Link
          href={href}
          tabIndex={-1}
          aria-hidden
          className="flex size-14 shrink-0 items-center justify-center rounded-2xl bg-coral-100 text-xl font-bold text-coral-700"
        >
          {(c.name || "?").slice(0, 1).toUpperCase()}
        </Link>
      )}
      <Link href={href} className="min-w-0 flex-1 space-y-1">
        <div className="flex items-center justify-between gap-2">
          <p className="truncate font-bold">{c.name || "Unnamed"}</p>
          {c.priority ? <Chip tone={c.priority === 1 ? "coral" : c.priority === 2 ? "amber" : "stone"}>P{c.priority}</Chip> : null}
        </div>
        <p className="truncate text-sm text-stone-600">
          {[c.role, c.company].filter(Boolean).join(", ") || c.building || categoryLabel(c.category)}
        </p>
        <div className="flex flex-wrap gap-1.5">
          {owner && c.tier ? <Chip>{tierLabel(c.tier)}</Chip> : null}
          {c.emailStatus === "sent" ? <Chip tone="green">Emailed</Chip> : c.emailStatus === "mailto" ? <Chip tone="green">Mail opened</Chip> : <Chip>Note only</Chip>}
          {mine.length ? <Chip tone="amber">I owe {mine.length}{due ? ` · ${formatDue(due)}` : ""}</Chip> : null}
        </div>
      </Link>
    </div>
  );
}
