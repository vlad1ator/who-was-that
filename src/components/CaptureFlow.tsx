"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError, type StatusResponse } from "@/client/api";
import { savePhotoForServerContact } from "@/client/fullPhoto";
import { eventNameFrom, useSettings, useStatus, useWakeLock } from "@/client/hooks";
import { resizeToJpeg } from "@/client/image";
import {
  addLocalNote,
  createLocalContact,
  getLocalContact,
  listLocalContacts,
  queueUnsynced,
  saveSettings,
  updateLocalContact,
} from "@/client/local";
import { putLocalPhoto } from "@/client/photos";
import { recordingSupported, VoiceRecorder } from "@/client/recorder";
import { LevelBars, RecordButton } from "@/components/RecordButton";
import { Banner, Button, Card, Chip, cx, Field, IconLink, inputClass, Spinner } from "@/components/ui";
import { formatDue, resolveDueHint } from "@/lib/dates";
import { fillName, firstNameOf } from "@/lib/email/assemble";
import { buildMailto, looksLikeEmail } from "@/lib/email/mailto";
import { categoryLabel, computeTier, tierLabel } from "@/lib/tiers";
import type { Contact, DraftResult, NewContact, NewPromise, PrivateCard } from "@/lib/types";

type Mode = "together" | "private";
type Step =
  | "idle"
  | "recording"
  | "typing"
  | "next"
  | "handoff"
  | "review"
  | "sending"
  | "sent"
  | "private-working"
  | "private-done";

interface Job {
  status: "idle" | "transcribing" | "drafting" | "ready" | "error";
  transcript?: string;
  draft?: DraftResult;
  error?: string;
}

interface Capture {
  startedAt: string;
  lat: number | null;
  lng: number | null;
  eventName: string;
  theirName: string;
  theirEmail: string;
  selfieFull: string | null;
  selfieThumb: string | null;
  includeSelfie: boolean;
  subject: string;
  body: string;
  dirty: boolean;
}

interface LastContact {
  id: string;
  name: string | null;
  local: boolean;
  at: number;
  bayArea: boolean | null;
  category: Contact["category"];
  company: string | null;
  role: string | null;
  building: string | null;
  topics: string[];
}

const MAX_MS = 20_000;

// Call only from event handlers: reading the clock during render breaks prerendering.
function emptyCapture(eventName: string): Capture {
  return {
    startedAt: new Date().toISOString(),
    lat: null,
    lng: null,
    eventName,
    theirName: "",
    theirEmail: "",
    selfieFull: null,
    selfieThumb: null,
    includeSelfie: false,
    subject: "",
    body: "",
    dirty: false,
  };
}

function timeLabel(iso: string) {
  return new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
}

