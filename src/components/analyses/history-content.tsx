import Form from "next/form";
import { EmptyState } from "@/components/page-content";
import { AnalysisList } from "@/components/analyses/analysis-list";
import { STATUS_LABELS } from "@/components/analyses/analysis-labels";
import { Button, ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { ANALYSIS_STATUSES, GRADES, type HistoryQuery, type PaginatedAnalyses } from "@/lib/analyses/types";
import { historyHref } from "@/lib/analyses/query";

const selectStyle = "min-h-11 w-full rounded-lg border border-input-border bg-surface px-3 py-2.5 text-base transition-colors hover:border-accent sm:text-sm";

export function HistoryContent({ query, result }: { query: HistoryQuery; result: PaginatedAnalyses }) {
  const start = result.total ? (result.page - 1) * result.pageSize + 1 : 0;
  const end = Math.min(result.page * result.pageSize, result.total);
  return (
    <div key={historyHref(query)} className="space-y-6">
      <Card className="p-5 sm:p-6">
        <Form action="/demo/history" aria-label="Filter analysis history" className="grid items-end gap-4 sm:grid-cols-2 xl:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_minmax(0,1fr)_auto]">
          <Input id="history-search" name="q" type="search" label="Search analyses" defaultValue={query.q} placeholder="Analysis ID or subject reference" autoComplete="off" />
          <div className="space-y-2"><label htmlFor="history-status" className="block text-sm font-medium">Status</label><select id="history-status" name="status" defaultValue={query.status} className={selectStyle}><option value="all">All statuses</option>{ANALYSIS_STATUSES.map((status) => <option key={status} value={status}>{STATUS_LABELS[status]}</option>)}</select></div>
          <div className="space-y-2"><label htmlFor="history-grade" className="block text-sm font-medium">Grade</label><select id="history-grade" name="grade" defaultValue={String(query.grade)} className={selectStyle}><option value="all">All grades</option>{GRADES.map((grade) => <option key={grade} value={grade}>Grade {grade}</option>)}<option value="ungraded">Not graded</option></select></div>
          <Button type="submit">Apply filters</Button>
        </Form>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-1"><p className="text-xs leading-6 text-muted">Search fictional IDs and pseudonymous subject references.</p><ButtonLink href="/demo/history" variant="ghost">Clear filters</ButtonLink></div>
      </Card>
      <Card>
        <CardHeader title="Analysis history" description="Fictional records for exploring the research workspace." action={<p role="status" className="pt-1 text-xs leading-6 text-muted">{result.total} {result.total === 1 ? "result" : "results"}</p>} />
        {result.items.length ? (
          <>
            <AnalysisList records={result.items} caption="Demo analysis history" />
            <div className="flex flex-col justify-between gap-4 border-t border-border p-5 sm:p-6 xl:flex-row xl:items-center">
              <p className="text-xs leading-6 text-muted">Showing {start}–{end} of {result.total}</p>
              <nav aria-label="History pagination" className="flex flex-wrap items-center gap-3">
                {result.page > 1 ? <ButtonLink href={historyHref(query, result.page - 1)} variant="secondary" aria-label="Previous page">Previous</ButtonLink> : <Button disabled variant="secondary" aria-label="Previous page">Previous</Button>}
                <span aria-current="page" className="text-xs tabular-nums text-muted">Page {result.page} of {result.pageCount}</span>
                {result.page < result.pageCount ? <ButtonLink href={historyHref(query, result.page + 1)} variant="secondary" aria-label="Next page">Next</ButtonLink> : <Button disabled variant="secondary" aria-label="Next page">Next</Button>}
              </nav>
            </div>
          </>
        ) : result.totalRecords === 0 ? (
          <EmptyState icon="history" title="No analyses yet" description="There are no records in this workspace. Explore the New Analysis page for the planned workflow."><ButtonLink href="/demo/new-analysis" variant="secondary">New analysis</ButtonLink></EmptyState>
        ) : (
          <EmptyState icon="history" title="No matching analyses" description="Try a different analysis ID or subject reference, or clear your status and grade filters."><ButtonLink href="/demo/history" variant="secondary">Clear filters</ButtonLink></EmptyState>
        )}
      </Card>
    </div>
  );
}
