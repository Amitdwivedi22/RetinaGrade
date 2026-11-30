import Link from "next/link";
import { EmptyState } from "@/components/page-content";
import { AnalysisDate, AnalysisStatusBadge, GradeLabel } from "@/components/analyses/analysis-labels";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Icon, type IconName } from "@/components/ui/icon";
import type { DashboardSummary } from "@/lib/analyses/types";

export function DashboardContent({ summary }: { summary: DashboardSummary }) {
  const metrics: { label: string; count: number; detail: string; icon: IconName }[] = [
    { label: "Total analyses", count: summary.total, detail: "Across the demo workspace", icon: "scan" },
    { label: "Completed", count: summary.completed, detail: "Fictional graded examples", icon: "layers" },
    { label: "In progress", count: summary.inProgress, detail: "Queued and processing examples", icon: "history" },
    { label: "Failed", count: summary.failed, detail: "Examples of a failed status", icon: "info" },
  ];
  return (
    <div className="space-y-6">
      <section aria-label="Demo analysis summary" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {metrics.map(({ label, count, detail, icon }) => (
          <Card key={label} className="p-5 sm:p-6">
            <div className="flex items-center justify-between gap-3"><h2 className="text-sm font-medium text-muted">{label}</h2><Icon name={icon} className="text-muted" /></div>
            <p className="mt-5 text-3xl font-semibold tracking-tight tabular-nums">{count}</p>
            <p className="mt-2 text-xs leading-5 text-muted">{detail}</p>
          </Card>
        ))}
      </section>
      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_300px]">
        <Card>
          <CardHeader title="Recent analyses" description="The five most recent demo records." action={<Link href="/demo/history" className="inline-flex min-h-11 items-center gap-1 rounded-md text-sm font-medium text-accent underline-offset-4 hover:underline">View history<Icon name="arrow-right" className="size-4" /></Link>} />
          {summary.recent.length ? (
            <ul aria-label="Recent demo analyses" className="divide-y divide-border border-t border-border">
              {summary.recent.map((record) => (
                <li key={record.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 transition-colors hover:bg-background sm:px-6">
                  <div className="min-w-0 max-w-full">
                    <Link href={`/demo/analyses/${record.id}`} aria-label={`View analysis ${record.id}`} className="inline-flex min-h-11 max-w-full items-center gap-1.5 wrap-anywhere rounded-md font-mono text-xs font-medium text-accent underline-offset-4 hover:underline">{record.id}<Icon name="chevron-right" className="size-3" /></Link>
                    <p className="wrap-anywhere text-xs leading-6 text-muted"><span className="font-mono">{record.subjectRef}</span><span aria-hidden="true"> · </span><AnalysisDate value={record.createdAt} /></p>
                  </div>
                  <div className="flex flex-wrap items-center gap-3"><AnalysisStatusBadge status={record.status} /><GradeLabel grade={record.grade} /></div>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState icon="scan" title="No analyses in this workspace" description="This workspace has no records yet. Explore the New Analysis page to see where the planned workflow will begin."><ButtonLink href="/demo/new-analysis" variant="secondary">New analysis<Icon name="plus" /></ButtonLink></EmptyState>
          )}
        </Card>
        <div className="space-y-6">
          <Card>
            <CardHeader title="Grade distribution" description="Completed demo records only." />
            {summary.completed ? (
              <dl className="space-y-5 px-5 pb-5 sm:px-6 sm:pb-6">
                {summary.gradeDistribution.map(({ grade, count }) => (
                  <div key={grade}>
                    <div className="mb-2 flex items-center justify-between text-xs"><dt className="font-medium">Grade {grade}</dt><dd className="tabular-nums text-muted">{count} {count === 1 ? "record" : "records"}</dd></div>
                    <div aria-hidden="true" className="h-1.5 overflow-hidden rounded-full bg-accent-soft"><div className="h-full rounded-full bg-accent" style={{ width: `${count / summary.completed * 100}%` }} /></div>
                  </div>
                ))}
              </dl>
            ) : <p className="px-5 pb-5 text-sm leading-6 text-muted sm:px-6 sm:pb-6">No completed records to summarize yet.</p>}
          </Card>
          <div className="rounded-xl border border-accent/15 bg-accent-soft p-5 sm:p-6">
            <Icon name="compass" className="text-accent" />
            <h2 className="mt-3 text-sm font-semibold text-accent">A workspace to explore</h2>
            <p className="mt-2 text-xs leading-6 text-accent">Demo statuses are static. No images have been analyzed, and the numeric grades do not represent clinical findings.</p>
          </div>
        </div>
      </div>
    </div>
  );
}
