"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "@/client/api";
import { useStatus } from "@/client/hooks";
import { listLocalContacts, listUnsynced, removeUnsynced, type UnsyncedItem } from "@/client/local";
import { Banner, Button, Chip, cx, inputClass, Spinner, TopBar } from "@/components/ui";
import { formatDue } from "@/lib/dates";
import { categoryLabel, tierLabel } from "@/lib/tiers";
import type { ContactWithRelations } from "@/lib/types";

type Filter = "all" | "today" | "p1" | "due";

function sortForList(xs: ContactWithRelations[]) {
  const p = (c: ContactWithRelations) => c.priority ?? 9;
  const t = (c: ContactWithRelations) => c.tier ?? 9;
  return [...xs].sort((a, b) => p(a) - p(b) || t(a) - t(b) || b.metAt.localeCompare(a.metAt));
}

export default function PeopleView() {
  const { status } = useStatus();
  const owner = !!status?.owner;
  const [contacts, setContacts] = useState<ContactWithRelations[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [unsynced, setUnsynced] = useState<UnsyncedItem[]>([]);
  const [syncing, setSyncing] = useState(false);

  const [tick, setTick] = useState(0);
  const reload = useCallback(() => setTick((t) => t + 1), []);

  useEffect(() => {
    if (!status) return;
    let alive = true;
    (async () => {
      let next: ContactWithRelations[];
      let err: string | null = null;
      try {
        next = owner ? (await api.listContacts()).contacts : listLocalContacts();
      } catch (e) {
        err = e instanceof Error ? e.message : "Couldn't load people.";
        next = listLocalContacts();
      }
      if (!alive) return;
      setContacts(next);
      setError(err);
      setUnsynced(listUnsynced());
    })();
    return () => {
      alive = false;
    };
  }, [status, owner, tick]);

  const retrySync = async () => {
    setSyncing(true);
    for (const item of listUnsynced()) {
      try {
        await api.createContact(item.contact, item.promises);
        removeUnsynced(item.localId);
      } catch {
        break;
      }
    }
    setSyncing(false);
    reload();
  };

  const shown = useMemo(() => {
    if (!contacts) return [];
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    const today = start.toISOString();
    const needle = q.toLowerCase().trim();
    return sortForList(
      contacts.filter((c) => {
        if (filter === "today" && c.metAt < today) return false;
        if (filter === "p1" && c.priority !== 1) return false;
        if (filter === "due" && !c.promises.some((p) => p.owner === "me" && p.status === "open")) return false;
        if (!needle) return true;
        return [c.name, c.company, c.role, c.building, ...c.topics].filter(Boolean).join(" ").toLowerCase().includes(needle);
      }),
    );
  }, [contacts, q, filter]);

  return (
    <div className="safe-bottom flex min-h-dvh flex-col">
      <TopBar title="People" back="/" right={contacts ? <Chip>{contacts.length}</Chip> : null} />
      <div className="space-y-3 px-5 pb-3">
        <input className={inputClass} placeholder="Search name, company, topic" value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="flex gap-2 overflow-x-auto">
          {(
            [
              ["all", "All"],
              ["today", "Today"],
              ["p1", "Priority 1"],
              ["due", "I owe"],
            ] as [Filter, string][]
          ).map(([k, label]) => (
            <button
              key={k}
              onClick={() => setFilter(k)}
              className={cx(
                "shrink-0 rounded-full px-4 py-2 text-sm font-semibold",
                filter === k ? "bg-stone-900 text-white" : "bg-white text-stone-700 ring-1 ring-stone-200",
              )}
            >
              {label}
            </button>
          ))}
        </div>
        {!owner && status ? (
          <Banner tone="stone">These people are saved only on this phone.</Banner>
        ) : null}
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
          <p className="py-10 text-center text-stone-500">No one here yet. Go meet someone.</p>
        ) : (
          shown.map((c) => <PersonRow key={c.id} c={c} owner={owner} />)
        )}
      </div>
    </div>
  );
}

function PersonRow({ c, owner }: { c: ContactWithRelations; owner: boolean }) {
  const mine = c.promises.filter((p) => p.owner === "me" && p.status === "open");
  const due = mine
    .map((p) => p.due)
    .filter(Boolean)
    .sort()[0] as string | undefined;
  return (
    <Link href={`/people/${encodeURIComponent(c.id)}`} className="flex gap-3 rounded-3xl border border-stone-200 bg-white p-4 shadow-sm">
      {c.selfieThumb ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={c.selfieThumb} alt="" className="size-14 shrink-0 rounded-2xl object-cover" />
      ) : (
        <div className="flex size-14 shrink-0 items-center justify-center rounded-2xl bg-coral-100 text-xl font-bold text-coral-700">
          {(c.name || "?").slice(0, 1).toUpperCase()}
        </div>
      )}
      <div className="min-w-0 flex-1 space-y-1">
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
      </div>
    </Link>
  );
}
