import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";

function RecordSkeletons() {
  return <Card className="divide-y divide-border">{[0, 1, 2, 3, 4].map((item) => <div key={item} className="flex flex-wrap justify-between gap-5 p-6"><div className="space-y-3"><Skeleton className="h-4 w-28" /><Skeleton className="h-3 w-44 max-w-full" /></div><Skeleton className="h-6 w-20" /></div>)}</Card>;
}

export function DashboardContentSkeleton() {
  return <div role="status" aria-label="Loading demo dashboard" className="space-y-6"><span className="sr-only">Loading demo dashboard…</span><div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">{[0, 1, 2, 3].map((item) => <Card key={item} className="space-y-5 p-6"><Skeleton className="h-4 w-24" /><Skeleton className="h-8 w-12" /><Skeleton className="h-3 w-full" /></Card>)}</div><RecordSkeletons /></div>;
}

export function HistoryContentSkeleton() {
  return <div role="status" aria-label="Loading demo history" className="space-y-6"><span className="sr-only">Loading demo history…</span><Card className="grid gap-5 p-6 sm:grid-cols-2 xl:grid-cols-4">{[0, 1, 2, 3].map((item) => <div key={item} className="space-y-3"><Skeleton className="h-3 w-20" /><Skeleton className="h-11 w-full" /></div>)}</Card><RecordSkeletons /></div>;
}

export function AnalysisDetailSkeleton() {
  return <div role="status" aria-label="Loading demo analysis" className="space-y-6"><span className="sr-only">Loading demo analysis…</span><Card className="grid gap-8 p-6 sm:grid-cols-2 xl:grid-cols-3">{[0, 1, 2, 3, 4, 5].map((item) => <div key={item} className="space-y-3"><Skeleton className="h-3 w-24" /><Skeleton className="h-6 w-36 max-w-full" /></div>)}</Card><div className="grid gap-6 xl:grid-cols-2"><Card className="space-y-5 p-6"><Skeleton className="h-5 w-32" /><Skeleton className="h-64 w-full" /></Card><Card className="space-y-6 p-6"><Skeleton className="h-5 w-44 max-w-full" />{[0, 1, 2, 3, 4].map((item) => <div key={item} className="space-y-3"><Skeleton className="h-3 w-16" /><Skeleton className="h-2 w-full" /></div>)}</Card></div></div>;
}
