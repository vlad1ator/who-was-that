"use client";

// Full-screen photo viewer, built to feel like Photos on iPhone:
//   pinch to zoom around your fingers, double-tap to zoom in or back out, drag to pan when zoomed
//   (with a little give at the edges and a flick), swipe down to close, or tap the X.
// No library: Pointer Events plus one CSS transform, written straight to the element so a gesture
// never waits on a React render. The page underneath can't zoom or scroll while it's open.
// Shows the thumbnail at once and swaps in the full-size photo when it arrives.

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

interface Props {
  /** Shown immediately (the 320 px card thumbnail). */
  thumb: string;
  /** Resolves to the full-size photo URL, or null if there is none. */
  loadFull?: () => Promise<string | null>;
  alt?: string;
  onClose: () => void;
}

type Pt = { x: number; y: number };
type View = { s: number; x: number; y: number };
type Gesture =
  | { kind: "none" }
  | { kind: "pan"; start: Pt; view: View; moved: boolean; vx: number; vy: number; lastT: number; last: Pt }
  | { kind: "pinch"; d0: number; view: View; q: Pt }
  | { kind: "dismiss"; start: Pt; dy: number; dx: number; lastT: number; lastY: number; vy: number }
  | { kind: "pending"; start: Pt; t: number };

const DOUBLE_TAP_MS = 300;
const TAP_SLOP = 10;
const ZOOM_IN = 2.5;
const EASE = "cubic-bezier(0.2, 0.8, 0.2, 1)";

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);
const mid = (a: Pt, b: Pt): Pt => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

/** Fits a w x h picture inside the stage (object-fit: contain). */
export function fitSize(nat: { w: number; h: number }, stage: { W: number; H: number }) {
  if (!nat.w || !nat.h || !stage.W || !stage.H) return { w: 0, h: 0 };
  const k = Math.min(stage.W / nat.w, stage.H / nat.h);
  return { w: nat.w * k, h: nat.h * k };
}

/** How far the image center may move from the stage center at scale s (0 when it fits). */
export function panLimits(size: { w: number; h: number }, stage: { W: number; H: number }, s: number) {
  return { x: Math.max(0, (size.w * s - stage.W) / 2), y: Math.max(0, (size.h * s - stage.H) / 2) };
}

/** Rubber band past the edge, like a scroll view: the further out, the less it follows. */
function rubber(v: number, limit: number): number {
  if (Math.abs(v) <= limit) return v;
  const over = Math.abs(v) - limit;
  return Math.sign(v) * (limit + over * 0.35);
}

