import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { loadSource } from "./load-source.mjs";

const { validatePasswordChange, changeAccountPassword, logoutEverywhere } = loadSource("src/lib/auth/security-client.ts");
const values = { currentPassword: "original research passphrase", newPassword: "  changed research passphrase  ", confirmation: "  changed research passphrase  " };

test("password change validation enforces bounds, different passwords and exact confirmation", async () => {
  assert.deepEqual(validatePasswordChange(values), {});
  for (const [patch, field] of [[{ currentPassword: "" }, "currentPassword"], [{ currentPassword: "x".repeat(129) }, "currentPassword"], [{ newPassword: "short" }, "newPassword"], [{ newPassword: "x".repeat(129) }, "newPassword"], [{ newPassword: values.currentPassword, confirmation: values.currentPassword }, "newPassword"], [{ confirmation: values.newPassword.trim() }, "confirmation"], [{ confirmation: "" }, "confirmation"]]) {
    assert(validatePasswordChange({ ...values, ...patch })[field]);
  }
  let sent = false;
  const invalid = await changeAccountPassword({ ...values, confirmation: "wrong" }, async () => { sent = true; });
  assert(invalid.errors.confirmation); assert.equal(sent, false);
});

test("security mutations use existing cookie adapter, omit confirmation, and do not fabricate success", async () => {
  const user = { id: "safe", email: "safe@example.invalid", displayName: "Account", organization: null };
  const calls = [];
  const submit = async (...args) => { calls.push(args); return args[0].endsWith("logout-all") ? null : { user }; };
  assert.deepEqual(await changeAccountPassword(values, submit), { user });
  assert.deepEqual(calls[0], ["/api/auth/change-password", "POST", { currentPassword: values.currentPassword, newPassword: values.newPassword }]);
  assert.equal(await logoutEverywhere(submit), null);
  assert.deepEqual(calls[1], ["/api/auth/logout-all", "POST", {}]);
  await assert.rejects(changeAccountPassword(values, async () => null), /could not be confirmed/);
  await assert.rejects(logoutEverywhere(async () => { throw new Error("unavailable"); }), /unavailable/);
});

test("new password fields retain safe server feedback and request correlation", async () => {
  const { mutateAccount, AccountRequestError } = loadSource("src/lib/auth/client.ts");
  const original = globalThis.fetch;
  try {
    globalThis.fetch = async () => Response.json({ error: { message: "Check the form.", fieldErrors: { currentPassword: "Required.", newPassword: "Too short.", passwordHash: "must never be accepted" }, requestId: "37f79c01-608a-4e7f-8781-9f5df2bb3142" } }, { status: 400 });
    await assert.rejects(mutateAccount("/api/auth/change-password", "POST", {}), (error) => error instanceof AccountRequestError && error.fieldErrors.currentPassword === "Required." && error.fieldErrors.newPassword === "Too short." && !error.fieldErrors.passwordHash && Boolean(error.requestId));
  } finally { globalThis.fetch = original; }
});

test("settings security form has labeled password inputs and is inert until hydration", () => {
  const { SecuritySettings } = loadSource("src/components/settings/security-settings.tsx");
  const html = renderToStaticMarkup(React.createElement(SecuritySettings));
  assert(html.includes('aria-label="Change password"'));
  for (const id of ["security-current-password", "security-new-password", "security-confirmation"]) {
    assert(html.includes(`for="${id}"`)); assert(html.includes(`id="${id}"`));
  }
  assert(html.includes('autoComplete="current-password"')); assert(html.includes('autoComplete="new-password"'));
  assert(/<fieldset[^>]*disabled/.test(html)); assert(/type="submit"[^>]*disabled/.test(html));
  assert(html.includes("Sign out everywhere")); assert(!html.includes("Password changed."));
  assert(!html.includes("original research passphrase"));
});
