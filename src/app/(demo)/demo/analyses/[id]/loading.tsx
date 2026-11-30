import { AnalysisDetailSkeleton } from "@/components/analyses/analysis-skeletons";
import { DemoNotice, ResearchConfirmationNotice } from "@/components/analyses/analysis-labels";
import { PageHeader } from "@/components/page-content";

export default function Loading() {
  return <div className="space-y-8"><PageHeader eyebrow="DEMO WORKSPACE" title="Analysis details" description="A closer look at an independent fictional demo result." /><ResearchConfirmationNotice /><DemoNotice /><AnalysisDetailSkeleton /></div>;
}