export default function CaptureFlow() {
  const { status } = useStatus();
  const settings = useSettings();
  const owner = !!status?.owner;
  const eventName = eventNameFrom(settings, status);

  const [mode, setMode] = useState<Mode>("together");
  const [step, setStep] = useState<Step>("idle");
  const [level, setLevel] = useState(0);
  const [levels, setLevels] = useState<number[]>([]);
  const [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [job, setJob] = useState<Job>({ status: "idle" });
  const [cap, setCap] = useState<Capture>({
    startedAt: "",
    lat: null,
    lng: null,
    eventName: "",
    theirName: "",
    theirEmail: "",
    selfieFull: null,
    selfieThumb: null,
    includeSelfie: false,
    subject: "",
    body: "",
    dirty: false,
  });
  const [typed, setTyped] = useState("");
  const [sendError, setSendError] = useState<string | null>(null);
  const [sentInfo, setSentInfo] = useState<{ to: string; at: string; mock: boolean; via: "gmail" | "mailto" | "none" } | null>(null);
  const [last, setLast] = useState<LastContact | null>(null);
  const [privJob, setPrivJob] = useState<{ status: "working" | "ready" | "error"; transcript?: string; card?: PrivateCard; error?: string; rough?: boolean; savedTo?: string | null }>({ status: "working" });
  const [pickList, setPickList] = useState<LastContact[] | null>(null);
  const [today, setToday] = useState<{ people: number; sent: number }>({ people: 0, sent: 0 });
  const [visitorName, setVisitorName] = useState("");

  const recRef = useRef<VoiceRecorder | null>(null);
  // True while the mic is starting (Safari may be showing its permission prompt).
  const startingRef = useRef(false);
  const stopWhenStarted = useRef(false);
  // Re-record keeps the name, email and selfie they already typed.
  const rerecordRef = useRef(false);
  const tickRef = useRef<number | null>(null);
  const selfieInput = useRef<HTMLInputElement | null>(null);
  const jobSeq = useRef(0);

  useWakeLock(true);

  // ---------- today's counter ----------
  const refreshToday = useCallback(async () => {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    const since = start.toISOString();
    try {
      let xs: Contact[] = [];
      if (owner) xs = (await api.listContacts()).contacts;
      else xs = listLocalContacts();
      const todays = xs.filter((c) => c.metAt >= since);
      setToday({
        people: todays.length,
        sent: todays.filter((c) => c.emailStatus === "sent" || c.emailStatus === "mailto").length,
      });
    } catch {
      /* counter is decoration */
    }
  }, [owner]);

  useEffect(() => {
    if (status) void refreshToday();
  }, [status, refreshToday]);

  // ---------- recording ----------
  const stopTicker = () => {
    if (tickRef.current) window.clearInterval(tickRef.current);
    tickRef.current = null;
  };

  const startRecording = async () => {
    setError(null);
    if (!recordingSupported()) {
      setError("This browser can't record audio. Use Safari on iPhone, or tap \"Type instead\".");
      return;
    }
    if (mode === "together" && !owner && !settings?.visitor.name) {
      setError("Add your name first, so the email is signed by you.");
      return;
    }
    if (startingRef.current || recRef.current) return;
    const rec = new VoiceRecorder();
    startingRef.current = true;
    stopWhenStarted.current = false;
    try {
      await rec.start();
    } catch {
      setError("Microphone blocked. Allow it for this site in Safari settings (aA button), then try again.");
      return;
    } finally {
      startingRef.current = false;
    }
    if (stopWhenStarted.current) {
      // The finger lifted while Safari asked for the mic. Don't record by surprise.
      stopWhenStarted.current = false;
      rec.cancel();
      setError(null);
      setStep("idle");
      return;
    }
    recRef.current = rec;
    if (mode === "together") {
      const keep = rerecordRef.current;
      setCap((prev) =>
        keep
          ? {
              ...emptyCapture(eventName),
              startedAt: prev.startedAt || new Date().toISOString(),
              lat: prev.lat,
              lng: prev.lng,
              theirName: prev.theirName,
              theirEmail: prev.theirEmail,
              selfieFull: prev.selfieFull,
              selfieThumb: prev.selfieThumb,
              includeSelfie: prev.includeSelfie,
            }
          : emptyCapture(eventName),
      );
      setJob({ status: "idle" });
      setSentInfo(null);
      setSendError(null);
      if (!keep) stampLocation();
    }
    setStep("recording");
    setElapsed(0);
    tickRef.current = window.setInterval(() => {
      const r = recRef.current;
      if (!r) return;
      const lv = r.level();
      setLevel(lv);
      setLevels((ls) => [...ls.slice(-23), lv]);
      const ms = r.elapsedMs();
      setElapsed(ms);
      if (ms >= MAX_MS) void stopRecording();
    }, 80);
  };

  const stopRecording = async () => {
    if (startingRef.current) {
      stopWhenStarted.current = true;
      return;
    }
    stopTicker();
    const rec = recRef.current;
    recRef.current = null;
    setLevel(0);
    setLevels([]);
    if (!rec) return;
    let recording;
    try {
      recording = await rec.stop();
    } catch {
      setStep("idle");
      setError("Recording failed. Try again, or tap \"Type instead\".");
      return;
    }
    if (recording.durationMs < 900 || recording.blob.size < 1000) {
      setStep("idle");
      setError("That was too short. Hold the button, or tap once to start and once to stop.");
      return;
    }
    if (mode === "together") {
      const back = rerecordRef.current;
      rerecordRef.current = false;
      setStep(back ? "review" : "next");
      void runTogether({ blob: recording.blob });
    } else {
      setStep("private-working");
      void runPrivate({ blob: recording.blob });
    }
  };

  const stampLocation = () => {
    if (!settings?.stampLocation || !("geolocation" in navigator)) return;
    navigator.geolocation.getCurrentPosition(
      (pos) =>
        setCap((c) => ({
          ...c,
          lat: Math.round(pos.coords.latitude * 1e4) / 1e4,
          lng: Math.round(pos.coords.longitude * 1e4) / 1e4,
        })),
      () => {},
      { enableHighAccuracy: false, timeout: 6000, maximumAge: 120_000 },
    );
  };

  // ---------- together job: transcribe, then draft ----------
  const runTogether = async (input: { blob?: Blob; text?: string }) => {
    const seq = ++jobSeq.current;
    try {
      let transcript = input.text?.trim() || "";
      if (!transcript && input.blob) {
        setJob({ status: "transcribing" });
        transcript = (await api.transcribe(input.blob, "together")).transcript;
      }
      if (seq !== jobSeq.current) return;
      setJob({ status: "drafting", transcript });
      const visitor = owner ? undefined : settings?.visitor;
      const draft = await api.draft(transcript, eventName, visitor);
      if (seq !== jobSeq.current) return;
      setJob({ status: "ready", transcript, draft });
    } catch (e) {
      if (seq !== jobSeq.current) return;
      setJob((j) => ({ ...j, status: "error", error: e instanceof Error ? e.message : "Something went wrong." }));
    }
  };

  // When the draft arrives (or the name changes), fill the editable email unless it was edited.
  useEffect(() => {
    if (job.status !== "ready" || !job.draft) return;
    setCap((c) => {
      if (c.dirty) return c;
      const first = firstNameOf(c.theirName) || firstNameOf(job.draft!.extraction.nameHeard);
      return { ...c, subject: fillName(job.draft!.subject, first), body: fillName(job.draft!.body, first) };
    });
  }, [job, cap.theirName]);

  // ---------- selfie ----------
  const onSelfie = async (file: File | undefined) => {
    if (!file) return;
    try {
      const [full, thumb] = await Promise.all([resizeToJpeg(file, 1200, 0.82), resizeToJpeg(file, 320, 0.7)]);
      setCap((c) => ({ ...c, selfieFull: full, selfieThumb: thumb, includeSelfie: true }));
    } catch {
      setError("Couldn't read that photo. Try again.");
    }
  };

  // ---------- saving ----------
  const buildContact = (emailStatus: Contact["emailStatus"], gmailId: string | null): { contact: NewContact; promises: NewPromise[] } => {
    const d = job.draft;
    const ext = d?.extraction;
    const contact: NewContact = {
      name: cap.theirName.trim() || ext?.nameHeard || null,
      email: cap.theirEmail.trim() || null,
      company: ext?.company ?? null,
      role: ext?.role ?? null,
      seniority: ext?.seniority ?? null,
      building: ext?.building ?? null,
      location: ext?.location ?? null,
      bayArea: ext?.bayArea ?? null,
      interests: ext?.interests ?? [],
      topics: ext?.topics ?? [],
      category: ext?.category ?? "other",
      tier: d?.tier ?? null,
      nextStepType: ext?.nextStep.type ?? "none",
      nextStepText: ext?.nextStep.text ?? null,
      nextStepDue: resolveDueHint(ext?.nextStep.dueHint ?? null),
      eventName: cap.eventName || eventName,
      metAt: cap.startedAt,
      metLat: cap.lat,
      metLng: cap.lng,
      transcript: ext?.cleanedTranscript ?? job.transcript ?? null,
      emailSubject: cap.subject || null,
      emailBody: cap.body || null,
      emailStatus,
      emailSentAt: emailStatus === "sent" || emailStatus === "mailto" ? new Date().toISOString() : null,
      gmailMessageId: gmailId,
      selfieThumb: cap.includeSelfie ? cap.selfieThumb : null,
    };
    const promises: NewPromise[] = [
      ...(ext?.myPromises ?? []).map((p) => ({ owner: "me" as const, text: p.text, dueHint: p.dueHint, due: resolveDueHint(p.dueHint) })),
      ...(ext?.theirPromises ?? []).map((p) => ({ owner: "them" as const, text: p.text, dueHint: p.dueHint, due: resolveDueHint(p.dueHint) })),
    ];
    return { contact, promises };
  };

  const saveContact = async (emailStatus: Contact["emailStatus"], gmailId: string | null) => {
    const { contact, promises } = buildContact(emailStatus, gmailId);
    const lastBase = {
      name: contact.name ?? null,
      at: Date.now(),
      bayArea: contact.bayArea ?? null,
      category: contact.category ?? "other",
      company: contact.company ?? null,
      role: contact.role ?? null,
      building: contact.building ?? null,
      topics: contact.topics ?? [],
    };
    // The full-size selfie (about 1200 px) is kept for the photo viewer; the card keeps the 320 px thumb.
    const full = cap.includeSelfie ? cap.selfieFull : null;
    if (owner) {
      let savedId: string | null = null;
      try {
        savedId = (await api.createContact(contact, promises)).contact.id;
      } catch {
        // Keep it on the phone and let People retry later. The email already went out.
        const local = createLocalContact(contact, promises);
        if (full) await putLocalPhoto(local.id, full);
        queueUnsynced(contact, promises, full ? local.id : undefined);
        setLast({ id: local.id, local: true, ...lastBase });
      }
      if (savedId) {
        setLast({ id: savedId, local: false, ...lastBase });
        // Stored on the phone first, then uploaded in the background; People retries if it fails.
        if (full) await savePhotoForServerContact(savedId, full);
      }
    } else {
      const local = createLocalContact(contact, promises);
      if (full) await putLocalPhoto(local.id, full);
      setLast({ id: local.id, local: true, ...lastBase });
    }
    void refreshToday();
  };

  // ---------- sending ----------
  const sendViaGmail = async () => {
    setSendError(null);
    setStep("sending");
    try {
      const res = await api.send({
        to: cap.theirEmail.trim(),
        toName: cap.theirName.trim() || null,
        subject: cap.subject,
        body: cap.body,
        selfie: cap.includeSelfie ? cap.selfieFull : null,
      });
      await saveContact("sent", res.id);
      setSentInfo({ to: cap.theirName.trim() || cap.theirEmail.trim(), at: new Date().toISOString(), mock: res.mock, via: "gmail" });
      setStep("sent");
    } catch (e) {
      const hint = e instanceof ApiError && typeof e.body.hint === "string" ? ` ${e.body.hint}` : "";
      setSendError((e instanceof Error ? e.message : "Send failed.") + hint);
      setStep("review");
    }
  };

  const sendViaMailto = async () => {
    const href = buildMailto(cap.theirEmail.trim(), cap.subject, cap.body);
    await saveContact("mailto", null);
    setSentInfo({ to: cap.theirName.trim() || cap.theirEmail.trim(), at: new Date().toISOString(), mock: false, via: "mailto" });
    setStep("sent");
    window.location.href = href;
  };

  const saveWithoutEmail = async () => {
    await saveContact("none", null);
    setSentInfo({ to: cap.theirName.trim() || job.draft?.extraction.nameHeard || "them", at: new Date().toISOString(), mock: false, via: "none" });
    setStep("sent");
  };

  // ---------- private note ----------
  const runPrivate = async (input: { blob?: Blob; text?: string }) => {
    setPrivJob({ status: "working" });
    setPickList(null);
    try {
      let transcript = input.text?.trim() || "";
      if (!transcript && input.blob) transcript = (await api.transcribe(input.blob, "private")).transcript;
      const target = last && Date.now() - last.at < 45 * 60 * 1000 ? last : null;
      const ctx = target
        ? { name: target.name, company: target.company, role: target.role, building: target.building, topics: target.topics }
        : null;
      const res = await api.privateCard(transcript, ctx, target?.category);
      setPrivJob({ status: "ready", transcript, card: res.card, rough: res.rough, savedTo: null });
      if (target) await savePrivate(target, transcript, res.card);
      else await loadPickList();
    } catch (e) {
      setPrivJob({ status: "error", error: e instanceof Error ? e.message : "Something went wrong." });
    }
  };

  const loadPickList = async () => {
    try {
      const xs: Contact[] = owner ? (await api.listContacts()).contacts : listLocalContacts();
      const recent = [...xs].sort((a, b) => b.metAt.localeCompare(a.metAt)).slice(0, 8);
      setPickList(
        recent.map((c) => ({
          id: c.id,
          name: c.name,
          local: !owner,
          at: Date.parse(c.metAt),
          bayArea: c.bayArea,
          category: c.category,
          company: c.company,
          role: c.role,
          building: c.building,
          topics: c.topics,
        })),
      );
    } catch {
      setPickList([]);
    }
  };

  const savePrivate = async (target: LastContact | null, transcript: string, card: PrivateCard) => {
    const patch: Partial<Contact> = {
      priority: card.priority,
      priorityReason: card.reason || null,
      privateNote: transcript,
      privateSummary: card.privateSummary || null,
      category: card.category,
      tier: computeTier(card.category, target?.bayArea ?? null),
      ...(card.seniority ? { seniority: card.seniority } : {}),
      ...(card.nextAction ? { nextStepText: card.nextAction, nextStepDue: resolveDueHint(card.dueHint) } : {}),
    };
    try {
      if (!target) {
        // Someone new: a note-only contact.
        const base: NewContact = { name: card.nameHeard, eventName, metAt: new Date().toISOString(), emailStatus: "none", ...patch };
        if (owner) {
          const saved = await api.createContact(base, []);
          setPrivJob((p) => ({ ...p, savedTo: saved.contact.name || "a new person" }));
        } else {
          const local = createLocalContact(base, []);
          addLocalNote(local.id, transcript, "private");
          setPrivJob((p) => ({ ...p, savedTo: local.name || "a new person" }));
        }
      } else if (target.local) {
        if (getLocalContact(target.id)) {
          updateLocalContact(target.id, patch);
          addLocalNote(target.id, transcript, "private");
        }
        setPrivJob((p) => ({ ...p, savedTo: target.name || "them" }));
      } else {
        await api.updateContact(target.id, patch);
        setPrivJob((p) => ({ ...p, savedTo: target.name || "them" }));
      }
      setPickList(null);
      void refreshToday();
    } catch (e) {
      setPrivJob((p) => ({ ...p, status: "error", error: e instanceof Error ? e.message : "Save failed." }));
    }
  };

  // ---------- helpers ----------
  const reset = () => {
    jobSeq.current++;
    rerecordRef.current = false;
    setStep("idle");
    setJob({ status: "idle" });
    setCap(emptyCapture(eventName));
    setTyped("");
    setError(null);
    setSendError(null);
  };

  const startPrivateForLast = () => {
    setMode("private");
    setStep("idle");
    setError(null);
  };

  const emailOk = looksLikeEmail(cap.theirEmail);
  const draftReady = job.status === "ready" && !!job.draft;
  const senderFirst = owner ? status?.ownerFirstName || "me" : settings?.visitor.name.split(" ")[0] || "me";

  // ---------- screens ----------
  if (!status || !settings) {
    return (
      <Shell status={status} today={today} eventName={eventName}>
        <div className="flex flex-1 items-center justify-center text-stone-500">
          <Spinner />
        </div>
      </Shell>
    );
  }

  if (step === "next") {
    return (
      <Shell status={status} today={today} eventName={eventName}>
        <div className="flex flex-1 flex-col justify-between gap-6 px-5 pb-6">
          <div className="space-y-4 pt-2">
            <JobLine job={job} />
            <h1 className="text-3xl font-bold tracking-tight">Got it. Now hand over the phone.</h1>
            <p className="text-stone-600">They type their name and email. The draft is ready by the time they finish.</p>
            {cap.selfieThumb ? (
              <div className="flex items-center gap-3">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={cap.selfieThumb} alt="Selfie" className="size-20 rounded-2xl object-cover" />
                <Button variant="ghost" onClick={() => selfieInput.current?.click()}>
                  Retake
                </Button>
              </div>
            ) : null}
          </div>
          <div className="space-y-3">
            {!cap.selfieThumb ? (
              <Button
                variant="secondary"
                size="lg"
                className="w-full border-2 border-coral-300 text-coral-700"
                onClick={() => selfieInput.current?.click()}
              >
                <CameraIcon /> Selfie together first
              </Button>
            ) : null}
            <Button size="lg" className="w-full" onClick={() => setStep("handoff")}>
              Hand over the phone
            </Button>
            <button className="w-full py-2 text-sm text-stone-500" onClick={reset}>
              Cancel
            </button>
          </div>
          <SelfieInput inputRef={selfieInput} onFile={onSelfie} />
        </div>
      </Shell>
    );
  }

  if (step === "handoff") {
    return (
      <div className="safe-top safe-bottom flex min-h-dvh flex-col bg-white px-6">
        <div className="flex-1 space-y-6 pt-6">
          <div>
            <p className="text-sm font-semibold uppercase tracking-wide text-coral-600">Hi there</p>
            <h1 className="mt-1 text-3xl font-bold tracking-tight">Your details</h1>
            <p className="mt-2 text-stone-600">So {senderFirst} can send you the follow-up right now.</p>
          </div>
          <Field label="Your name">
            <input
              className={inputClass}
              value={cap.theirName}
              onChange={(e) => setCap((c) => ({ ...c, theirName: e.target.value }))}
              name="wwt-their-name"
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="words"
              spellCheck={false}
              enterKeyHint="next"
              placeholder="First and last name"
            />
          </Field>
          <Field label="Your email">
            <input
              className={inputClass}
              value={cap.theirEmail}
              onChange={(e) => setCap((c) => ({ ...c, theirEmail: e.target.value.trim() }))}
              type="text"
              inputMode="email"
              name="wwt-their-address"
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
              enterKeyHint="done"
              placeholder="name@example.com"
            />
          </Field>
          {cap.theirEmail && !emailOk ? <p className="text-sm text-red-700">That email doesn&apos;t look complete yet.</p> : null}
        </div>
        <div className="space-y-3 pb-2">
          <Button size="lg" className="w-full" disabled={!emailOk} onClick={() => setStep("review")}>
            Done, hand it back
          </Button>
          <button className="w-full py-2 text-sm text-stone-500" onClick={() => setStep("review")}>
            Skip the email
          </button>
        </div>
      </div>
    );
  }

  if (step === "review" || step === "sending") {
    return (
      <Shell status={status} today={today} eventName={eventName}>
        <div className="flex flex-1 flex-col gap-4 px-5 pb-6">
          <JobLine job={job} />
          {job.draft?.warning ? <Banner>{job.draft.warning}</Banner> : null}
          {job.status === "error" ? (
            <Card className="space-y-3">
              <p className="font-semibold text-red-700">{job.error}</p>
              <div className="flex flex-wrap gap-2">
                <Button variant="secondary" onClick={() => void runTogether({ text: job.transcript })} disabled={!job.transcript}>
                  Retry draft
                </Button>
                <Button variant="secondary" onClick={() => setStep("typing")}>
                  Type instead
                </Button>
              </div>
            </Card>
          ) : null}

          <Card className="space-y-3 p-4">
            <div className="text-sm text-stone-500">
              To:{" "}
              <span className="font-semibold text-stone-900">
                {cap.theirName ? `${cap.theirName} ` : ""}
                {cap.theirEmail ? `<${cap.theirEmail}>` : "no email"}
              </span>{" "}
              <button className="text-coral-700 underline" onClick={() => setStep("handoff")}>
                edit
              </button>
            </div>
            <div className="text-sm text-stone-500">
              From: <span className="font-semibold text-stone-900">{owner ? status.fromEmail || "your Gmail" : "your Mail app"}</span>
            </div>
            {cap.selfieThumb ? (
              <div className="flex items-center gap-3 text-sm">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={cap.selfieThumb} alt="Selfie" className="size-14 rounded-xl object-cover" />
                <label className="flex flex-1 items-center gap-2">
                  <input
                    type="checkbox"
                    className="size-5 accent-coral-500"
                    checked={cap.includeSelfie}
                    onChange={(e) => setCap((c) => ({ ...c, includeSelfie: e.target.checked }))}
                  />
                  {owner ? "Attach the selfie" : "Keep the selfie on their card"}
                </label>
                <button className="font-semibold text-coral-700" onClick={() => selfieInput.current?.click()}>
                  Retake
                </button>
              </div>
            ) : (
              <button
                className="flex w-full items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-coral-300 py-3 text-sm font-semibold text-coral-700"
                onClick={() => selfieInput.current?.click()}
              >
                <CameraIcon /> Take a selfie together
              </button>
            )}
            {draftReady ? (
              <>
                <input
                  className={cx(inputClass, "font-semibold")}
                  value={cap.subject}
                  onChange={(e) => setCap((c) => ({ ...c, subject: e.target.value, dirty: true }))}
                  aria-label="Subject"
                />
                <textarea
                  className={cx(inputClass, "min-h-80 leading-relaxed")}
                  value={cap.body}
                  onChange={(e) => setCap((c) => ({ ...c, body: e.target.value, dirty: true }))}
                  aria-label="Email"
                />
              </>
            ) : job.status !== "error" ? (
              <div className="space-y-2">
                <div className="shimmer h-12 rounded-2xl" />
                <div className="shimmer h-64 rounded-2xl" />
              </div>
            ) : null}
          </Card>

          <SelfieInput inputRef={selfieInput} onFile={onSelfie} />

          {sendError ? (
            <Banner tone="red">
              <p className="font-semibold">{sendError}</p>
              <div className="mt-2 flex flex-wrap gap-2">
                <Button variant="secondary" onClick={() => void sendViaGmail()}>
                  Try again
                </Button>
                <Button variant="secondary" onClick={() => void sendViaMailto()} disabled={!emailOk}>
                  Open in Mail instead
                </Button>
              </div>
            </Banner>
          ) : null}

          <div className="mt-auto space-y-3">
            {emailOk ? (
              owner ? (
                <Button size="lg" className="w-full" disabled={!draftReady || step === "sending"} onClick={() => void sendViaGmail()}>
                  {step === "sending" ? (
                    <>
                      <Spinner /> Sending
                    </>
                  ) : (
                    "Send"
                  )}
                </Button>
              ) : (
                <Button size="lg" className="w-full" disabled={!draftReady} onClick={() => void sendViaMailto()}>
                  Open in Mail
                </Button>
              )
            ) : (
              <Button size="lg" className="w-full" disabled={!draftReady} onClick={() => void saveWithoutEmail()}>
                Save without email
              </Button>
            )}
            <div className="flex justify-between">
              <button className="py-2 text-sm text-stone-500" onClick={reset}>
                Discard
              </button>
              <button
                className="py-2 text-sm font-semibold text-coral-700"
                onClick={() => {
                  jobSeq.current++;
                  rerecordRef.current = true;
                  setJob({ status: "idle" });
                  setStep("idle");
                  setMode("together");
                }}
              >
                Re-record
              </button>
            </div>
          </div>
        </div>
      </Shell>
    );
  }

  if (step === "sent" && sentInfo) {
    return (
      <Shell status={status} today={today} eventName={eventName}>
        <div className="flex flex-1 flex-col items-center justify-center gap-5 px-6 pb-8 text-center">
          <div className="pop-in flex size-24 items-center justify-center rounded-full bg-coral-500 text-5xl text-white">✓</div>
          <div>
            <h1 className="text-3xl font-bold tracking-tight">
              {sentInfo.via === "gmail" ? `Sent to ${sentInfo.to}` : sentInfo.via === "mailto" ? "Opened in Mail" : `Saved ${sentInfo.to}`}
            </h1>
            <p className="mt-1 text-stone-500">
              {timeLabel(sentInfo.at)}
              {sentInfo.mock ? " · demo mode, nothing was really sent" : ""}
            </p>
          </div>
          <div className="w-full space-y-3 pt-4">
            <Button size="lg" className="w-full" onClick={startPrivateForLast}>
              Add a note to self
            </Button>
            <Button variant="secondary" size="lg" className="w-full" onClick={reset}>
              Next person
            </Button>
          </div>
          <p className="text-xs text-stone-500">Your private note never reaches their inbox.</p>
        </div>
      </Shell>
    );
  }

  if (step === "private-working" || step === "private-done") {
    return (
      <Shell status={status} today={today} eventName={eventName}>
        <div className="flex flex-1 flex-col gap-4 px-5 pb-6">
          <h1 className="text-2xl font-bold tracking-tight">Note to self</h1>
          {privJob.status === "working" ? (
            <Card className="flex items-center gap-3 text-stone-600">
              <Spinner /> Scoring against your goals…
            </Card>
          ) : null}
          {privJob.status === "error" ? (
            <Card className="space-y-3">
              <p className="font-semibold text-red-700">{privJob.error}</p>
              <Button variant="secondary" onClick={() => setStep("idle")}>
                Back
              </Button>
            </Card>
          ) : null}
          {privJob.status === "ready" && privJob.card ? (
            <Card className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <Chip tone={privJob.card.priority === 1 ? "coral" : privJob.card.priority === 2 ? "amber" : "stone"}>
                  Priority {privJob.card.priority}
                </Chip>
                {owner ? <Chip>{categoryLabel(privJob.card.category)}</Chip> : null}
                {privJob.rough ? <Chip>rough guess</Chip> : null}
              </div>
              {privJob.card.reason ? <p className="font-semibold">{privJob.card.reason}</p> : null}
              {privJob.card.nextAction ? (
                <p className="text-stone-700">
                  Next: {privJob.card.nextAction}
                  {(() => {
                    const due = resolveDueHint(privJob.card.dueHint);
                    return due ? ` · ${formatDue(due)}` : privJob.card.dueHint ? ` · ${privJob.card.dueHint}` : "";
                  })()}
                </p>
              ) : null}
              <p className="text-sm text-stone-500">“{privJob.transcript}”</p>
              {privJob.savedTo ? <p className="text-sm font-semibold text-emerald-700">Saved to {privJob.savedTo}&apos;s card.</p> : null}
            </Card>
          ) : null}
          {privJob.status === "ready" && !privJob.savedTo && pickList ? (
            <Card className="space-y-2">
              <p className="font-semibold">Who is this about?</p>
              {pickList.map((p) => (
                <button
                  key={p.id}
                  className="flex w-full items-center justify-between rounded-2xl border border-stone-200 px-4 py-3 text-left"
                  onClick={() => privJob.card && void savePrivate(p, privJob.transcript || "", privJob.card)}
                >
                  <span className="font-semibold">{p.name || "Unnamed"}</span>
                  <span className="text-xs text-stone-500">{timeLabel(new Date(p.at).toISOString())}</span>
                </button>
              ))}
              <button
                className="w-full rounded-2xl border border-dashed border-stone-300 px-4 py-3 text-left font-semibold text-coral-700"
                onClick={() => privJob.card && void savePrivate(null, privJob.transcript || "", privJob.card)}
              >
                Someone new
              </button>
            </Card>
          ) : null}
          <div className="mt-auto space-y-3">
            <Button size="lg" className="w-full" onClick={() => { setMode("together"); reset(); }}>
              Next person
            </Button>
            {owner ? (
              <Link href="/people" className="block py-2 text-center text-sm font-semibold text-coral-700">
                See everyone
              </Link>
            ) : null}
          </div>
        </div>
      </Shell>
    );
  }

  if (step === "typing") {
    return (
      <Shell status={status} today={today} eventName={eventName}>
        <div className="flex flex-1 flex-col gap-4 px-5 pb-6">
          <h1 className="text-2xl font-bold tracking-tight">{mode === "together" ? "Type the recap" : "Type a note to self"}</h1>
          <textarea
            className={cx(inputClass, "min-h-56")}
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            placeholder={
              mode === "together"
                ? "Priya, building voice agents for clinics. I'll intro her to two hospital buyers by Wednesday; she'll send me the beta link."
                : "Strong fit, top priority. Intro by Wednesday."
            }
            autoFocus
          />
          <div className="mt-auto space-y-3">
            <Button
              size="lg"
              className="w-full"
              disabled={typed.trim().length < 8}
              onClick={() => {
                if (mode === "together") {
                  // Already handed over (typing after a failed draft or a re-record)? Go straight to review.
                  const handedOver = !!(cap.startedAt && (cap.theirEmail || cap.theirName));
                  if (!handedOver) setCap(emptyCapture(eventName));
                  rerecordRef.current = false;
                  setStep(handedOver ? "review" : "next");
                  void runTogether({ text: typed });
                } else {
                  setStep("private-working");
                  void runPrivate({ text: typed });
                }
              }}
            >
              Use this
            </Button>
            <button className="w-full py-2 text-sm text-stone-500" onClick={() => setStep("idle")}>
              Back
            </button>
          </div>
        </div>
      </Shell>
    );
  }

  // idle and recording
  const recording = step === "recording";
  const needsVisitorName = !owner && !settings.visitor.name;
  return (
    <Shell status={status} today={today} eventName={eventName}>
      <div className="flex flex-1 flex-col items-center gap-6 px-5 pb-6">
        <ModeSwitch mode={mode} onChange={(m) => !recording && setMode(m)} disabled={recording} />
        <p className="min-h-12 max-w-xs text-center text-stone-600">
          {mode === "together"
            ? "Say the recap with them: who they are, what you'll do, what they'll do."
            : last && Date.now() - last.at < 45 * 60 * 1000
              ? `After ${last.name || "they"} leaves: your honest read and what you want from them.`
              : "Your honest read and what you want from them. Private, never emailed."}
        </p>

        {needsVisitorName && mode === "together" ? (
          <Card className="w-full space-y-3">
            <p className="font-semibold">First, your name. It signs your emails.</p>
            <input
              className={inputClass}
              value={visitorName}
              onChange={(e) => setVisitorName(e.target.value)}
              placeholder="Your name"
              autoComplete="name"
            />
            <Button
              className="w-full"
              disabled={visitorName.trim().length < 2}
              onClick={() => saveSettings({ visitor: { ...settings.visitor, name: visitorName.trim() } })}
            >
              Save
            </Button>
          </Card>
        ) : null}

        <div className="flex flex-1 flex-col items-center justify-center gap-5">
          <RecordButton
            recording={recording}
            level={level}
            disabled={needsVisitorName && mode === "together"}
            onStart={() => void startRecording()}
            onStop={() => void stopRecording()}
            label={recording ? "Stop recording" : "Start recording"}
          />
          <LevelBars levels={levels} active={recording} />
          <p className="h-6 text-sm font-semibold text-stone-600" aria-live="polite">
            {recording ? `${Math.floor(elapsed / 1000)}s / 20s · tap to stop` : "Hold to talk, or tap to start"}
          </p>
        </div>

        {error ? <Banner tone="red">{error}</Banner> : null}

        {!recording ? (
          <button className="text-sm font-semibold text-coral-700" onClick={() => setStep("typing")}>
            Type instead
          </button>
        ) : null}
      </div>
    </Shell>
  );
}

function ModeSwitch({ mode, onChange, disabled }: { mode: Mode; onChange: (m: Mode) => void; disabled?: boolean }) {
  return (
    <div className="grid w-full max-w-sm grid-cols-2 rounded-2xl bg-stone-200/70 p-1" role="tablist">
      {(["together", "private"] as const).map((m) => (
        <button
          key={m}
          role="tab"
          aria-selected={mode === m}
          disabled={disabled}
          onClick={() => onChange(m)}
          className={cx(
            "rounded-xl py-2.5 text-sm font-semibold transition",
            mode === m ? "bg-white text-stone-900 shadow-sm" : "text-stone-600",
          )}
        >
          {m === "together" ? "Together" : "Note to self"}
        </button>
      ))}
    </div>
  );
}

function JobLine({ job }: { job: Job }) {
  const text =
    job.status === "transcribing"
      ? "Transcribing…"
      : job.status === "drafting"
        ? "Drafting the follow-up…"
        : job.status === "ready"
          ? job.draft?.mock
            ? "Draft ready (demo mode)"
            : "Draft ready"
          : job.status === "error"
            ? "Draft failed"
            : "";
  if (!text) return null;
  return (
    <div className="flex items-center gap-2 text-sm font-semibold text-stone-600">
      {job.status === "transcribing" || job.status === "drafting" ? <Spinner className="text-coral-500" /> : null}
      {job.status === "ready" ? <span className="text-emerald-600">●</span> : null}
      {text}
      {job.status === "ready" && job.draft && job.draft.tier ? (
        <Chip tone="coral">
          {tierLabel(job.draft.tier)} · {categoryLabel(job.draft.extraction.category)}
        </Chip>
      ) : null}
    </div>
  );
}

function CameraIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M4 8.5A2.5 2.5 0 0 1 6.5 6h1.6l1.2-1.8A1.5 1.5 0 0 1 10.5 3.5h3a1.5 1.5 0 0 1 1.2.7L15.9 6h1.6A2.5 2.5 0 0 1 20 8.5v8a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 16.5v-8Z"
        stroke="currentColor"
        strokeWidth="2"
      />
      <circle cx="12" cy="12.5" r="3.2" stroke="currentColor" strokeWidth="2" />
    </svg>
  );
}

