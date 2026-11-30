"use client";
import { isSessionExpired, isModelNotConfigured, requestMessage } from "@/lib/account/client";
import { Button, ButtonLink } from "@/components/ui/button";
export function RequestFeedback({ error, retry, retryLabel = "Try again" }: { error: unknown; retry?: () => void; retryLabel?: string }) {
  return <div className="min-w-0 space-y-3"><p role="alert" className="break-words text-sm leading-6 text-danger">{isModelNotConfigured(error) ? "Model not configured. Your record is unchanged and no inference has been queued." : requestMessage(error)}</p>{isSessionExpired(error) ? <ButtonLink href="/login" variant="secondary">Sign in again</ButtonLink> : isModelNotConfigured(error) ? <ButtonLink href="/model-information" variant="secondary">View model information</ButtonLink> : retry && <Button variant="secondary" onClick={retry}>{retryLabel}</Button>}</div>;
}
