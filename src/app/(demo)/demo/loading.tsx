import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";

export default function Loading() {
  return (
    <div role="status" aria-label="Loading workspace" className="space-y-8">
      <span className="sr-only">Loading workspace…</span>
      <div className="space-y-4"><Skeleton className="h-3 w-24" /><Skeleton className="h-9 w-48" /><Skeleton className="h-4 w-full max-w-sm" /></div>
      <div className="grid gap-4 md:grid-cols-3">
        {[0, 1, 2].map((item) => <Card key={item} className="space-y-5 p-6"><Skeleton className="h-4 w-28" /><Skeleton className="h-8 w-12" /><Skeleton className="h-3 w-44 max-w-full" /></Card>)}
      </div>
      <Card className="flex min-h-80 flex-col items-center justify-center gap-5 p-6"><Skeleton className="size-14 rounded-2xl" /><Skeleton className="h-5 w-56 max-w-full" /><Skeleton className="h-4 w-72 max-w-full" /></Card>
    </div>
  );
}
