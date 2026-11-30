import { Suspense } from "react";
import type { Metadata } from "next";
import { PageHeader } from "@/components/page-content";
import { ProfileForm } from "@/components/settings/profile-form";
import { SecuritySettings } from "@/components/settings/security-settings";
import { requireUser } from "@/server/auth/access";
export const metadata: Metadata = { title: "Settings" };
async function Settings() {
  const user = await requireUser();
  return <div className="space-y-8"><PageHeader title="Settings" description="Manage your research account profile and security." /><ProfileForm user={user} /><SecuritySettings /></div>;
}
export default function Page() { return <Suspense fallback={<p role="status">Loading your profile…</p>}><Settings /></Suspense>; }
