import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { loadSource } from "./load-source.mjs";

const { validateAuthValues, resolveAuthSubmission } = loadSource("src/lib/auth-frontend.ts");
const valid = { displayName: "Researcher", email: "researcher@example.com", password: "research example", confirmation: "research example" };

test("required login fields and native email validity are respected", () => {
  assert.deepEqual(validateAuthValues("login", { email: "   ", password: "", confirmation: "" }, false), {
    email: "Enter your email address.", password: "Enter your password.",
  });
  assert.deepEqual(validateAuthValues("login", valid, true), { email: "Enter a valid email address." });
  assert.deepEqual(validateAuthValues("login", { ...valid, email: "  researcher@example.com  ", password: "x", confirmation: "" }, false), {});
});

test("registration enforces fifteen characters and exact confirmation", () => {
  assert.deepEqual(validateAuthValues("register", { ...valid, password: "1234567", confirmation: "" }, false), {
    password: "Use at least 15 characters.", confirmation: "Confirm your password.",
  });
  assert.deepEqual(validateAuthValues("register", { ...valid, password: "123456789012345", confirmation: "123456789012345" }, false), {});
  assert.deepEqual(validateAuthValues("register", { ...valid, confirmation: "different password" }, false), { confirmation: "Passwords must match." });
});

test("password whitespace is preserved and corrected fields become valid", () => {
  const password = "  research example  ";
  assert.deepEqual(validateAuthValues("register", { ...valid, password }, false), { confirmation: "Passwords must match." });
  assert.deepEqual(validateAuthValues("register", { ...valid, password, confirmation: password }, false), {});
  assert.deepEqual(validateAuthValues("register", valid, false), {});
});

test("submissions call the matching account endpoint and omit confirmation", async () => {
  const user = { id: "test", email: valid.email, displayName: "Researcher", organization: null };
  for (const mode of ["register", "login"]) {
    let sent;
    const result = await resolveAuthSubmission(mode, valid, async (url, method, values) => { sent = { url, method, values }; return { user }; });
    assert.equal(sent.url, `/api/auth/${mode}`);
    assert.equal(sent.method, "POST");
    assert.equal(sent.values.password, valid.password);
    assert(!("confirmation" in sent.values));
    assert.equal("displayName" in sent.values, mode === "register");
    assert.deepEqual(result, { status: "success", user });
  }
});

test("submission stays unresolved while the actual request is pending", async () => {
  let finish;
  let settled = false;
  const controlled = new Promise((resolve) => { finish = resolve; });
  const submission = resolveAuthSubmission("login", valid, () => controlled).then((result) => { settled = true; return result; });
  await Promise.resolve();
  assert.equal(settled, false);
  finish({ user: { id: "test", email: valid.email, displayName: "Researcher", organization: null } });
  assert.equal((await submission).status, "success");
});

test("rejected integrations produce safe form-level errors", async () => {
  const result = await resolveAuthSubmission("login", valid, () => Promise.reject(new Error("private diagnostic")));
  assert.equal(result.status, "error");
  assert.equal(result.message, "Unable to continue. Please try again later.");
  assert(!result.message.includes("private diagnostic"));
});

test("pending and error presentation expose accessible feedback", () => {
  const { AuthFeedback, AuthSubmitButton } = loadSource("src/components/auth/auth-feedback.tsx");
  const button = renderToStaticMarkup(React.createElement(AuthSubmitButton, { mode: "register", pending: true, disabled: false }));
  assert.match(button, /type="submit"/);
  assert.match(button, /disabled=""/);
  assert.match(button, /Please wait/);
  const pending = renderToStaticMarkup(React.createElement(AuthFeedback, { state: { status: "pending" } }));
  assert.match(pending, /aria-live="polite"/);
  assert.match(pending, /Submitting your request/);
  const error = renderToStaticMarkup(React.createElement(AuthFeedback, { state: { status: "error", message: "Service unavailable." } }));
  assert.match(error, /role="alert"/);
  assert.match(error, /Service unavailable/);
});

