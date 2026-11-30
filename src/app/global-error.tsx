"use client";

/* eslint-disable @next/next/no-html-link-for-pages -- Root-error recovery must work without the client router. */

import "./globals.css";
import { FeedbackContent, FeedbackFrame } from "@/components/feedback/feedback-screen";
import { Button } from "@/components/ui/button";

export default function GlobalError({ retry }: { error: unknown; retry: () => void }) {
  return <html lang="en"><head><title>Application unavailable | RetinaGrade</title></head><body><FeedbackFrame nativeNavigation><FeedbackContent code="APPLICATION UNAVAILABLE" title="The workspace couldn’t open" description="Something interrupted the application. Try again, or return to the home page." alert actions={<><Button onClick={retry}>Retry</Button><a href="/" className="inline-flex min-h-11 items-center rounded-lg border border-border bg-surface px-4 py-2.5 text-sm font-medium transition-colors hover:bg-background">Back to home</a></>} /></FeedbackFrame></body></html>;
}
