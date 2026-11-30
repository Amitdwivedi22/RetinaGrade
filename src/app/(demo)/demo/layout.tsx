import type { ReactNode } from "react";
import { ApplicationShell } from "@/components/application-shell";

export default function WorkspaceLayout({ children }: { children: ReactNode }) {
  return <ApplicationShell demo>{children}</ApplicationShell>;
}
