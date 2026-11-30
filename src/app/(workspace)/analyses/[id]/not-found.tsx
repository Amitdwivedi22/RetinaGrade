import { FeedbackContent } from "@/components/feedback/feedback-screen";
import { ButtonLink } from "@/components/ui/button";

export default function AnalysisNotFound() {
  return <FeedbackContent code="404" title="Analysis not found" description="This record is unavailable for your account. It may have been deleted." actions={<ButtonLink href="/history" variant="secondary">Back to history</ButtonLink>} />;
}
