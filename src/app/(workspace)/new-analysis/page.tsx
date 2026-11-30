import { ProtectedPage } from "@/components/auth/protected-page";
import type { Metadata } from "next";
import { ResearchConfirmationNotice } from "@/components/analyses/analysis-labels";
import { PageHeader } from "@/components/page-content";
import { AccountUpload } from "@/components/account/upload";

export const metadata: Metadata = { title: "New Analysis" };

export default function NewAnalysisPage() {
  return (
    <ProtectedPage><div className="space-y-8">
      <PageHeader title="New Analysis" description="Save a private image and an analysis record. Model not connected." />
      <ResearchConfirmationNotice />
      <AccountUpload />
    </div></ProtectedPage>
  );
}
