import type { Metadata } from "next";
import { ProtectedPage } from "@/components/auth/protected-page";
import { PageHeader } from "@/components/page-content";
import { AccountHistory } from "@/components/account/records";
import { ButtonLink } from "@/components/ui/button";
import { Suspense } from "react";
export const metadata: Metadata = { title: "History" };
export default function Page() {
  return <ProtectedPage><div className="space-y-8"><PageHeader title="History" description="Private images and saved analysis records for your account. Model not connected."><ButtonLink href="/new-analysis">New analysis</ButtonLink></PageHeader><Suspense fallback={<p role="status">Loading account history…</p>}><AccountHistory /></Suspense></div></ProtectedPage>;
}
