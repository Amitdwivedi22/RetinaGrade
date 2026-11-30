import type { Metadata } from "next";
import { ProtectedPage } from "@/components/auth/protected-page";
import { AccountModelInformation } from "@/components/account/model";
export const metadata: Metadata = { title: "Model Information" };
export default function Page() { return <ProtectedPage><AccountModelInformation /></ProtectedPage>; }
