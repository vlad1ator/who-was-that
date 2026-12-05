"use client";

import { useRef } from "react";
import { cx } from "@/components/ui";

/**
 * Big round button. Works both ways:
 * - press and hold, release to stop
 * - tap to start, tap again to stop
 */
export function RecordButton({
  recording,
  onStart,
  onStop,
  level,
  disabled,
  label,
}: {
  recording: boolean;
  onStart: () => void;
  onStop: () => void;
  level: number;
  disabled?: boolean;
  label: string;
}) {
  const downAt = useRef<number>(0);
  const startedByThisPress = useRef(false);

  const onPointerDown = (e: React.PointerEvent) => {
    if (disabled) return;
    e.preventDefault();
    (e.target as Element).setPointerCapture?.(e.pointerId);
    downAt.current = performance.now();
    if (!recording) {
      startedByThisPress.current = true;
      onStart();
    } else {
      startedByThisPress.current = false;
    }
  };

  const onPointerUp = (e: React.PointerEvent) => {
    if (disabled) return;
    e.preventDefault();
    const held = performance.now() - downAt.current;
    if (startedByThisPress.current) {
      // A long press means "hold to talk": stop on release. A short tap keeps recording.
      if (held > 600) onStop();
    } else if (recording) {
      onStop();
    }
    startedByThisPress.current = false;
  };

  const scale = recording ? 1 + Math.min(level, 1) * 0.12 : 1;

  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={recording}
      disabled={disabled}
      onPointerDown={onPointerDown}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onContextMenu={(e) => e.preventDefault()}
      style={{ transform: `scale(${scale})` }}
      className={cx(
        "no-callout relative flex size-44 items-center justify-center rounded-full text-white transition-[transform,background-color] duration-100",
        recording ? "recording-pulse bg-coral-600" : "bg-coral-500 shadow-xl shadow-coral-500/30",
        disabled && "opacity-50",
      )}
    >
      {recording ? (
        <span className="size-12 rounded-xl bg-white" aria-hidden />
      ) : (
        <svg width="56" height="56" viewBox="0 0 24 24" fill="none" aria-hidden>
          <rect x="9" y="3" width="6" height="12" rx="3" fill="white" />
          <path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21" stroke="white" strokeWidth="2" strokeLinecap="round" />
        </svg>
      )}
    </button>
  );
}

export function LevelBars({ levels, active }: { levels: number[]; active: boolean }) {
  const bars = Array.from({ length: 24 }, (_, i) => {
    const v = levels[levels.length - 24 + i];
    return active && v !== undefined ? Math.max(0.08, v) : 0.08;
  });
  return (
    <div className="flex h-12 items-center justify-center gap-1" aria-hidden>
      {bars.map((v, i) => (
        <span
          key={i}
          className={cx("w-1.5 rounded-full", active ? "bg-coral-500" : "bg-stone-300")}
          style={{ height: `${Math.round(8 + v * 40)}px` }}
        />
      ))}
    </div>
  );
}
