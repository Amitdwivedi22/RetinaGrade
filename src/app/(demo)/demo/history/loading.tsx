import { HistoryContentSkeleton } from "@/components/analyses/analysis-skeletons";
import { DemoNotice } from "@/components/analyses/analysis-labels";
import { PageHeader } from "@/components/page-content";

export default function Loading() {
  return <div className="space-y-8"><PageHeader eyebrow="DEMO WORKSPACE" title="History" description="Explore fictional analyses and their example statuses." /><DemoNotice /><HistoryContentSkeleton /></div>;
}
