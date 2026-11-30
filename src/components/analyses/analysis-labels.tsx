import { Badge } from "@/components/ui/badge";
import type { AnalysisStatus, Grade } from "@/lib/analyses/types";

export const STATUS_LABELS: Record<AnalysisStatus, string> = {
  queued: "Queued", processing: "Processing", completed: "Completed", failed: "Failed",
};

export function AnalysisStatusBadge({ status }: { status: AnalysisStatus }) {
  return <Badge tone={status === "completed" ? "teal" : status === "failed" ? "danger" : "neutral"}>{STATUS_LABELS[status]}</Badge>;
}

export function GradeLabel({ grade }: { grade: Grade | null }) {
  return <span className="text-sm">{grade === null ? <span className="text-muted">Not graded</span> : `Grade ${grade}`}</span>;
}

const dateFormat = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

export function AnalysisDate({ value }: { value: string }) {
  return <time dateTime={value}>{dateFormat.format(new Date(value))}</time>;
}

export function DemoNotice() {
  return <p className="text-xs leading-6 text-muted">All records, subject references, statuses, and grades are fictional demo examples. They do not represent patients, live processing, or AI results.</p>;
}

export function ResearchConfirmationNotice() {
  return <p className="rounded-lg border border-accent/15 bg-accent-soft px-4 py-3 text-sm font-medium leading-6 text-accent">Research prototype. Clinical confirmation required.</p>;
}
