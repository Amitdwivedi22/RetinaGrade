"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { ConfirmationDialog } from "@/components/ui/confirmation-dialog";
import { useToast } from "@/components/ui/toast-provider";
import { useHydrated } from "@/components/use-hydrated";
import { profilePatchSchema, type AccountUser } from "@/lib/auth/schema";
import { AccountRequestError, mutateAccount } from "@/lib/auth/client";

type Values = { displayName: string; organization: string };
type Errors = Partial<Record<keyof Values, string>>;
const fields = (user: AccountUser): Values => ({ displayName: user.displayName, organization: user.organization ?? "" });

export function ProfileForm({ user }: { user: AccountUser }) {
  const router = useRouter();
  const [saved, setSaved] = useState(user);
  const [values, setValues] = useState(() => fields(user));
  const [errors, setErrors] = useState<Errors>({});
  const [feedback, setFeedback] = useState("");
  const [expired, setExpired] = useState(false);
  const [pending, setPending] = useState(false);
  const [resetOpen, setResetOpen] = useState(false);
  const busy = useRef(false);
  const displayName = useRef<HTMLInputElement>(null);
  const organization = useRef<HTMLInputElement>(null);
  const resetButton = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const focusInvalid = useRef<keyof Values | null>(null);
  const hydrated = useHydrated();
  const toast = useToast();
  const dirty = values.displayName !== saved.displayName || values.organization !== (saved.organization ?? "");
  useEffect(() => {
    if (focusInvalid.current) (focusInvalid.current === "displayName" ? displayName : organization).current?.focus();
    focusInvalid.current = null;
  }, [errors]);
  function edit(field: keyof Values, value: string) {
    setValues((previous) => ({ ...previous, [field]: value }));
    setErrors((previous) => ({ ...previous, [field]: undefined }));
    setFeedback("");
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!hydrated || busy.current || !dirty) return;
    const parsed = profilePatchSchema.safeParse(values);
    if (!parsed.success) {
      const next: Errors = {};
      for (const issue of parsed.error.issues) if (["displayName", "organization"].includes(String(issue.path[0]))) next[issue.path[0] as keyof Values] = issue.message;
      focusInvalid.current = next.displayName ? "displayName" : "organization";
      setErrors(next);
      return;
    }
    busy.current = true;
    setPending(true);
    setErrors({});
    setFeedback("");
    try {
      const result = await mutateAccount("/api/account/profile", "PATCH", parsed.data);
      if (!result) throw new Error("Missing profile response");
      setSaved(result.user);
      setValues(fields(result.user));
      setFeedback("Profile saved.");
      toast.notify({ tone: "info", message: "Profile saved." });
      router.refresh();
    } catch (error) {
      const next = error instanceof AccountRequestError ? error.fieldErrors : {};
      focusInvalid.current = next.displayName ? "displayName" : next.organization ? "organization" : null;
      setErrors(next);
      setExpired(error instanceof AccountRequestError && error.status === 401);
      const message = error instanceof AccountRequestError ? error.message : "The update could not be confirmed. Reload to check your profile.";
      setFeedback(message);
      toast.notify({ tone: "error", message });
    } finally { busy.current = false; setPending(false); }
  }
  return <><Card><CardHeader title="Profile" description="Your research account details." />
    <form noValidate method="post" aria-label="Account profile" aria-describedby="profile-availability" aria-busy={pending} onSubmit={submit} className="space-y-6 border-t border-border p-5 sm:p-6">
      <p id="profile-availability" className="text-sm leading-7 text-muted">Save your display name and organization to your account. Your sign-in email is read-only.</p>
      <fieldset disabled={!hydrated || pending} className="grid min-w-0 gap-6 md:grid-cols-2"><legend className="sr-only">Profile details</legend>
        <Input ref={displayName} id="profile-display-name" name="displayName" label="Display name" required maxLength={80} autoComplete="name" value={values.displayName} error={errors.displayName} onChange={(event) => edit("displayName", event.currentTarget.value)} />
        <Input id="profile-email" name="email" label="Email address" type="email" readOnly value={saved.email} autoComplete="email" hint="Your sign-in email is read-only." />
        <div className="md:col-span-2"><Input ref={organization} id="profile-organization" name="organization" label="Organization (optional)" maxLength={120} autoComplete="organization" value={values.organization} error={errors.organization} onChange={(event) => edit("organization", event.currentTarget.value)} /></div>
      </fieldset>
      <div role="status" aria-atomic="true">{feedback && <p className="rounded-lg border border-border bg-background p-4 text-sm leading-6">{feedback}</p>}</div>
      {expired && <Link href="/login" className="inline-flex min-h-11 items-center rounded-md text-sm font-medium text-accent underline">Sign in again</Link>}
      <div className="flex flex-wrap gap-3 border-t border-border pt-5"><Button type="submit" disabled={!hydrated || pending || !dirty || expired}>{pending ? "Saving…" : "Save profile"}</Button><Button ref={resetButton} variant="secondary" disabled={!hydrated || pending || !dirty} onClick={() => { returnFocus.current = resetButton.current; setResetOpen(true); }}>Reset changes</Button></div>
      <noscript><p className="text-sm text-muted">Enable JavaScript to update your profile.</p></noscript>
    </form></Card>
    <ConfirmationDialog open={resetOpen} title="Reset unsaved changes?" description="This restores the last saved profile values." confirmLabel="Reset changes" returnFocusRef={returnFocus} onCancel={() => setResetOpen(false)} onConfirm={() => { returnFocus.current = displayName.current; setValues(fields(saved)); setErrors({}); setFeedback(""); setResetOpen(false); }} />
  </>;
}
