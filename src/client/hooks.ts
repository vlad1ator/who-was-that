"use client";

import { useCallback, useEffect, useState } from "react";
import { api, type StatusResponse } from "@/client/api";
import { getSettings, type LocalSettings } from "@/client/local";

export function useStatus(): { status: StatusResponse | null; error: string | null; refresh: () => void } {
  const [status, setStatus] = useState<StatusResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let alive = true;
    api
      .status()
      .then((s) => {
        if (!alive) return;
        setStatus(s);
        setError(null);
      })
      .catch((e: Error) => alive && setError(e.message));
    return () => {
      alive = false;
    };
  }, [tick]);

  useEffect(() => {
    const onChange = () => setTick((t) => t + 1);
    window.addEventListener("wwt:status", onChange);
    window.addEventListener("wwt:settings", onChange);
    return () => {
      window.removeEventListener("wwt:status", onChange);
      window.removeEventListener("wwt:settings", onChange);
    };
  }, []);

  const refresh = useCallback(() => window.dispatchEvent(new Event("wwt:status")), []);
  return { status, error, refresh };
}

/** The event new contacts are saved under: Settings first, then the server default. */
export function eventNameFrom(settings: LocalSettings | null, status: StatusResponse | null): string {
  return settings?.eventName?.trim() || status?.defaultEventName || "today's event";
}

export function useSettings(): LocalSettings | null {
  const [settings, setSettings] = useState<LocalSettings | null>(null);
  useEffect(() => {
    const load = () => setSettings(getSettings());
    load();
    window.addEventListener("wwt:settings", load);
    return () => window.removeEventListener("wwt:settings", load);
  }, []);
  return settings;
}

/** Keeps the screen awake while the app is open, where the browser allows it. */
export function useWakeLock(active: boolean) {
  useEffect(() => {
    if (!active) return;
    type WakeLockLike = { release: () => Promise<void> };
    let lock: WakeLockLike | null = null;
    const nav = navigator as Navigator & { wakeLock?: { request: (t: "screen") => Promise<WakeLockLike> } };
    const request = async () => {
      try {
        if (nav.wakeLock && document.visibilityState === "visible") lock = await nav.wakeLock.request("screen");
      } catch {
        /* not supported or not allowed */
      }
    };
    void request();
    const onVis = () => {
      if (document.visibilityState === "visible") void request();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      void lock?.release().catch(() => {});
    };
  }, [active]);
}