export default function PhotoViewer({ thumb, loadFull, alt = "Photo", onClose }: Props) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const closeRef = useRef<HTMLButtonElement | null>(null);

  const [src, setSrc] = useState(thumb);
  const [isFull, setIsFull] = useState(false);
  const [loading, setLoading] = useState(!!loadFull);
  const [nat, setNat] = useState({ w: 0, h: 0 });
  const [stage, setStage] = useState({ W: 0, H: 0 });
  const [closing, setClosing] = useState(false);

  const view = useRef<View>({ s: 1, x: 0, y: 0 });
  const dismiss = useRef({ dx: 0, dy: 0 });
  const pointers = useRef(new Map<number, Pt>());
  const gesture = useRef<Gesture>({ kind: "none" });
  const lastTap = useRef<{ t: number; p: Pt } | null>(null);
  const raf = useRef<number | null>(null);

  const size = fitSize(nat, stage);
  // Never zoom past twice the photo's real pixels (a thumbnail-only photo still gets 2.5x).
  const maxS = size.w ? clamp((nat.w / size.w) * 2, ZOOM_IN, 5) : 4;
  const sizeRef = useRef(size);
  const stageSize = useRef(stage);
  const maxScale = useRef(maxS);
  useLayoutEffect(() => {
    sizeRef.current = size;
    stageSize.current = stage;
    maxScale.current = maxS;
  });

  // ---------- painting ----------
  const paint = useCallback((animate = false) => {
    const img = imgRef.current;
    const root = rootRef.current;
    if (!img || !root) return;
    const { s, x, y } = view.current;
    const { dx, dy } = dismiss.current;
    const H = stageSize.current.H || 1;
    const shrink = 1 - Math.min(0.25, (Math.abs(dy) / H) * 0.5);
    const t = animate ? `transform 260ms ${EASE}` : "none";
    img.style.transition = t;
    img.style.transform = `translate3d(${x + dx}px, ${y + dy}px, 0) scale(${s * shrink})`;
    img.dataset.scale = s.toFixed(3);
    root.style.transition = animate ? `background-color 260ms ${EASE}` : "none";
    root.style.backgroundColor = `rgba(0, 0, 0, ${1 - Math.min(0.85, Math.abs(dy) / (H * 0.6))})`;
  }, []);

  const schedule = useCallback(() => {
    if (raf.current != null) return;
    raf.current = requestAnimationFrame(() => {
      raf.current = null;
      paint(false);
    });
  }, [paint]);

  /** Snaps scale into [1, max] and the position inside the edges. */
  const settle = useCallback(
    (target?: View) => {
      const v = target ?? view.current;
      const s = clamp(v.s, 1, maxScale.current);
      const lim = panLimits(sizeRef.current, stageSize.current, s);
      view.current = { s, x: clamp(v.x, -lim.x, lim.x), y: clamp(v.y, -lim.y, lim.y) };
      dismiss.current = { dx: 0, dy: 0 };
      paint(true);
    },
    [paint],
  );

  /** Zooms to scale s keeping the stage point p (center-relative) under the finger. */
  const zoomAt = useCallback((p: Pt, s: number, from: View = view.current): View => {
    const k = s / from.s;
    return { s, x: p.x - (p.x - from.x) * k, y: p.y - (p.y - from.y) * k };
  }, []);

  const close = useCallback(() => {
    if (closing) return;
    setClosing(true);
    const H = stageSize.current.H || 800;
    dismiss.current = { dx: dismiss.current.dx, dy: dismiss.current.dy >= 0 ? H : -H };
    paint(true);
    window.setTimeout(onClose, 220);
  }, [closing, onClose, paint]);
  const onCloseRef = useRef(close);
  useLayoutEffect(() => {
    onCloseRef.current = close;
  });

  // ---------- load the full-size photo ----------
  useEffect(() => {
    if (!loadFull) return;
    let alive = true;
    loadFull()
      .then((url) => {
        if (!alive) return;
        // No full photo is normal for older contacts: keep the thumbnail.
        if (!url) return setLoading(false);
        const pre = new Image();
        pre.decoding = "async";
        pre.onload = () => {
          if (!alive) return;
          setNat({ w: pre.naturalWidth, h: pre.naturalHeight });
          setSrc(url);
          setIsFull(true);
          setLoading(false);
        };
        pre.onerror = () => alive && setLoading(false);
        pre.src = url;
      })
      .catch(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [loadFull]);

  // ---------- stage size, orientation changes ----------
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const measure = () => {
      const r = el.getBoundingClientRect();
      setStage((prev) => (prev.W === r.width && prev.H === r.height ? prev : { W: r.width, H: r.height }));
      view.current = { s: 1, x: 0, y: 0 };
      dismiss.current = { dx: 0, dy: 0 };
      paint(false);
    };
    measure();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    ro?.observe(el);
    window.addEventListener("orientationchange", measure);
    return () => {
      ro?.disconnect();
      window.removeEventListener("orientationchange", measure);
    };
  }, [paint]);

  useEffect(() => {
    paint(false);
  }, [size.w, size.h, paint]);

  // ---------- lock the page: no scroll, no page zoom, keyboard ----------
  useEffect(() => {
    const root = rootRef.current;
    const body = document.body;
    const html = document.documentElement;
    const scrollY = window.scrollY;
    const prev = {
      position: body.style.position,
      top: body.style.top,
      width: body.style.width,
      overflow: body.style.overflow,
      overscroll: html.style.overscrollBehavior,
    };
    // position: fixed is what actually stops iOS Safari from scrolling the page behind an overlay.
    body.style.position = "fixed";
    body.style.top = `-${scrollY}px`;
    body.style.width = "100%";
    body.style.overflow = "hidden";
    html.style.overscrollBehavior = "none";

    const stop = (e: Event) => e.preventDefault();
    // Safari's own pinch events: cancelling them keeps the page at 1x even if touch-action is ignored.
    document.addEventListener("gesturestart", stop, { passive: false } as AddEventListenerOptions);
    document.addEventListener("gesturechange", stop, { passive: false } as AddEventListenerOptions);
    root?.addEventListener("touchmove", stop, { passive: false });
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const el = stageRef.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      const p = { x: e.clientX - r.left - r.width / 2, y: e.clientY - r.top - r.height / 2 };
      const s = clamp(view.current.s * Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.002)), 1, maxScale.current);
      settle(zoomAt(p, s));
    };
    root?.addEventListener("wheel", onWheel, { passive: false });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCloseRef.current();
    };
    window.addEventListener("keydown", onKey);

    const before = document.activeElement as HTMLElement | null;
    closeRef.current?.focus({ preventScroll: true });

    return () => {
      body.style.position = prev.position;
      body.style.top = prev.top;
      body.style.width = prev.width;
      body.style.overflow = prev.overflow;
      html.style.overscrollBehavior = prev.overscroll;
      window.scrollTo(0, scrollY);
      document.removeEventListener("gesturestart", stop);
      document.removeEventListener("gesturechange", stop);
      root?.removeEventListener("touchmove", stop);
      root?.removeEventListener("wheel", onWheel);
      window.removeEventListener("keydown", onKey);
      if (raf.current != null) cancelAnimationFrame(raf.current);
      before?.focus?.({ preventScroll: true });
    };
  }, [settle, zoomAt]);

  // ---------- gestures ----------
  const local = (e: { clientX: number; clientY: number }): Pt => {
    const r = stageRef.current!.getBoundingClientRect();
    return { x: e.clientX - r.left - r.width / 2, y: e.clientY - r.top - r.height / 2 };
  };

  const beginPinch = () => {
    const [a, b] = [...pointers.current.values()];
    const m = mid(a, b);
    const v = { ...view.current };
    gesture.current = { kind: "pinch", d0: Math.max(1, dist(a, b)), view: v, q: { x: (m.x - v.x) / v.s, y: (m.y - v.y) / v.s } };
    dismiss.current = { dx: 0, dy: 0 };
  };

  const beginSingle = (p: Pt, t: number) => {
    gesture.current = { kind: "pending", start: p, t };
  };

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (closing) return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    pointers.current.set(e.pointerId, local(e));
    if (pointers.current.size === 2) beginPinch();
    else if (pointers.current.size === 1) beginSingle(local(e), e.timeStamp);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!pointers.current.has(e.pointerId)) return;
    const p = local(e);
    pointers.current.set(e.pointerId, p);
    const g = gesture.current;

    if (g.kind === "pinch" && pointers.current.size >= 2) {
      const [a, b] = [...pointers.current.values()];
      const m = mid(a, b);
      const s = clamp((g.view.s * dist(a, b)) / g.d0, 0.75, maxScale.current * 1.3);
      view.current = { s, x: m.x - g.q.x * s, y: m.y - g.q.y * s };
      schedule();
      return;
    }

    if (g.kind === "pending") {
      if (dist(p, g.start) < TAP_SLOP) return;
      if (view.current.s > 1.01) {
        gesture.current = { kind: "pan", start: g.start, view: { ...view.current }, moved: true, vx: 0, vy: 0, lastT: e.timeStamp, last: p };
      } else {
        gesture.current = { kind: "dismiss", start: g.start, dx: 0, dy: 0, lastT: e.timeStamp, lastY: p.y, vy: 0 };
      }
    }

    const g2 = gesture.current;
    if (g2.kind === "pan") {
      const lim = panLimits(sizeRef.current, stageSize.current, view.current.s);
      const x = g2.view.x + (p.x - g2.start.x);
      const y = g2.view.y + (p.y - g2.start.y);
      view.current = { s: view.current.s, x: rubber(x, lim.x), y: rubber(y, lim.y) };
      const dt = Math.max(1, e.timeStamp - g2.lastT);
      g2.vx = 0.8 * ((p.x - g2.last.x) / dt) + 0.2 * g2.vx;
      g2.vy = 0.8 * ((p.y - g2.last.y) / dt) + 0.2 * g2.vy;
      g2.last = p;
      g2.lastT = e.timeStamp;
      schedule();
    } else if (g2.kind === "dismiss") {
      const dy = p.y - g2.start.y;
      // Down follows the finger; up gives a little, then resists (only down closes).
      g2.dy = dy > 0 ? dy : dy * 0.35;
      g2.dx = (p.x - g2.start.x) * 0.5;
      const dt = Math.max(1, e.timeStamp - g2.lastT);
      g2.vy = 0.8 * ((p.y - g2.lastY) / dt) + 0.2 * g2.vy;
      g2.lastY = p.y;
      g2.lastT = e.timeStamp;
      dismiss.current = { dx: g2.dx, dy: g2.dy };
      schedule();
    }
  };

  const endPointer = (e: React.PointerEvent<HTMLDivElement>, cancelled: boolean) => {
    if (!pointers.current.has(e.pointerId)) return;
    const p = local(e);
    pointers.current.delete(e.pointerId);
    const g = gesture.current;

    if (g.kind === "pinch") {
      if (pointers.current.size === 1) {
        // One finger stays down: carry on as a pan from where it is, without a jump.
        const [rest] = [...pointers.current.values()];
        settle();
        const v = { ...view.current };
        if (v.s > 1.01) gesture.current = { kind: "pan", start: rest, view: v, moved: true, vx: 0, vy: 0, lastT: e.timeStamp, last: rest };
        else gesture.current = { kind: "none" };
        return;
      }
      gesture.current = { kind: "none" };
      settle();
      return;
    }

    if (pointers.current.size > 0) return;
    gesture.current = { kind: "none" };

    if (g.kind === "pending" && !cancelled) {
      const now = e.timeStamp;
      const prev = lastTap.current;
      if (prev && now - prev.t < DOUBLE_TAP_MS && dist(prev.p, p) < 40) {
        lastTap.current = null;
        if (view.current.s > 1.01) settle({ s: 1, x: 0, y: 0 });
        else settle(zoomAt(p, Math.min(ZOOM_IN, maxScale.current), { s: 1, x: 0, y: 0 }));
      } else {
        lastTap.current = { t: now, p };
      }
      return;
    }

    if (g.kind === "pan") {
      // A flick keeps going a little before it settles.
      const v = view.current;
      settle({ s: v.s, x: v.x + g.vx * 180, y: v.y + g.vy * 180 });
      return;
    }

    if (g.kind === "dismiss") {
      if (!cancelled && (g.dy > 110 || (g.vy > 0.6 && g.dy > 24))) close();
      else settle();
      return;
    }
    settle();
  };

  const content = (
    <div
      ref={rootRef}
      role="dialog"
      aria-modal="true"
      aria-label={alt}
      className="photo-viewer fixed inset-0 z-50 select-none"
      style={{ backgroundColor: "rgba(0,0,0,1)", touchAction: "none", overscrollBehavior: "contain" }}
    >
      <div
        ref={stageRef}
        className="absolute inset-0 overflow-hidden"
        style={{ touchAction: "none" }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={(e) => endPointer(e, false)}
        onPointerCancel={(e) => endPointer(e, true)}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          ref={imgRef}
          src={src}
          alt={alt}
          draggable={false}
          data-full={isFull ? "1" : "0"}
          onLoad={(e) => {
            const im = e.currentTarget;
            if (!nat.w) setNat({ w: im.naturalWidth, h: im.naturalHeight });
          }}
          className="pointer-events-none absolute max-w-none"
          style={{
            left: "50%",
            top: "50%",
            width: size.w || undefined,
            height: size.h || undefined,
            marginLeft: -(size.w / 2),
            marginTop: -(size.h / 2),
            opacity: size.w ? 1 : 0,
            willChange: "transform",
            WebkitTouchCallout: "none",
            transformOrigin: "50% 50%",
          }}
        />
      </div>
      <button
        ref={closeRef}
        type="button"
        aria-label="Close photo"
        onClick={close}
        className="absolute right-3 flex size-11 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur active:scale-95"
        style={{ top: "max(env(safe-area-inset-top), 12px)", touchAction: "manipulation" }}
      >
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden>
          <path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
        </svg>
      </button>
      {loading ? (
        <div
          className="pointer-events-none absolute inset-x-0 flex justify-center"
          style={{ bottom: "max(env(safe-area-inset-bottom), 16px)" }}
        >
          <span className="rounded-full bg-black/55 px-3 py-1.5 text-xs font-semibold text-white/90">Loading full photo…</span>
        </div>
      ) : null}
    </div>
  );

  return typeof document === "undefined" ? null : createPortal(content, document.body);
}
