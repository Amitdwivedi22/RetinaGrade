import type { ComponentProps } from "react";

const tones = {
  neutral: "border-border bg-background text-muted",
  teal: "border-accent/15 bg-accent-soft text-accent",
  danger: "border-danger/25 bg-surface text-danger",
};

export function Badge({
  tone = "neutral", className = "", ...props
}: ComponentProps<"span"> & { tone?: keyof typeof tones }) {
  return <span className={`inline-flex min-w-0 max-w-full items-center gap-1.5 wrap-anywhere rounded-md border px-2 py-1 text-xs font-medium leading-4 ${tones[tone]} ${className}`} {...props} />;
}
