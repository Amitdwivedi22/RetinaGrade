import Link from "next/link";
import { Icon } from "@/components/ui/icon";

export function Brand({ workspace = false, compact = false, nativeNavigation = false, workspaceHref = "/dashboard" }: { workspace?: boolean; compact?: boolean; nativeNavigation?: boolean; workspaceHref?: string }) {
  const BrandLink = nativeNavigation ? "a" : Link;
  return (
    <BrandLink href={workspace ? workspaceHref : "/"}
      aria-label={workspace ? "RetinaGrade dashboard" : "RetinaGrade home"}
      className="inline-flex min-h-11 shrink-0 items-center gap-2.5 rounded-lg">
      <span className={`${compact ? "hidden sm:flex" : "flex"} size-9 items-center justify-center rounded-xl bg-accent text-white`}>
        <Icon name="eye" className="size-6" />
      </span>
      <span className="text-xl font-semibold tracking-[-0.04em]">RetinaGrade<span className="text-accent">.</span></span>
    </BrandLink>
  );
}
