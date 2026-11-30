import { Button } from "@/components/ui/button";
import type { AuthMode, AuthSubmissionState } from "@/lib/auth-frontend";

export function AuthFeedback({ state }: { state: AuthSubmissionState }) {
  return (
    <>
      <div aria-live="polite" aria-atomic="true">
        {state.status === "pending" && <p className="sr-only">Submitting your request. Please wait.</p>}
      </div>
      <div role="alert" aria-atomic="true">
        {state.status === "error" && <p className="rounded-lg border border-danger bg-surface p-4 text-sm leading-6 text-danger">{state.message}</p>}
      </div>
    </>
  );
}

export function AuthSubmitButton({
  mode, pending, disabled,
}: { mode: AuthMode; pending: boolean; disabled: boolean }) {
  return (
    <Button type="submit" disabled={disabled || pending} className="w-full" aria-describedby="auth-availability">
      {pending ? <><span className="size-4 animate-spin rounded-full border-2 border-current border-r-transparent" aria-hidden="true" />Please wait…</> : mode === "login" ? "Sign in" : "Create account"}
    </Button>
  );
}
