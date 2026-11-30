import type { ComponentProps } from "react";

export function Skeleton({ className = "", ...props }: ComponentProps<"div">) {
  return <div {...props} aria-hidden="true" className={`animate-pulse rounded-md bg-border/70 ${className}`} />;
}
