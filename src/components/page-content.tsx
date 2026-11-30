import type { ReactNode } from "react";
import { Icon, type IconName } from "@/components/ui/icon";

export function PageHeader({
  eyebrow = "WORKSPACE", title, description, children,
}: { eyebrow?: string; title: string; description: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col justify-between gap-5 sm:flex-row sm:items-center">
      <div className="min-w-0">
        <p className="mb-3 text-[10px] font-semibold tracking-[0.18em] text-accent">{eyebrow}</p>
        <h1 className="break-words text-3xl font-semibold tracking-tight sm:text-[34px]">{title}</h1>
        <p className="mt-2 break-words text-sm leading-6 text-muted">{description}</p>
      </div>
      {children && <div className="flex min-w-0 max-w-full flex-wrap gap-3">{children}</div>}
    </div>
  );
}

export function EmptyState({
  icon, title, description, children,
}: { icon: IconName; title: string; description: string; children?: ReactNode }) {
  return (
    <div className="flex min-h-80 flex-col items-center justify-center px-6 py-12 text-center">
      <div className="mb-5 flex size-14 items-center justify-center rounded-2xl border border-border bg-background text-accent">
        <Icon name={icon} className="size-6" />
      </div>
      <h3 className="text-base font-semibold tracking-tight">{title}</h3>
      <p className="mt-2 max-w-sm text-sm leading-6 text-muted">{description}</p>
      {children && <div className="mt-6">{children}</div>}
    </div>
  );
}
