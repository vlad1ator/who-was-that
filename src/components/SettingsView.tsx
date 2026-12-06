"use client";

import { useState } from "react";
import { api, ApiError } from "@/client/api";
import { useSettings, useStatus } from "@/client/hooks";
import { clearAllLocal, saveSettings } from "@/client/local";
import ShareQr from "@/components/ShareQr";
import { Banner, Button, Card, Chip, cx, Field, inputClass, Spinner, TopBar } from "@/components/ui";

export default function SettingsView() {
  const { status, error: statusError, refresh } = useStatus();
  const settings = useSettings();
  const [passcode, setPasscode] = useState("");
  const [unlockError, setUnlockError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  const [armClear, setArmClear] = useState(false);

  const flash = (msg: string) => {
    setSaved(msg);
    setTimeout(() => setSaved(null), 1800);
  };

  const unlock = async () => {
    setBusy(true);
    setUnlockError(null);
    try {
      await api.unlock(passcode.trim());
      setPasscode("");
      refresh();
    } catch (e) {
      setUnlockError(e instanceof Error ? e.message : "Wrong passcode.");
    } finally {
      setBusy(false);
    }
  };

  const lock = async () => {
    await api.lock().catch(() => {});
    refresh();
  };

  if (!status || !settings) {
    return (
      <div className="flex min-h-dvh flex-col">
        <TopBar title="Settings" back="/" />
        <div className="flex flex-1 items-center justify-center text-stone-400">
          {statusError ? <Banner tone="red">{statusError}</Banner> : <Spinner />}
        </div>
      </div>
    );
  }

  return (
    <SettingsBody
      key={settings.eventName + "|" + settings.visitor.name}
      status={status}
      settings={settings}
      saved={saved}
      flash={flash}
      armClear={armClear}
      setArmClear={setArmClear}
      passcode={passcode}
      setPasscode={setPasscode}
      unlockError={unlockError}
      busy={busy}
      unlock={unlock}
      lock={lock}
    />
  );
}

function SettingsBody({
  status,
  settings,
  saved,
  flash,
  armClear,
  setArmClear,
  passcode,
  setPasscode,
  unlockError,
  busy,
  unlock,
  lock,
}: {
  status: NonNullable<ReturnType<typeof useStatus>["status"]>;
  settings: NonNullable<ReturnType<typeof useSettings>>;
  saved: string | null;
  flash: (m: string) => void;
  armClear: boolean;
  setArmClear: (v: boolean) => void;
  passcode: string;
  setPasscode: (v: string) => void;
  unlockError: string | null;
  busy: boolean;
  unlock: () => Promise<void>;
  lock: () => Promise<void>;
}) {
  const [eventName, setEventName] = useState(settings.eventName);
  const [visitor, setVisitor] = useState(settings.visitor);
  const [checks, setChecks] = useState<Awaited<ReturnType<typeof api.selftest>> | null>(null);
  const [checking, setChecking] = useState(false);
  const [testMail, setTestMail] = useState<string | null>(null);

  const runChecks = async () => {
    setChecking(true);
    try {
      setChecks(await api.selftest());
    } catch (e) {
      setChecks({ mockForced: false, results: [{ service: "Check", ok: false, detail: e instanceof Error ? e.message : "Failed" }] });
    } finally {
      setChecking(false);
    }
  };

  const sendTestMail = async () => {
    if (!status.fromEmail) return;
    setTestMail("Sending…");
    try {
      const res = await api.send({
        to: status.fromEmail,
        toName: status.ownerName,
        subject: "Who Was That? test email",
        body: `Hi ${status.ownerFirstName},\n\nIf you can read this, Gmail sending works.\n\n${status.ownerName}`,
      });
      setTestMail(res.mock ? "Demo mode: nothing was sent. Add the Gmail keys." : `Sent. Check ${status.fromEmail}.`);
    } catch (e) {
      const hint = e instanceof ApiError && typeof e.body.hint === "string" ? ` ${e.body.hint}` : "";
      setTestMail((e instanceof Error ? e.message : "Failed.") + hint);
    }
  };
  const origin = typeof window === "undefined" ? "" : window.location.origin;
  const owner = status.owner;
  const s = status.services;

  return (
    <div className="safe-bottom flex min-h-dvh flex-col">
      <TopBar title="Settings" back="/" right={saved ? <Chip tone="green">{saved}</Chip> : null} />
      <div className="flex-1 space-y-4 px-5 pb-10">
        {/* Owner */}
        <Card className="space-y-3">
          <p className="text-xs font-bold uppercase tracking-wide text-stone-500">Owner</p>
          {owner ? (
            <>
              <p>
                Unlocked as <span className="font-semibold">{status.ownerName}</span>. Emails send from{" "}
                <span className="font-semibold">{status.fromEmail || "your Gmail (set OWNER_FROM_EMAIL)"}</span>.
              </p>
              <Button variant="secondary" className="w-full" onClick={() => void lock()}>
                Lock this phone
              </Button>
            </>
          ) : status.ownerConfigured ? (
            <>
              <p className="text-sm text-stone-600">Owner passcode unlocks Gmail sending and your contact list.</p>
              <input
                className={inputClass}
                type="password"
                autoComplete="current-password"
                placeholder="Passcode"
                value={passcode}
                onChange={(e) => setPasscode(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && passcode && void unlock()}
              />
              {unlockError ? <p className="text-sm text-red-700">{unlockError}</p> : null}
              <Button className="w-full" disabled={!passcode || busy} onClick={() => void unlock()}>
                {busy ? <Spinner /> : null} Unlock
              </Button>
            </>
          ) : (
            <p className="text-sm text-stone-600">No owner passcode is set on the server (OWNER_PASSCODE), so this runs as a visitor.</p>
          )}
        </Card>

        {/* Event */}
        <Card className="space-y-3">
          <Field label="Event name" hint={`Used in the subject line. Default: ${status.defaultEventName}`}>
            <input className={inputClass} value={eventName} placeholder={status.defaultEventName} onChange={(e) => setEventName(e.target.value)} />
          </Field>
          <Button
            variant="secondary"
            className="w-full"
            onClick={() => {
              saveSettings({ eventName: eventName.trim() });
              flash("Saved");
            }}
          >
            Save event
          </Button>
        </Card>

        {/* Visitor profile */}
        {!owner ? (
          <Card className="space-y-3">
            <p className="text-xs font-bold uppercase tracking-wide text-stone-500">You (for your emails)</p>
            <Field label="Your name">
              <input className={inputClass} value={visitor.name} autoComplete="name" onChange={(e) => setVisitor({ ...visitor, name: e.target.value })} />
            </Field>
            <Field label="One line about you" hint="Goes in your emails as its own short line, before your ask.">
              <input
                className={inputClass}
                value={visitor.about}
                placeholder="I build voice tools for clinics."
                onChange={(e) => setVisitor({ ...visitor, about: e.target.value })}
              />
            </Field>
            <Field label="Link" hint="LinkedIn, site or Calendly. Goes in your signature.">
              <input
                className={inputClass}
                value={visitor.link}
                inputMode="url"
                autoCapitalize="none"
                placeholder="linkedin.com/in/you"
                onChange={(e) => setVisitor({ ...visitor, link: e.target.value })}
              />
            </Field>
            <Button
              variant="secondary"
              className="w-full"
              onClick={() => {
                saveSettings({ visitor: { name: visitor.name.trim(), about: visitor.about.trim(), link: visitor.link.trim() } });
                flash("Saved");
              }}
            >
              Save profile
            </Button>
            <p className="text-xs text-stone-500">Your contacts stay on this phone. Emails open in your own Mail app.</p>
          </Card>
        ) : null}

        {/* Demo and capture */}
        <Card className="space-y-4">
          <Toggle
            label="Demo mode"
            hint="Fake transcripts and drafts, nothing really sent. For rehearsal."
            checked={settings.forceMock}
            onChange={(v) => saveSettings({ forceMock: v })}
          />
          <Toggle
            label="Stamp location"
            hint="Saves roughly where you met (about 10 m), only with the contact."
            checked={settings.stampLocation}
            onChange={(v) => saveSettings({ stampLocation: v })}
          />
        </Card>

        {/* Services */}
        <Card className="space-y-2">
          <p className="text-xs font-bold uppercase tracking-wide text-stone-500">Services</p>
          <ServiceRow name="Speech to text (Deepgram)" state={s.stt} />
          <ServiceRow name="Drafts (Claude)" state={s.claude} />
          {owner ? <ServiceRow name="Sending (Gmail)" state={s.gmail} /> : null}
          {owner ? <ServiceRow name="Contacts (Supabase)" state={s.store} /> : null}
          {owner ? <ServiceRow name="MCP for Claude" state={s.mcp} /> : null}
          {status.mockForced ? <p className="text-xs text-amber-800">MOCK_MODE is on for the whole server.</p> : null}
        </Card>

        {owner ? (
          <Card className="space-y-3">
            <p className="text-xs font-bold uppercase tracking-wide text-stone-500">Live check</p>
            <p className="text-sm text-stone-600">Tests each key on the server: one second of silence on Deepgram, two tiny Claude calls, a Gmail token refresh, the Supabase tables.</p>
            <Button variant="secondary" className="w-full" disabled={checking} onClick={() => void runChecks()}>
              {checking ? <Spinner /> : null} Check my setup
            </Button>
            {checks ? (
              <ul className="space-y-2">
                {checks.results.map((r) => (
                  <li key={r.service} className="text-sm">
                    <span className={cx("font-semibold", r.ok ? "text-emerald-700" : r.skipped ? "text-stone-500" : "text-red-700")}>
                      {r.ok ? "✓" : r.skipped ? "·" : "✗"} {r.service}
                    </span>
                    <span className="text-stone-600">: {r.detail}</span>
                    {!r.ok && r.hint ? <span className="block text-xs text-stone-500">{r.hint}</span> : null}
                  </li>
                ))}
              </ul>
            ) : null}
            <Button variant="secondary" className="w-full" disabled={!status.fromEmail} onClick={() => void sendTestMail()}>
              Send a test email to myself
            </Button>
            {testMail ? <p className="text-sm text-stone-700">{testMail}</p> : null}
          </Card>
        ) : null}

        {/* MCP */}
        {owner && s.mcp === "live" ? (
          <Card className="space-y-2">
            <p className="text-xs font-bold uppercase tracking-wide text-stone-500">Ask Claude about today</p>
            <p className="text-sm text-stone-700">
              In Claude, add a custom connector with this URL, and your MCP_API_KEY as an <code>Authorization: Bearer</code> header:
            </p>
            <code className="block break-all rounded-xl bg-stone-100 px-3 py-2 text-sm">{origin}{status.mcpPath}</code>
            <p className="text-sm text-stone-600">Then ask: “Who did I meet today, and what do I owe them?”</p>
          </Card>
        ) : null}

        <ShareQr />

        {/* Data */}
        <Card className="space-y-3">
          <p className="text-xs font-bold uppercase tracking-wide text-stone-500">This phone</p>
          <Button
            variant="danger"
            className="w-full"
            onClick={() => {
              if (!armClear) {
                setArmClear(true);
                setTimeout(() => setArmClear(false), 4000);
                return;
              }
              clearAllLocal();
              saveSettings({});
              setArmClear(false);
              flash("Cleared");
            }}
          >
            {armClear ? "Tap again to clear everything" : "Clear data on this phone"}
          </Button>
        </Card>
      </div>
    </div>
  );
}

function ServiceRow({ name, state }: { name: string; state: "live" | "mock" | "off" }) {
  return (
    <div className="flex items-center justify-between text-sm">
      <span>{name}</span>
      <Chip tone={state === "live" ? "green" : state === "mock" ? "amber" : "stone"}>{state === "live" ? "Live" : state === "mock" ? "Demo" : "Off"}</Chip>
    </div>
  );
}

function Toggle({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <button type="button" role="switch" aria-checked={checked} onClick={() => onChange(!checked)} className="flex w-full items-center justify-between gap-4 text-left">
      <span>
        <span className="block font-semibold">{label}</span>
        {hint ? <span className="block text-xs text-stone-500">{hint}</span> : null}
      </span>
      <span className={cx("relative h-7 w-12 shrink-0 rounded-full transition", checked ? "bg-coral-500" : "bg-stone-300")}>
        <span className={cx("absolute top-0.5 size-6 rounded-full bg-white shadow transition-all", checked ? "left-[22px]" : "left-0.5")} />
      </span>
    </button>
  );
}
