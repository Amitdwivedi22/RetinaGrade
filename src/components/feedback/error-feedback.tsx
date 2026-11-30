"use client";

import { FeedbackContent } from "@/components/feedback/feedback-screen";
import { Button, ButtonLink } from "@/components/ui/button";

export function ErrorFeedback({ retry, title = "Something went wrong", description = "This view could not be loaded. Try again, or return to a working page.", dashboardHref = "/dashboard" }: { retry: () => void; title?: string; description?: string; dashboardHref?: string }) {
  return <FeedbackContent title={title} description={description} code="VIEW UNAVAILABLE" alert actions={<><Button onClick={retry}>Retry</Button><ButtonLink href={dashboardHref} variant="secondary">Back to dashboard</ButtonLink><ButtonLink href="/" variant="ghost">Home</ButtonLink></>} />;
}
