"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { AccountRequestError } from "@/lib/auth/client";
import { changeAccountPassword, logoutEverywhere, type PasswordChangeErrors } from "@/lib/auth/security-client";
import { PASSWORD_MIN, PASSWORD_MAX } from "@/lib/auth/schema";
import { useHydrated } from "@/components/use-hydrated";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { ConfirmationDialog } from "@/components/ui/confirmation-dialog";

export function SecuritySettings() {
  const currentPassword = useRef<HTMLInputElement>(null);
  const newPassword = useRef<HTMLInputElement>(null);
  const confirmation = useRef<HTMLInputElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const logoutButton = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const busy = useRef(false);
  const [pending, setPending] = useState<"password" | "logoutAll" | null>(null);
  const [errors, setErrors] = useState<PasswordChangeErrors>({});
  const [feedback, setFeedback] = useState("");
  const [failed, setFailed] = useState(false);
  const [expired, setExpired] = useState(false);
  const [confirmLogout, setConfirmLogout] = useState(false);
  const hydrated = useHydrated();
  useEffect(() => {
    const field = errors.currentPassword ? currentPassword : errors.newPassword ? newPassword : errors.confirmation ? confirmation : null;
    field?.current?.focus();
  }, [errors]);

  function failure(error: unknown) {
    setFailed(true);
    setExpired(error instanceof AccountRequestError && error.status === 401);
    setFeedback(error instanceof AccountRequestError ? error.message : "The request could not be confirmed. Reload to verify your account before retrying.");
    if (error instanceof AccountRequestError) setErrors({ currentPassword: error.fieldErrors.currentPassword, newPassword: error.fieldErrors.newPassword });
  }

  async function change(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!hydrated || busy.current || expired) return;
    busy.current = true; setPending("password"); setErrors({}); setFeedback(""); setFailed(false);
    try {
      const result = await changeAccountPassword({ currentPassword: currentPassword.current?.value ?? "", newPassword: newPassword.current?.value ?? "", confirmation: confirmation.current?.value ?? "" });
      if (result.errors) { setErrors(result.errors); return; }
      form.current?.reset();
      setFeedback("Password changed. Other sessions have been signed out. You are still signed in here.");
    } catch (error) { failure(error); }
    finally { busy.current = false; setPending(null); }
  }

  async function logoutAll() {
    setConfirmLogout(false);
    if (!hydrated || busy.current || expired) return;
    busy.current = true; setPending("logoutAll"); setErrors({}); setFeedback(""); setFailed(false);
    try {
      await logoutEverywhere();
      form.current?.reset();
      window.location.replace("/login");
    } catch (error) { failure(error); busy.current = false; setPending(null); }
  }

  return <Card><CardHeader title="Account security" description="Change your password or end your sessions." />
    <div className="space-y-6 border-t border-border p-5 sm:p-6">
      <form ref={form} noValidate method="post" aria-label="Change password" aria-busy={pending === "password"} onSubmit={change} className="space-y-5">
        <p className="text-sm leading-7 text-muted">Changing your password signs out other sessions and keeps this browser signed in with a new session.</p>
        <fieldset disabled={!hydrated || pending !== null || expired} className="space-y-5"><legend className="sr-only">Password change</legend>
          <Input ref={currentPassword} id="security-current-password" name="currentPassword" label="Current password" type="password" required maxLength={PASSWORD_MAX} autoComplete="current-password" error={errors.currentPassword} />
          <Input ref={newPassword} id="security-new-password" name="newPassword" label="New password" type="password" required minLength={PASSWORD_MIN} maxLength={PASSWORD_MAX} autoComplete="new-password" hint="Use 15–128 characters and a different password. Spaces are preserved." error={errors.newPassword} />
          <Input ref={confirmation} id="security-confirmation" name="confirmation" label="Confirm new password" type="password" required maxLength={PASSWORD_MAX} autoComplete="new-password" error={errors.confirmation} />
        </fieldset>
        <Button type="submit" disabled={!hydrated || pending !== null || expired}>{pending === "password" ? "Changing password…" : "Change password"}</Button>
      </form>
      <div role={failed ? "alert" : "status"} aria-atomic="true">{feedback && <p className="text-sm leading-7">{feedback}</p>}</div>
      {expired && <Link href="/login" className="inline-flex min-h-11 items-center text-accent underline">Sign in again</Link>}
      <div className="space-y-3 border-t border-border pt-5"><p className="text-sm leading-7 text-muted">Sign out everywhere, including this browser. You will need your password to sign in again.</p>
        <Button ref={logoutButton} variant="secondary" disabled={!hydrated || pending !== null || expired} onClick={() => { returnFocus.current = logoutButton.current; setConfirmLogout(true); }}>{pending === "logoutAll" ? "Signing out…" : "Sign out everywhere"}</Button>
      </div>
      <noscript><p className="text-sm text-muted">Enable JavaScript to manage account security.</p></noscript>
    </div>
    <ConfirmationDialog open={confirmLogout} title="Sign out everywhere?" description="This ends all your sessions, including this browser, and returns you to sign in." confirmLabel="Sign out everywhere" returnFocusRef={returnFocus} onCancel={() => setConfirmLogout(false)} onConfirm={() => { void logoutAll(); }} />
  </Card>;
}
