"use client";

import { ErrorFeedback } from "@/components/feedback/error-feedback";
import { FeedbackFrame } from "@/components/feedback/feedback-screen";

export default function Error({ retry }: { error: unknown; retry: () => void }) {
  return <FeedbackFrame><ErrorFeedback retry={retry} /></FeedbackFrame>;
}
