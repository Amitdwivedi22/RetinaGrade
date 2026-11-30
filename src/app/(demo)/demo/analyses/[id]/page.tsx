import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { DemoNotice, ResearchConfirmationNotice } from "@/components/analyses/analysis-labels";
import { AnalysisDetailContent } from "@/components/analyses/analysis-detail-content";
import { AnalysisDetailSkeleton } from "@/components/analyses/analysis-skeletons";
import { PageHeader } from "@/components/page-content";
import { ButtonLink } from "@/components/ui/button";
import { demoAnalysisAdapter } from "@/lib/analyses/demo-adapter";
import { DEFAULT_HISTORY_QUERY } from "@/lib/analyses/query";

export const metadata: Metadata = { title: "Demo analysis" };

export async function generateStaticParams() {
  const first = await demoAnalysisAdapter.listAnalyses({ ...DEFAULT_HISTORY_QUERY });
  const rest = await Promise.all(Array.from({ length: first.pageCount - 1 }, (_, index) => demoAnalysisAdapter.listAnalyses({ ...DEFAULT_HISTORY_QUERY, page: index + 2 })));
  return [first, ...rest].flatMap(({ items }) => items.map(({ id }) => ({ id })));
}

async function AnalysisDetailData({ params }: Pick<PageProps<"/demo/analyses/[id]">, "params">) {
  const { id } = await params;
  const detail = await demoAnalysisAdapter.getAnalysisDetail(id);
  if (!detail) notFound();
  return <AnalysisDetailContent detail={detail} />;
}

export default function AnalysisDetailPage({ params }: PageProps<"/demo/analyses/[id]">) {
  return <div className="space-y-8"><PageHeader eyebrow="DEMO WORKSPACE" title="Analysis details" description="A closer look at an independent fictional demo result."><ButtonLink href="/demo/history" variant="secondary">Back to history</ButtonLink></PageHeader><ResearchConfirmationNotice /><DemoNotice /><Suspense fallback={<AnalysisDetailSkeleton />}><AnalysisDetailData params={params} /></Suspense></div>;
}
