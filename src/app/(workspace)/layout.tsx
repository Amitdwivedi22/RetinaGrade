import { Suspense, type ReactNode } from "react";
import { ApplicationShell } from "@/components/application-shell";
import { requireUser } from "@/server/auth/access";
import { FeedbackFrame } from "@/components/feedback/feedback-screen";
async function AccountShell({ children }: { children: ReactNode }) {
  const user = await requireUser();
  return <ApplicationShell user={user}>{children}</ApplicationShell>;
}
export default function WorkspaceLayout({ children }: { children: ReactNode }) {
  return <Suspense fallback={<FeedbackFrame><p role="status">Checking your session…</p></FeedbackFrame>}><AccountShell>{children}</AccountShell></Suspense>;
}
