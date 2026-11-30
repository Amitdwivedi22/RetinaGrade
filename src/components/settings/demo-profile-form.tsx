"use client";

import { useEffect, useReducer, useRef, type FormEvent } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { ConfirmationDialog } from "@/components/ui/confirmation-dialog";
import { Input } from "@/components/ui/input";
import { useToast } from "@/components/ui/toast-provider";
import { useHydrated } from "@/components/use-hydrated";
import { createProfileDraft, profileDraftReducer, profileIsDirty, validateProfile, PROFILE_UNAVAILABLE, type ProfileField } from "@/lib/profile-draft";

export function DemoProfileForm() {
  const [state, dispatch] = useReducer(profileDraftReducer, undefined, createProfileDraft);
  const toast = useToast();
  const hydrated = useHydrated();
  const displayName = useRef<HTMLInputElement>(null);
  const email = useRef<HTMLInputElement>(null);
  const organization = useRef<HTMLInputElement>(null);
  const resetButton = useRef<HTMLButtonElement>(null);
  const dialogReturnFocus = useRef<HTMLElement | null>(null);
  const focusInvalid = useRef<ProfileField | null>(null);
  const dirty = profileIsDirty(state.values);

  useEffect(() => {
    const field = focusInvalid.current;
    if (!field) return;
    focusInvalid.current = null;
    (field === "displayName" ? displayName : field === "email" ? email : organization).current?.focus();
  }, [state.errors]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!hydrated || !dirty) return;
    const emailHasTypeMismatch = email.current?.validity.typeMismatch ?? false;
    const errors = validateProfile(state.values, emailHasTypeMismatch);
    focusInvalid.current = (["displayName", "email", "organization"] as ProfileField[]).find((field) => errors[field]) ?? null;
    dispatch({ type: "submit", emailHasTypeMismatch });
    if (!Object.keys(errors).length) toast.notify({ tone: "info", message: PROFILE_UNAVAILABLE });
  }

  return (
    <>
      <Card>
        <CardHeader title="Profile" description="A local draft for previewing the profile form." action={<Badge>Local draft</Badge>} />
        <form noValidate method="post" aria-label="Profile draft" aria-describedby="profile-availability" onSubmit={submit} className="space-y-6 border-t border-border p-5 sm:p-6">
          <p id="profile-availability" className="max-w-2xl text-sm leading-7 text-muted">These fictional demo values are not a signed-in profile. Edits stay on this page. Profile saving is not connected.</p>
          <fieldset disabled={!hydrated} className="grid min-w-0 gap-6 md:grid-cols-2">
            <legend className="sr-only">Profile details</legend>
            <Input ref={displayName} id="profile-display-name" name="displayName" label="Display name" required maxLength={80} autoComplete="off" value={state.values.displayName} error={state.errors.displayName}
              onChange={(event) => dispatch({ type: "edit", field: "displayName", value: event.currentTarget.value })} onBlur={() => dispatch({ type: "blur", field: "displayName", emailHasTypeMismatch: email.current?.validity.typeMismatch ?? false })} />
            <Input ref={email} id="profile-email" name="email" label="Email address" type="email" required autoCapitalize="none" spellCheck={false} autoComplete="off" value={state.values.email} error={state.errors.email}
              onChange={(event) => dispatch({ type: "edit", field: "email", value: event.currentTarget.value })} onBlur={() => dispatch({ type: "blur", field: "email", emailHasTypeMismatch: email.current?.validity.typeMismatch ?? false })} />
            <div className="md:col-span-2 md:max-w-lg"><Input ref={organization} id="profile-organization" name="organization" label="Organization (optional)" maxLength={120} autoComplete="off" value={state.values.organization} error={state.errors.organization}
              onChange={(event) => dispatch({ type: "edit", field: "organization", value: event.currentTarget.value })} onBlur={() => dispatch({ type: "blur", field: "organization", emailHasTypeMismatch: email.current?.validity.typeMismatch ?? false })} /></div>
          </fieldset>
          <div>{state.feedback && <p className="rounded-lg border border-accent/15 bg-accent-soft p-4 text-sm leading-6 text-accent">{state.feedback}</p>}</div>
          <div className="flex flex-wrap gap-3 border-t border-border pt-5"><Button type="submit" disabled={!hydrated || !dirty} aria-describedby="profile-availability">Save profile</Button><Button ref={resetButton} variant="secondary" disabled={!hydrated || !dirty} onClick={() => { dialogReturnFocus.current = resetButton.current; dispatch({ type: "request-reset" }); }}>Reset local draft</Button></div>
          <noscript><p className="text-sm text-muted">Enable JavaScript to edit this local profile draft.</p></noscript>
        </form>
      </Card>
      <ConfirmationDialog open={state.resetOpen} title="Reset local profile draft?" description="This restores the fictional demo values. Nothing has been saved to an account." confirmLabel="Reset draft" returnFocusRef={dialogReturnFocus}
        onCancel={() => dispatch({ type: "cancel-reset" })} onConfirm={() => { dialogReturnFocus.current = displayName.current; dispatch({ type: "confirm-reset" }); toast.notify({ tone: "info", message: "Local profile draft reset." }); }} />
    </>
  );
}
