import type { Metadata } from "next";
import { FeedbackContent, FeedbackFrame } from "@/components/feedback/feedback-screen";

export const metadata: Metadata = { title: "Page not found" };

export default function NotFound() {
  return <FeedbackFrame><FeedbackContent code="404" title="Page not found" description="This page does not exist or the address has changed. Return to the dashboard or home to continue exploring the prototype." /></FeedbackFrame>;
}
