import type { ComponentProps, ReactNode } from "react";

type InputProps = ComponentProps<"input"> & {
  id: string;
  label: string;
  hint?: string;
  error?: string;
  trailingControl?: ReactNode;
};

export function Input({
  id, label, hint, error, trailingControl, className = "",
  "aria-describedby": describedBy, ...props
}: InputProps) {
  const description = [
    describedBy,
    hint && `${id}-hint`,
    error && `${id}-error`,
  ].filter(Boolean).join(" ") || undefined;

  return (
    <div className="min-w-0 space-y-2">
      <label htmlFor={id} className="block text-sm font-medium">{label}</label>
      <div className="relative">
        <input {...props} id={id} aria-describedby={description}
          aria-invalid={error ? true : props["aria-invalid"]}
          className={`min-h-11 w-full min-w-0 rounded-lg border bg-surface px-3 py-2.5 text-base transition-colors placeholder:text-muted disabled:cursor-not-allowed disabled:border-border disabled:bg-background disabled:text-muted sm:text-sm ${trailingControl ? "pr-20" : ""} ${error ? "border-danger" : "border-input-border hover:enabled:border-accent"} ${className}`} />
        {trailingControl && <div className="absolute inset-y-0 right-1 flex items-center">{trailingControl}</div>}
      </div>
      {hint && <p id={`${id}-hint`} className="text-xs leading-5 text-muted">{hint}</p>}
      {error && <p id={`${id}-error`} className="text-sm text-danger">{error}</p>}
    </div>
  );
}
