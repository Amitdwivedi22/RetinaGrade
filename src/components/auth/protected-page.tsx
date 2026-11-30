import { Suspense, type ReactNode } from "react";
import { requireUser } from "@/server/auth/access";

async function Guard({ children }: { children: ReactNode }) {
  await requireUser();
  return children;
}

export function ProtectedPage({ children }: { children: ReactNode }) {
  return <Suspense fallback={<p role="status" className="py-10 text-sm text-muted">Checking your session…</p>}><Guard>{children}</Guard></Suspense>;
}
