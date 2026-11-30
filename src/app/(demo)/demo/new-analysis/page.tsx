import type { Metadata } from "next";
import { ResearchConfirmationNotice } from "@/components/analyses/analysis-labels";
import { PageHeader } from "@/components/page-content";
import { ImageUpload } from "@/components/upload/image-upload";

export const metadata: Metadata = { title: "New Analysis" };

export default function NewAnalysisPage() {
  return (
    <div className="space-y-8">
      <PageHeader title="New Analysis" description="Preview an image locally, or explore an independent sample result." />
      <ResearchConfirmationNotice />
      <ImageUpload />
    </div>
  );
}