for (const [route, fieldCount] of [["login", 2], ["register", 4]]) {
  test(`${route} has labeled fields, password controls, and separate demo access`, () => {
    const Layout = loadSource("src/app/(auth)/layout.tsx").default;
    const Page = loadSource(`src/app/(auth)/${route}/page.tsx`).default;
    const html = renderToStaticMarkup(React.createElement(Layout, null, React.createElement(Page)));
    assert.equal((html.match(/<main\b/g) || []).length, 1);
    assert.equal((html.match(/<h1\b/g) || []).length, 1);
    assert.equal((html.match(/<input\b/g) || []).length, fieldCount);
    assert.match(html, /<fieldset disabled=""/); // Inert before hydration.
    assert.match(html, /<form[^>]*method="post"/);
    assert.match(html, /aria-busy="false"/);
    assert.match(html, /type="email"/);
    assert.match(html, /autoComplete="email"/);
    assert.match(html, new RegExp(`autoComplete="${route === "login" ? "current-password" : "new-password"}"`));
    const fields = route === "login" ? ["email", "password"] : ["email", "password", "confirmation"];
    for (const field of fields) {
      assert(html.includes(`for="auth-${field}"`));
      assert(html.includes(`id="auth-${field}"`));
      if (field !== "email") {
        assert(html.includes(`aria-controls="auth-${field}"`));
        const label = field === "confirmation" ? "confirm password" : "password";
        assert(html.includes(`aria-label="Show ${label}"`));
      }
    }
    assert(html.includes(`href="/${route === "login" ? "register" : "login"}"`));
    assert(html.includes('href="/demo/dashboard"'));
    assert(html.includes("Explore demo"));
    if (route === "register") assert(html.includes('for="auth-display-name"'));
    assert(html.includes('id="auth-availability"'));
    assert(html.includes('aria-describedby="auth-availability"'));
    assert(html.includes("Your account is separate from the public demo."));
    assert(!/forgot|reset password/i.test(html));
  });
}

test("Input connects hint and error text without dropping caller descriptions", () => {
  const { Input } = loadSource("src/components/ui/input.tsx");
  const html = renderToStaticMarkup(React.createElement(Input, {
    id: "example", label: "Example", hint: "Helpful hint", error: "Required field", "aria-describedby": "context",
  }));
  assert.match(html, /aria-invalid="true"/);
  assert.match(html, /aria-describedby="context example-hint example-error"/);
  assert.match(html, /id="example-error"/);
  assert.match(html, /for="example"/);
});

test("account profile presents real values with read-only email and no premature saved feedback", () => {
  const { ProfileForm } = loadSource("src/components/settings/profile-form.tsx");
  const { ToastProvider } = loadSource("src/components/ui/toast-provider.tsx");
  const require = createRequire(import.meta.url);
  const { AppRouterContext } = require("next/dist/shared/lib/app-router-context.shared-runtime");
  const html = renderToStaticMarkup(React.createElement(AppRouterContext.Provider, { value: { refresh() {} } }, React.createElement(ToastProvider, null, React.createElement(ProfileForm, {
    user: { id: "account", email: "account@example.com", displayName: "Real account name", organization: "Lab" },
  }))));
  assert(html.includes("Real account name"));
  assert(html.includes('value="account@example.com"'));
  assert(/<input[^>]*readOnly[^>]*id="profile-email"/i.test(html));
  for (const id of ["profile-display-name", "profile-email", "profile-organization"]) assert(html.includes(`for="${id}"`));
  assert(html.includes('<fieldset disabled=""'));
  assert(!html.includes("Profile saved."));
  assert(!html.includes("Demo researcher"));
});

test("account requests use same-origin cookies and CSRF headers, and preserve safe errors", async () => {
  const { mutateAccount, AccountRequestError } = loadSource("src/lib/auth/client.ts");
  const original = globalThis.fetch;
  const user = { id: "account", email: "account@example.com", displayName: "Researcher", organization: null };
  try {
    let request;
    globalThis.fetch = async (url, options) => { request = { url, options }; return Response.json({ user }); };
    assert.deepEqual(await mutateAccount("/api/auth/login", "POST", { email: user.email, password: "test-only-passphrase" }), { user });
    assert.equal(request.options.credentials, "same-origin");
    assert.equal(request.options.headers["X-CSRF-Protection"], "1");
    assert.equal(request.options.headers["Content-Type"], "application/json");
    assert.equal(request.options.cache, "no-store");
    globalThis.fetch = async () => Response.json({ error: { message: "Sign in again.", fieldErrors: { displayName: "Required." } } }, { status: 401 });
    await assert.rejects(mutateAccount("/api/account/profile", "PATCH", {}), (error) => error instanceof AccountRequestError && error.status === 401 && error.fieldErrors.displayName === "Required.");
    globalThis.fetch = async () => new Response(null, { status: 204 });
    assert.equal(await mutateAccount("/api/auth/logout", "POST", {}), null);
    globalThis.fetch = async () => { throw new Error("private transport details"); };
    await assert.rejects(mutateAccount("/api/auth/login", "POST", {}), (error) => !error.message.includes("private transport details") && error.message.includes("Could not confirm"));
  } finally { globalThis.fetch = original; }
});

test("old account URLs redirect to the new forms", () => {
  const require = createRequire(import.meta.url);
  const { isRedirectError } = require("next/dist/client/components/redirect-error");
  const { getURLFromRedirectError } = require("next/dist/client/components/redirect");
  for (const [oldRoute, target] of [["sign-in", "/login"], ["create-account", "/register"]]) {
    const Page = loadSource(`src/app/(public)/${oldRoute}/page.tsx`).default;
    assert.throws(() => Page(), (error) => isRedirectError(error) && getURLFromRedirectError(error) === target);
  }
});
