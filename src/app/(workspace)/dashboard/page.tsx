import type { Metadata } from "next";
import { ProtectedPage } from "@/components/auth/protected-page";
import { AccountDashboard } from "@/components/account/dashboard";
export const metadata: Metadata = { title: "Dashboard" };
export default function Page() {
  return <ProtectedPage><AccountDashboard /></ProtectedPage>;
}
