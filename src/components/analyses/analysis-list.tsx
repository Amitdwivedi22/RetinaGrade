import Link from "next/link";
import { AnalysisDate, AnalysisStatusBadge, GradeLabel } from "@/components/analyses/analysis-labels";
import { Icon } from "@/components/ui/icon";
import type { Analysis } from "@/lib/analyses/types";

const detailLink = "inline-flex min-h-11 min-w-0 max-w-full items-center gap-1.5 wrap-anywhere rounded-md font-mono text-xs font-medium text-accent underline-offset-4 hover:underline";

export function AnalysisList({ records, caption }: { records: readonly Analysis[]; caption: string }) {
  return (
    <>
      <div role="region" aria-label={`${caption} table`} tabIndex={0} className="hidden overflow-x-auto focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent lg:block">
        <table className="w-full text-left text-sm">
          <caption className="sr-only">{caption}</caption>
          <thead className="border-y border-border bg-background text-xs text-muted">
            <tr>{["Analysis ID", "Subject reference", "Date", "Status", "Grade"].map((label) => <th key={label} scope="col" className="px-4 py-3 font-medium first:pl-6 last:pr-6">{label}</th>)}</tr>
          </thead>
          <tbody className="divide-y divide-border">
            {records.map((record) => (
              <tr key={record.id} className="transition-colors hover:bg-background">
                <th scope="row" className="py-3 pl-6 pr-4 font-normal"><Link href={`/demo/analyses/${record.id}`} className={detailLink} aria-label={`View analysis ${record.id}`}>{record.id}<Icon name="chevron-right" className="size-3" /></Link></th>
                <td className="wrap-anywhere px-4 py-3 font-mono text-xs text-muted">{record.subjectRef}</td>
                <td className="whitespace-nowrap px-4 py-3 text-xs text-muted"><AnalysisDate value={record.createdAt} /></td>
                <td className="px-4 py-3"><AnalysisStatusBadge status={record.status} /></td>
                <td className="whitespace-nowrap py-3 pl-4 pr-6"><GradeLabel grade={record.grade} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul aria-label={caption} className="divide-y divide-border border-t border-border lg:hidden">
        {records.map((record) => (
          <li key={record.id} className="p-5 sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
              <Link href={`/demo/analyses/${record.id}`} className={detailLink} aria-label={`View analysis ${record.id}`}>{record.id}<Icon name="chevron-right" className="size-3" /></Link>
              <AnalysisStatusBadge status={record.status} />
            </div>
            <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3 text-xs">
              <div className="col-span-2 min-w-0"><dt className="text-muted">Subject reference</dt><dd className="mt-1 wrap-anywhere font-mono">{record.subjectRef}</dd></div>
              <div><dt className="text-muted">Date</dt><dd className="mt-1 leading-6"><AnalysisDate value={record.createdAt} /></dd></div>
              <div><dt className="text-muted">Grade</dt><dd className="mt-1"><GradeLabel grade={record.grade} /></dd></div>
            </dl>
          </li>
        ))}
      </ul>
    </>
  );
}
