"use client";
import { PageHeader } from "@/components/page-content";
import { Button, ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Icon } from "@/components/ui/icon";
import { ACCOUNT_STATUS_LABELS, type AccountDashboardSummary, type ModelInformation } from "@/lib/account/types";
import { useAccountResource } from "./use-account-resource";
import { RequestFeedback } from "./request-feedback";

export function DashboardData({ summary }: { summary: AccountDashboardSummary }) {
  const metrics = [
    { label: "Total analyses", count: summary.analysisCount, detail: "Saved account records" },
    { label: "Pending", count: summary.pendingCount, detail: "Awaiting, queued, or processing" },
    { label: "Predictions", count: summary.predictionCount, detail: "Completed records with a grade" },
    { label: "Failed", count: summary.statusCounts.FAILED, detail: "Records with failed status" },
  ];
  return <div className="space-y-6"><section aria-label="Account analysis summary" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">{metrics.map(({ label, count, detail }) => <Card key={label} className="p-5 sm:p-6"><div className="flex items-center justify-between gap-3"><h2 className="text-sm font-medium text-muted">{label}</h2><Icon name="scan" className="text-muted" /></div><p className="mt-5 text-3xl font-semibold tracking-tight tabular-nums">{count}</p><p className="mt-2 text-xs leading-5 text-muted">{detail}</p></Card>)}</section>
    <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_300px]"><Card><CardHeader title="Recent analyses" description="The five newest records in your account." action={<ButtonLink href="/history" variant="ghost">View history</ButtonLink>} />{summary.recentAnalyses.length ? <ul className="divide-y divide-border border-t border-border">{summary.recentAnalyses.map((item) => <li key={item.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 transition-colors hover:bg-background sm:px-6"><div className="min-w-0 max-w-full"><ButtonLink variant="ghost" href={`/analyses/${item.id}`} className="break-all text-left">{item.subjectRef || item.id}</ButtonLink><p className="break-all text-xs leading-6 text-muted">{item.id} · {new Date(item.createdAt).toLocaleString()}</p></div><Badge>{ACCOUNT_STATUS_LABELS[item.status]}</Badge></li>)}</ul> : <div className="space-y-4 border-t border-border p-6"><h2 className="font-medium">No analyses yet</h2><p className="text-sm leading-6 text-muted">Save a private image to create your first record. It will await a model.</p><ButtonLink href="/new-analysis">New analysis</ButtonLink></div>}</Card>
    <div className="space-y-6"><Card className="space-y-4 p-5 sm:p-6"><h2 className="font-semibold">Account storage and status</h2><dl className="space-y-3 text-sm"><div className="flex justify-between gap-3"><dt className="text-muted">Saved images</dt><dd className="tabular-nums">{summary.imageCount}</dd></div><div className="flex justify-between gap-3"><dt className="text-muted">Queued records</dt><dd className="tabular-nums">{summary.statusCounts.QUEUED}</dd></div><div className="flex justify-between gap-3"><dt className="text-muted">Processing records</dt><dd className="tabular-nums">{summary.statusCounts.PROCESSING}</dd></div></dl><p className="text-xs leading-6 text-muted">Counts reflect database records. No inference worker runs in this version.</p></Card><Card><CardHeader title="Grade distribution" description="Completed records with a grade" /><ul className="px-5 pb-5 text-sm sm:px-6 sm:pb-6">{summary.gradeCounts.map((count, grade) => <li key={grade}>Grade {grade}: {count}</li>)}</ul></Card></div></div>
  </div>;
}

export function AccountDashboard() {
  const summary = useAccountResource<{ summary: AccountDashboardSummary }>("/api/dashboard/summary");
  const model = useAccountResource<{ model: ModelInformation }>("/api/model");
  return <div className="space-y-8"><PageHeader title="Dashboard" description="Your private research workspace, using saved account records."><ButtonLink href="/new-analysis"><Icon name="plus" />New analysis</ButtonLink></PageHeader>
    <Card className="space-y-3 p-5 sm:p-6">{model.error ? <RequestFeedback error={model.error} retry={model.retry} /> : model.loading ? <p role="status" className="text-sm text-muted">Loading model status…</p> : <><h2 className="font-semibold">{model.data?.model.message}</h2><p className="text-sm leading-6 text-muted">Images and analysis records can be saved. Predictions and heatmaps remain unavailable.</p></>}<ButtonLink href="/model-information" variant="ghost">Model information</ButtonLink></Card>
    <div className="flex justify-end"><Button variant="secondary" onClick={summary.retry} disabled={summary.loading}>Refresh dashboard</Button></div>
    {summary.error ? <RequestFeedback error={summary.error} retry={summary.retry} /> : summary.loading ? <p role="status" className="text-sm text-muted">Loading account summary…</p> : summary.data && <DashboardData summary={summary.data.summary} />}
  </div>;
}
