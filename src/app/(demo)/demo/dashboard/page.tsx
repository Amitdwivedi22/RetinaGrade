import type { Metadata } from "next";
import { Suspense } from "react";
import { DemoNotice } from "@/components/analyses/analysis-labels";
import { DashboardContent } from "@/components/analyses/dashboard-content";
import { DashboardContentSkeleton } from "@/components/analyses/analysis-skeletons";
import { PageHeader } from "@/components/page-content";
import { ButtonLink } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { demoAnalysisAdapter } from "@/lib/analyses/demo-adapter";

export const metadata: Metadata = { title: "Dashboard" };

async function DashboardData() {
  return <DashboardContent summary={await demoAnalysisAdapter.getDashboardSummary()} />;
}

export default function DashboardPage() {
  return (
    <div className="space-y-8">
      <PageHeader eyebrow="DEMO WORKSPACE" title="Dashboard" description="An overview of your retinal screening research demo.">
        <ButtonLink href="/demo/new-analysis"><Icon name="plus" />New analysis</ButtonLink>
      </PageHeader>
      <DemoNotice />
      <Suspense fallback={<DashboardContentSkeleton />}><DashboardData /></Suspense>
    </div>
  );
}
