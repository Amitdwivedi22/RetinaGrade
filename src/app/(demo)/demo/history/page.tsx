import type { Metadata } from "next";
import { Suspense } from "react";
import { DemoNotice } from "@/components/analyses/analysis-labels";
import { HistoryContent } from "@/components/analyses/history-content";
import { HistoryContentSkeleton } from "@/components/analyses/analysis-skeletons";
import { PageHeader } from "@/components/page-content";
import { ButtonLink } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { demoAnalysisAdapter } from "@/lib/analyses/demo-adapter";
import { parseHistoryQuery } from "@/lib/analyses/query";

export const metadata: Metadata = { title: "History" };

async function HistoryData({ searchParams }: Pick<PageProps<"/demo/history">, "searchParams">) {
  const query = parseHistoryQuery(await searchParams);
  const result = await demoAnalysisAdapter.listAnalyses(query);
  return <HistoryContent query={{ ...query, page: result.page }} result={result} />;
}

export default function HistoryPage({ searchParams }: PageProps<"/demo/history">) {
  return (
    <div className="space-y-8">
      <PageHeader eyebrow="DEMO WORKSPACE" title="History" description="Explore fictional analyses and their example statuses.">
        <ButtonLink href="/demo/new-analysis"><Icon name="plus" />New analysis</ButtonLink>
      </PageHeader>
      <DemoNotice />
      <Suspense fallback={<HistoryContentSkeleton />}><HistoryData searchParams={searchParams} /></Suspense>
    </div>
  );
}
