"use client";

import Link from "next/link";
import type { ButtonHTMLAttributes, ReactNode } from "react";

export function cx(...xs: (string | false | null | undefined)[]): string {
  return xs.filter(Boolean).join(" ");
}

type Variant = "primary" | "secondary" | "ghost" | "danger";

export function Button({
  variant = "primary",
  size = "md",
  className,
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: "md" | "lg" }) {
  return (
    <button
      {...rest}
      className={cx(
        "inline-flex items-center justify-center gap-2 rounded-2xl font-semibold transition active:scale-[0.98] disabled:opacity-50 disabled:active:scale-100",
        size === "lg" ? "min-h-14 px-6 text-lg" : "min-h-12 px-5 text-base",
        variant === "primary" && "bg-coral-500 text-white shadow-sm shadow-coral-500/30 hover:bg-coral-600",
        variant === "secondary" && "border border-stone-300 bg-white text-stone-900 hover:bg-stone-50",
        variant === "ghost" && "text-coral-700 hover:bg-coral-50",
        variant === "danger" && "border border-red-200 bg-white text-red-700 hover:bg-red-50",
        className,
      )}
    >
      {children}
    </button>
  );
}

export function Chip({ children, tone = "stone" }: { children: ReactNode; tone?: "stone" | "coral" | "green" | "amber" }) {
  return (
    <span
      className={cx(
        "inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold",
        tone === "stone" && "bg-stone-100 text-stone-700",
        tone === "coral" && "bg-coral-100 text-coral-800",
        tone === "green" && "bg-emerald-100 text-emerald-800",
        tone === "amber" && "bg-amber-100 text-amber-900",
      )}
    >
      {children}
    </span>
  );
}

export function Card({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx("rounded-3xl border border-stone-200 bg-white p-5 shadow-sm", className)}>{children}</div>;
}

export function Spinner({ className }: { className?: string }) {
  return (
    <span
      aria-hidden
      className={cx("inline-block size-4 animate-spin rounded-full border-2 border-current border-r-transparent", className)}
    />
  );
}

export function Banner({ children, tone = "amber" }: { children: ReactNode; tone?: "amber" | "red" | "stone" }) {
  return (
    <div
      role="status"
      className={cx(
        "rounded-2xl px-4 py-3 text-sm",
        tone === "amber" && "bg-amber-50 text-amber-900",
        tone === "red" && "bg-red-50 text-red-800",
        tone === "stone" && "bg-stone-100 text-stone-700",
      )}
    >
      {children}
    </div>
  );
}

export function TopBar({
  title,
  back,
  right,
}: {
  title: ReactNode;
  back?: string;
  right?: ReactNode;
}) {
  return (
    <header className="safe-top sticky top-0 z-10 flex items-center justify-between gap-3 bg-stone-50/90 px-5 pb-3 backdrop-blur">
      <div className="flex min-w-0 items-center gap-2">
        {back ? (
          <Link href={back} className="-ml-2 rounded-full px-2 py-1 text-lg text-coral-700" aria-label="Back">
            ‹
          </Link>
        ) : null}
        <div className="truncate text-lg font-bold tracking-tight">{title}</div>
      </div>
      <div className="flex shrink-0 items-center gap-2">{right}</div>
    </header>
  );
}

export function IconLink({ href, label, children }: { href: string; label: string; children: ReactNode }) {
  return (
    <Link
      href={href}
      aria-label={label}
      className="inline-flex min-h-10 min-w-10 items-center justify-center gap-1 rounded-full bg-white px-3 text-sm font-semibold text-stone-700 shadow-sm ring-1 ring-stone-200"
    >
      {children}
    </Link>
  );
}

export function Field({
  label,
  children,
  hint,
}: {
  label: string;
  children: ReactNode;
  hint?: string;
}) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm font-semibold text-stone-700">{label}</span>
      {children}
      {hint ? <span className="mt-1 block text-xs text-stone-500">{hint}</span> : null}
    </label>
  );
}

export const inputClass =
  "w-full rounded-2xl border border-stone-300 bg-white px-4 py-3 text-base text-stone-900 outline-none placeholder:text-stone-400 focus:border-coral-500 focus:ring-4 focus:ring-coral-100";
