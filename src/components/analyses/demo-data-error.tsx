"use client";

import { ErrorFeedback } from "@/components/feedback/error-feedback";

export function DemoDataError({ retry }: { retry: () => void }) {
  return <ErrorFeedback retry={retry} dashboardHref="/demo/dashboard" title="Demo data couldn’t be loaded" description="Something interrupted this demo view. Try again to reload the records." />;
}
