import type { ComponentProps, ReactNode } from "react";

export function Card({ className = "", ...props }: ComponentProps<"div">) {
  return <div className={`min-w-0 rounded-xl border border-border bg-surface shadow-card ${className}`} {...props} />;
}

export function CardHeader({
  title, description, action,
}: { title: string; description?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-4 p-5 sm:p-6">
      <div className="min-w-0">
        <h2 className="break-words font-semibold tracking-tight">{title}</h2>
        {description && <p className="mt-1.5 break-words text-sm leading-6 text-muted">{description}</p>}
      </div>
      {action}
    </div>
  );
}