function SelfieInput({
  inputRef,
  onFile,
}: {
  inputRef: React.RefObject<HTMLInputElement | null>;
  onFile: (f: File | undefined) => void;
}) {
  return (
    <input
      ref={inputRef}
      type="file"
      accept="image/*"
      capture="user"
      className="hidden"
      onChange={(e) => {
        onFile(e.target.files?.[0]);
        e.target.value = "";
      }}
    />
  );
}

function Shell({
  status,
  today,
  eventName,
  children,
}: {
  status: StatusResponse | null;
  today: { people: number; sent: number };
  eventName: string;
  children: React.ReactNode;
}) {
  const anyMock =
    !!status &&
    (status.mockForced ||
      status.services.stt === "mock" ||
      status.services.claude === "mock" ||
      (status.owner && status.services.gmail === "mock"));
  return (
    <div className="safe-bottom flex min-h-dvh flex-col">
      <header className="safe-top flex items-center justify-between gap-2 px-5 pb-2">
        <div className="min-w-0">
          <div className="text-lg font-extrabold tracking-tight">
            Who Was That<span className="text-coral-500">?</span>
          </div>
          <Link href="/settings" className="truncate text-xs font-semibold text-stone-500">
            {eventName}
            {anyMock ? " · demo mode" : ""}
          </Link>
        </div>
        <div className="flex items-center gap-2">
          <IconLink href="/people" label="People">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden>
              <circle cx="9" cy="8" r="3.5" stroke="currentColor" strokeWidth="2" />
              <path d="M2.5 20c.8-3.5 3.4-5.5 6.5-5.5s5.7 2 6.5 5.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
              <path d="M16 4.8a3.5 3.5 0 0 1 0 6.4M18.5 14.8c1.6.8 2.7 2.6 3 5.2" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
            </svg>
            {today.people}
          </IconLink>
          <IconLink href="/settings" label="Settings">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden>
              <circle cx="12" cy="12" r="3" stroke="currentColor" strokeWidth="2" />
              <path
                d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3h0a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8v0a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z"
                stroke="currentColor"
                strokeWidth="1.6"
              />
            </svg>
          </IconLink>
        </div>
      </header>
      {status && today.people + today.sent > 0 ? (
        <p className="px-5 pb-2 text-xs font-semibold text-stone-500">
          Today: {today.people} {today.people === 1 ? "person" : "people"} · {today.sent} {today.sent === 1 ? "email" : "emails"} sent
        </p>
      ) : null}
      {children}
    </div>
  );
}
