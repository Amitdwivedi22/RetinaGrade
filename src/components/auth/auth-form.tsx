"use client";

import Link from "next/link";
import { PASSWORD_MIN, PASSWORD_MAX } from "@/lib/auth/schema";
import { useEffect, useRef, useState, type ComponentProps, type FormEvent } from "react";
import { useHydrated } from "@/components/use-hydrated";
import { AuthFeedback, AuthSubmitButton } from "@/components/auth/auth-feedback";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  resolveAuthSubmission,
  validateAuthValues,
  type AuthErrors,
  type AuthField,
  type AuthMode,
  type AuthSubmissionState,
} from "@/lib/auth-frontend";

function PasswordInput({
  label, ...props
}: Omit<ComponentProps<typeof Input>, "type" | "trailingControl">) {
  const [visible, setVisible] = useState(false);
  return (
    <Input {...props} label={label} type={visible ? "text" : "password"}
      trailingControl={
        <Button variant="ghost" size="sm"
          aria-label={`${visible ? "Hide" : "Show"} ${label.toLowerCase()}`}
          aria-controls={props.id} onClick={() => setVisible(!visible)}>
          {visible ? "Hide" : "Show"}
        </Button>
      } />
  );
}

export function AuthForm({ mode }: { mode: AuthMode }) {
  const displayName = useRef<HTMLInputElement>(null);
  const email = useRef<HTMLInputElement>(null);
  const password = useRef<HTMLInputElement>(null);
  const confirmation = useRef<HTMLInputElement>(null);
  const touched = useRef(new Set<AuthField>());
  const focusInvalid = useRef<AuthField | null>(null);
  const submitting = useRef(false);
  const [errors, setErrors] = useState<AuthErrors>({});
  const [submission, setSubmission] = useState<AuthSubmissionState>({ status: "idle" });
  // Keep the native form inert until its local submit handler is attached.
  const hydrated = useHydrated();
  const pending = submission.status === "pending";
  const fields: AuthField[] = mode === "register" ? ["displayName", "email", "password", "confirmation"] : ["email", "password"];

  useEffect(() => {
    const field = focusInvalid.current;
    if (!field) return;
    focusInvalid.current = null;
    // Error descriptions must be in the DOM before focus announces the field.
    (field === "displayName" ? displayName : field === "email" ? email : field === "password" ? password : confirmation).current?.focus();
  }, [errors]);

  function validate() {
    return validateAuthValues(mode, {
      displayName: displayName.current?.value ?? "",
      email: email.current?.value.trim() ?? "",
      password: password.current?.value ?? "",
      confirmation: confirmation.current?.value ?? "",
    }, email.current?.validity.typeMismatch ?? false);
  }

  function handleBlur(field: AuthField) {
    touched.current.add(field);
    const next = validate();
    setErrors((previous) => ({ ...previous, [field]: next[field] }));
  }

  function handleChange(field: AuthField) {
    setSubmission({ status: "idle" });
    const next = validate();
    setErrors((previous) => {
      const updated = { ...previous };
      if (touched.current.has(field)) updated[field] = next[field];
      if (field === "password" && touched.current.has("confirmation")) updated.confirmation = next.confirmation;
      return updated;
    });
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!hydrated || submitting.current) return;
    const next = validate();
    setErrors(next);
    fields.forEach((field) => touched.current.add(field));
    const invalid = fields.find((field) => next[field]);
    if (invalid) {
      setSubmission({ status: "idle" });
      focusInvalid.current = invalid;
      return;
    }

    submitting.current = true;
    setSubmission({ status: "pending" });
    try {
      const result = await resolveAuthSubmission(mode, {
        displayName: displayName.current?.value ?? "", email: email.current?.value ?? "",
        password: password.current?.value ?? "", confirmation: confirmation.current?.value ?? "",
      });
      if (result.status === "success") { window.location.replace("/dashboard"); return; }
      if (result.fieldErrors) {
        focusInvalid.current = fields.find((field) => result.fieldErrors?.[field]) ?? null;
        setErrors(result.fieldErrors);
      }
      setSubmission(result);
    } finally {
      submitting.current = false;
    }
  }

  return (
    <form noValidate method="post" onSubmit={handleSubmit} aria-label={mode === "login" ? "Sign in" : "Create account"}
      aria-describedby="auth-availability" aria-busy={pending} className="mt-7">
      <fieldset disabled={!hydrated || pending} className="min-w-0 space-y-5">
        <legend className="sr-only">{mode === "login" ? "Sign-in details" : "Registration details"}</legend>
        {mode === "register" && <Input ref={displayName} id="auth-display-name" name="displayName" label="Display name" required maxLength={80} autoComplete="name" error={errors.displayName} onBlur={() => handleBlur("displayName")} onChange={() => handleChange("displayName")} />}
        <Input ref={email} id="auth-email" name="email" label="Email address" type="email" autoComplete="email" autoCapitalize="none" spellCheck={false}
          required maxLength={254} error={errors.email} placeholder="you@example.com" onBlur={() => handleBlur("email")} onChange={() => handleChange("email")} />
        <PasswordInput ref={password} id="auth-password" name="password" label="Password" required
          autoComplete={mode === "login" ? "current-password" : "new-password"} minLength={mode === "register" ? PASSWORD_MIN : undefined} maxLength={PASSWORD_MAX}
          hint={mode === "register" ? "Use at least 15 characters. Spaces and passphrases are welcome." : undefined}
          error={errors.password} onBlur={() => handleBlur("password")} onChange={() => handleChange("password")} />
        {mode === "register" && <PasswordInput ref={confirmation} id="auth-confirmation" name="confirmation" label="Confirm password" maxLength={PASSWORD_MAX} autoComplete="new-password" required
          error={errors.confirmation} onBlur={() => handleBlur("confirmation")} onChange={() => handleChange("confirmation")} />}
      </fieldset>
      <div className="mt-5"><AuthFeedback state={submission} /></div>
      <div className="mt-5"><AuthSubmitButton mode={mode} pending={pending} disabled={!hydrated} /></div>
      <noscript><p className="mt-4 text-sm leading-6 text-muted">Enable JavaScript to sign in or create an account.</p></noscript>
      <p className="mt-6 text-center text-sm leading-6 text-muted">
        {mode === "login" ? "New to RetinaGrade? " : "Already have an account? "}
        <Link href={mode === "login" ? "/register" : "/login"} className="inline-flex min-h-11 items-center rounded-md font-medium text-accent underline-offset-4 hover:underline">
          {mode === "login" ? "Create account" : "Sign in"}
        </Link>
      </p>
    </form>
  );
}
