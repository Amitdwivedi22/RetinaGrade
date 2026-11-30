import type { Metadata } from "next";
import { PageHeader } from "@/components/page-content";
import { DemoProfileForm } from "@/components/settings/demo-profile-form";

export const metadata: Metadata = { title: "Settings" };

export default function SettingsPage() {
  return <div className="space-y-8"><PageHeader title="Settings" description="Preview your profile settings in a local draft." /><DemoProfileForm /></div>;
}
