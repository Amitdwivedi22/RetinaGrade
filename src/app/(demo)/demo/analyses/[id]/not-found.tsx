import { FeedbackContent } from "@/components/feedback/feedback-screen";
import { ButtonLink } from "@/components/ui/button";

export default function AnalysisNotFound() {
  return <FeedbackContent code="404" title="Analysis not found" description="This ID does not match a fictional record in the demo workspace." actions={<ButtonLink href="/demo/history" variant="secondary">Back to history</ButtonLink>} />;
}
