import { registerSchema, loginSchema, type AccountUser } from "./auth/schema";
import { AccountRequestError, mutateAccount } from "./auth/client";
export type AuthMode = "login" | "register";
export type AuthField = "displayName" | "email" | "password" | "confirmation";
export type AuthValues = { displayName?: string; email: string; password: string; confirmation: string };
export type AuthErrors = Partial<Record<AuthField, string>>;
export type AuthOutcome = { status: "success"; user: AccountUser } | { status: "error"; message: string; fieldErrors?: AuthErrors };
export type AuthSubmissionState = { status: "idle" } | { status: "pending" } | AuthOutcome;

export function validateAuthValues(mode: AuthMode, values: AuthValues, emailHasTypeMismatch: boolean): AuthErrors {
  const input = mode === "register" ? { displayName: values.displayName ?? "", email: values.email, password: values.password } : { email: values.email, password: values.password };
  const result = (mode === "register" ? registerSchema : loginSchema).safeParse(input);
  const errors: AuthErrors = {};
  if (!result.success) for (const issue of result.error.issues) {
    const field = issue.path[0] as AuthField;
    if (!errors[field]) errors[field] = issue.message;
  }
  if (!values.email.trim()) errors.email = "Enter your email address.";
  else if (emailHasTypeMismatch) errors.email = "Enter a valid email address.";
  if (!values.password) errors.password = "Enter your password.";
  if (mode === "register") {
    if (!values.confirmation) errors.confirmation = "Confirm your password.";
    else if (values.password !== values.confirmation) errors.confirmation = "Passwords must match.";
  }
  return errors;
}

export async function resolveAuthSubmission(mode: AuthMode, values: AuthValues, submit = mutateAccount): Promise<AuthOutcome> {
  try {
    const input = mode === "register" ? { displayName: values.displayName, email: values.email, password: values.password } : { email: values.email, password: values.password };
    const response = await submit(`/api/auth/${mode}`, "POST", input);
    if (!response) throw new Error("Missing account response");
    return { status: "success", user: response.user };
  } catch (error) {
    return error instanceof AccountRequestError ? { status: "error", message: error.message, fieldErrors: error.fieldErrors } : { status: "error", message: "Unable to continue. Please try again later." };
  }
}
