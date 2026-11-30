import { z } from "zod";

export const PASSWORD_MIN = 15;
export const PASSWORD_MAX = 128;
const email = z.string().trim().toLowerCase().max(254).pipe(z.email({ error: "Enter a valid email address." }));
const displayName = z.string().trim().min(1, "Enter a display name.").max(80, "Use no more than 80 characters.");
const newPassword = z.string().min(PASSWORD_MIN, "Use at least 15 characters.").max(PASSWORD_MAX, "Use no more than 128 characters.");
export const registerSchema = z.strictObject({
  displayName,
  email,
  password: newPassword,
});
export const loginSchema = z.strictObject({
  email,
  password: z.string().min(1, "Enter your password.").max(PASSWORD_MAX, "Use no more than 128 characters."),
});
export const profilePatchSchema = z.strictObject({
  displayName: displayName.optional(),
  organization: z.string().trim().max(120, "Use no more than 120 characters.").transform((value) => value || null).nullable().optional(),
}).refine((value) => value.displayName !== undefined || value.organization !== undefined, "Provide a profile update.");

export const changePasswordSchema = z.strictObject({
  currentPassword: z.string().min(1, "Enter your current password.").max(PASSWORD_MAX, "Use no more than 128 characters."),
  newPassword,
}).refine((value) => value.currentPassword !== value.newPassword, { path: ["newPassword"], message: "Choose a different password." });

export type AccountUser = { id: string; email: string; displayName: string; organization: string | null };
