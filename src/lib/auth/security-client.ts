import { changePasswordSchema } from "./schema";
import { mutateAccount } from "./client";

export type PasswordChangeValues = { currentPassword: string; newPassword: string; confirmation: string };
export type PasswordChangeErrors = Partial<Record<keyof PasswordChangeValues, string>>;

export function validatePasswordChange(values: PasswordChangeValues): PasswordChangeErrors {
  const parsed = changePasswordSchema.safeParse({ currentPassword: values.currentPassword, newPassword: values.newPassword });
  const errors: PasswordChangeErrors = {};
  if (!parsed.success) for (const issue of parsed.error.issues) {
    const field = issue.path[0];
    if ((field === "currentPassword" || field === "newPassword") && !errors[field]) errors[field] = issue.message;
  }
  if (!values.confirmation) errors.confirmation = "Confirm your new password.";
  else if (values.newPassword !== values.confirmation) errors.confirmation = "Passwords must match.";
  return errors;
}

export async function changeAccountPassword(values: PasswordChangeValues, submit = mutateAccount) {
  const errors = validatePasswordChange(values);
  if (Object.keys(errors).length) return { errors };
  const result = await submit("/api/auth/change-password", "POST", { currentPassword: values.currentPassword, newPassword: values.newPassword });
  if (!result) throw new Error("Password change could not be confirmed. Reload to verify your account.");
  return { user: result.user };
}

export const logoutEverywhere = (submit = mutateAccount) => submit("/api/auth/logout-all", "POST", {});
