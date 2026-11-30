import { DashboardContentSkeleton } from "@/components/analyses/analysis-skeletons";
import { DemoNotice } from "@/components/analyses/analysis-labels";
import { PageHeader } from "@/components/page-content";

export default function Loading() {
  return <div className="space-y-8"><PageHeader eyebrow="DEMO WORKSPACE" title="Dashboard" description="An overview of your retinal screening research demo." /><DemoNotice /><DashboardContentSkeleton /></div>;
}
