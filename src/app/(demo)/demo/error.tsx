"use client";
import { ErrorFeedback } from "@/components/feedback/error-feedback";
export default function Error({ retry }: { error: unknown; retry: () => void }) { return <ErrorFeedback retry={retry} dashboardHref="/demo/dashboard" />; }
