import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { loadSource } from "./load-source.mjs";

const require = createRequire(import.meta.url);
const { createProfileDraft, profileDraftReducer, profileIsDirty, validateProfile, DEMO_PROFILE, PROFILE_UNAVAILABLE } = loadSource("src/lib/profile-draft.ts");
const { createToastStore } = loadSource("src/lib/ui/toasts.ts");
const { lockBodyScroll, beginModalSession } = loadSource("src/lib/ui/modal-session.ts");
const { ToastProvider, ToastViewport } = loadSource("src/components/ui/toast-provider.tsx");
const render = (Component, props = {}) => renderToStaticMarkup(React.createElement(ToastProvider, null, React.createElement(Component, props)));
const edit = (state, field, value) => profileDraftReducer(state, { type: "edit", field, value });

test("profile starts with isolated, explicitly fictional local values", () => {
  const first = createProfileDraft();
  assert.equal(profileIsDirty(first.values), false);
  assert.match(first.values.email, /@example\.com$/);
  first.values.displayName = "Changed locally";
  assert.equal(createProfileDraft().values.displayName, "Demo researcher");
  assert(Object.isFrozen(DEMO_PROFILE));
});

test("profile validation checks required values, native email validity, and length", () => {
  assert.deepEqual(validateProfile({ displayName: "  ", email: " ", organization: "" }, false), { displayName: "Enter a display name.", email: "Enter your email address." });
  assert.deepEqual(validateProfile({ ...DEMO_PROFILE }, true), { email: "Enter a valid email address." });
  assert(validateProfile({ ...DEMO_PROFILE, displayName: "x".repeat(81), organization: "x".repeat(121) }, false).organization);
  assert.deepEqual(validateProfile({ ...DEMO_PROFILE, organization: "" }, false), {});
});

test("profile submit reports unavailable saving and never creates a saved state", () => {
  let state = edit(createProfileDraft(), "displayName", "Local draft");
  state = profileDraftReducer(state, { type: "submit", emailHasTypeMismatch: false });
  assert.equal(state.feedback, PROFILE_UNAVAILABLE);
  assert.equal(profileIsDirty(state.values), true);
  assert(!("saved" in state));
  state = edit(state, "email", "invalid");
  assert.equal(state.feedback, null);
  state = profileDraftReducer(state, { type: "submit", emailHasTypeMismatch: true });
  assert.equal(state.feedback, null);
  assert(state.errors.email);
});

test("canceling reset preserves edits and confirmation restores only demo defaults", () => {
  const edited = edit(createProfileDraft(), "organization", "A local organization");
  assert.equal(profileDraftReducer(edited, { type: "confirm-reset" }), edited);
  let state = profileDraftReducer(edited, { type: "request-reset" });
  assert.equal(state.resetOpen, true);
  state = profileDraftReducer(state, { type: "cancel-reset" });
  assert.equal(state.values.organization, "A local organization");
  assert.equal(state.resetOpen, false);
  state = profileDraftReducer(state, { type: "request-reset" });
  state = profileDraftReducer(state, { type: "confirm-reset" });
  assert.deepEqual(state, createProfileDraft());
  assert.equal(profileDraftReducer(state, { type: "request-reset" }).resetOpen, false);
});

test("toast store deduplicates, limits the queue, and uses explicit dismissal", () => {
  const store = createToastStore();
  let changes = 0;
  const unsubscribe = store.subscribe(() => changes++);
  const first = store.notify({ tone: "info", message: PROFILE_UNAVAILABLE });
  assert.equal(store.notify({ tone: "info", message: PROFILE_UNAVAILABLE }), first);
  assert.equal(changes, 1);
  for (let index = 0; index < 3; index++) store.notify({ tone: "info", message: `Local message ${index}` });
  assert.equal(store.getSnapshot().length, 3);
  assert(!store.getSnapshot().some(({ id }) => id === first));
  const id = store.getSnapshot()[0].id;
  store.dismiss(id);
  assert.equal(store.getSnapshot().length, 2);
  unsubscribe();
  const before = changes;
  store.dismiss(store.getSnapshot()[0].id);
  assert.equal(changes, before);
  assert.equal(store.getServerSnapshot().length, 0);
});

test("toast presentation announces information/errors and exposes dismiss buttons", () => {
  let dismissed = null;
  const items = [{ id: 7, tone: "info", message: PROFILE_UNAVAILABLE }, { id: 8, tone: "error", message: "A view is unavailable." }];
  const tree = ToastViewport({ items, dismiss: (id) => { dismissed = id; } });
  const html = renderToStaticMarkup(tree);
  assert(html.includes('role="status"'));
  assert(html.includes('role="alert"'));
  assert(html.includes('aria-label="Dismiss notification"'));
  tree.props.children[0].props.children[1].props.onClick({ currentTarget: { ownerDocument: { activeElement: null } } });
  assert.equal(dismissed, 7);
});

test("dismissing a focused toast moves focus to a remaining notification or main content", () => {
  const calls = [];
  const next = { focus: (options) => calls.push(["next", options]) };
  const previous = { focus: (options) => calls.push(["previous", options]) };
  const main = { focus: (options) => calls.push(["main", options]) };
  const item = {
    nextElementSibling: { querySelector: () => next },
    previousElementSibling: { querySelector: () => previous },
  };
  const document = { activeElement: null, getElementById: (id) => id === "main-content" ? main : null };
  const button = { ownerDocument: document, closest: () => item };
  document.activeElement = button;
  const tree = ToastViewport({ items: [{ id: 7, tone: "info", message: "Local draft reset." }], dismiss: (id) => calls.push(["dismiss", id]) });
  const dismiss = tree.props.children[0].props.children[1].props.onClick;
  dismiss({ currentTarget: button });
  item.nextElementSibling = null;
  dismiss({ currentTarget: button });
  item.previousElementSibling = null;
  dismiss({ currentTarget: button });
  assert.deepEqual(calls, [
    ["next", { preventScroll: true }], ["dismiss", 7],
    ["previous", { preventScroll: true }], ["dismiss", 7],
    ["main", { preventScroll: true }], ["dismiss", 7],
  ]);
});

function modalHarness() {
  const calls = [];
  const body = { style: { overflow: "auto" } };
  const target = { isConnected: true, getClientRects: () => [{}], focus: () => calls.push("return-focus") };
  const cancel = { focus: () => calls.push("cancel-focus") };
  const dialog = { ownerDocument: { body, activeElement: target }, open: false,
    showModal() { this.open = true; calls.push("show-modal"); }, close() { this.open = false; calls.push("close"); } };
  return { calls, body, target, cancel, dialog };
}

test("modal sessions initially focus Cancel, lock scroll, and restore focus on cleanup", () => {
  const h = modalHarness();
  const finish = beginModalSession(h.dialog, h.cancel, () => null);
  assert.deepEqual(h.calls, ["show-modal", "cancel-focus"]);
  assert.equal(h.body.style.overflow, "hidden");
  finish();
  assert.deepEqual(h.calls, ["show-modal", "cancel-focus", "close", "return-focus"]);
  assert.equal(h.body.style.overflow, "auto");
});

test("modal return focus can target Choose image after the old control is removed", () => {
  const h = modalHarness();
  let focused = false;
  const choose = { isConnected: true, getClientRects: () => [{}], focus: () => { focused = true; } };
  const finish = beginModalSession(h.dialog, h.cancel, () => choose);
  h.target.isConnected = false;
  finish();
  assert(focused);
  assert(!h.calls.includes("return-focus"));
});

test("modal cancellation returns to its opener and a missing preferred target falls back safely", () => {
  for (const preferred of [null, { isConnected: false }, { isConnected: true, getClientRects: () => [] }]) {
    const h = modalHarness();
    const finish = beginModalSession(h.dialog, h.cancel, () => preferred);
    finish();
    assert.equal(h.calls.at(-1), "return-focus");
  }
});

test("nested scroll locks restore the original value once and failed opens clean up", () => {
  const h = modalHarness();
  const first = lockBodyScroll(h.body);
  const second = lockBodyScroll(h.body);
  first(); first();
  assert.equal(h.body.style.overflow, "hidden");
  second();
  assert.equal(h.body.style.overflow, "auto");
  h.dialog.showModal = () => { throw new Error("open failed"); };
  assert.throws(() => beginModalSession(h.dialog, h.cancel, () => null), /open failed/);
  assert.equal(h.body.style.overflow, "auto");
});

test("confirmation markup has linked labels and a safe Cancel action", () => {
  const { ConfirmationDialog } = loadSource("src/components/ui/confirmation-dialog.tsx");
  const html = render(ConfirmationDialog, { open: false, title: "Remove local preview?", description: "Nothing was uploaded.", confirmLabel: "Remove image", onCancel() {}, onConfirm() {} });
  assert(html.includes("<dialog"));
  assert(html.includes('aria-labelledby="'));
  assert(html.includes('aria-describedby="'));
  assert(html.indexOf(">Cancel<") < html.indexOf(">Remove image<"));
  assert(!html.includes('open=""'));
});

test("Settings has a labeled, inert-before-hydration profile form with no save success", () => {
  const Page = loadSource("src/app/(demo)/demo/settings/page.tsx").default;
  const html = render(Page);
  for (const id of ["profile-display-name", "profile-email", "profile-organization"]) {
    assert(html.includes(`for="${id}"`));
    assert(html.includes(`id="${id}"`));
  }
  assert(html.includes('<fieldset disabled=""'));
  assert(html.includes('aria-describedby="profile-availability"'));
  assert(html.includes("Profile saving is not connected."));
  assert(!/successfully saved|profile saved/i.test(html));
});

test("Model Information explicitly states connection and evaluation limits", () => {
  const Page = loadSource("src/app/(demo)/demo/model-information/page.tsx").default;
  const html = render(Page);
  for (const text of ["Model not connected", "Model version", "Evaluation results", "Not available", "Clinical confirmation required", "fictional"]) assert(html.includes(text), text);
  assert(html.includes('href="/demo/analyses/DEMO-AN-003"'));
});

test("not-found and error screens share semantic feedback and never expose raw errors", () => {
  const RootNotFound = loadSource("src/app/not-found.tsx").default;
  const root = render(RootNotFound);
  assert.equal((root.match(/<main\b/g) ?? []).length, 1);
  assert.equal((root.match(/<h1\b/g) ?? []).length, 1);
  assert(root.includes("Page not found"));
  for (const file of ["src/app/error.tsx", "src/app/(public)/error.tsx", "src/app/(auth)/error.tsx", "src/app/(workspace)/error.tsx"]) {
    const ErrorView = loadSource(file).default;
    const html = render(ErrorView, { retry() {}, error: new Error("private diagnostics") });
    assert(html.includes('role="alert"'));
    assert(html.includes("Retry"));
    assert(!html.includes("private diagnostics"));
  }
  const { ErrorFeedback } = loadSource("src/components/feedback/error-feedback.tsx");
  let retried = false;
  ErrorFeedback({ retry: () => { retried = true; } }).props.actions.props.children[0].props.onClick();
  assert(retried);
});

test("global error is a complete, provider-independent document", () => {
  const GlobalError = loadSource("src/app/global-error.tsx").default;
  const html = renderToStaticMarkup(React.createElement(GlobalError, { retry() {}, error: "private diagnostics" }));
  assert(html.includes('<html lang="en">'));
  assert(html.includes("<body>"));
  assert(html.includes("Application unavailable | RetinaGrade"));
  assert.equal((html.match(/<main\b/g) ?? []).length, 1);
  assert(html.includes('href="/"'));
  assert(!html.includes("private diagnostics"));
});

async function settleServerElements(node) {
  if (Array.isArray(node)) return Promise.all(node.map(async (child, index) => {
    const resolved = await settleServerElements(child);
    // Static JSX becomes a runtime array in this audit helper, so supply keys
    // for those newly materialized children rather than producing false warnings.
    return React.isValidElement(resolved) && resolved.key === null ? React.cloneElement(resolved, { key: `audit-${index}` }) : resolved;
  }));
  if (!React.isValidElement(node)) return node;
  if (typeof node.type === "function" && node.type.constructor.name === "AsyncFunction") return settleServerElements(await node.type(node.props));
  if (node.props.children === undefined) return node;
  return React.cloneElement(node, { children: await settleServerElements(node.props.children) });
}

test("every page and demo detail has valid navigation, unique IDs, and associated labels", async () => {
  const { PathnameContext } = require("next/dist/shared/lib/hooks-client-context.shared-runtime");
  const { PublicShell } = loadSource("src/components/public-shell.tsx");
  const { ApplicationShell } = loadSource("src/components/application-shell.tsx");
  const AuthLayout = loadSource("src/app/(auth)/layout.tsx").default;
  const { DEMO_ANALYSES } = loadSource("src/lib/analyses/fixtures.ts");
  const files = fs.readdirSync("src/app", { recursive: true }).filter((file) => file.endsWith("page.tsx"));
  const pages = [];
  for (const file of files) {
    const route = "/" + path.dirname(file).split(path.sep).filter((part) => !part.startsWith("(") && part !== ".").join("/");
    if (file.startsWith("(workspace)") || ["/sign-in", "/create-account", "/demo"].includes(route)) continue;
    if (route === "/demo/analyses/[id]") DEMO_ANALYSES.forEach(({ id }) => pages.push({ route: `/demo/analyses/${id}`, file, props: { params: Promise.resolve({ id }) } }));
    else pages.push({ route, file, props: { searchParams: Promise.resolve({}) } });
  }
  const rendered = new Map();
  for (const page of pages) {
    const Page = loadSource(path.resolve("src/app", page.file)).default;
    const content = await settleServerElements(Page(page.props));
    const shell = page.file.startsWith("(auth)") ? AuthLayout : page.file.startsWith("(public)") ? PublicShell : ApplicationShell;
    const html = renderToStaticMarkup(React.createElement(ToastProvider, null, React.createElement(PathnameContext.Provider, { value: page.route }, React.createElement(shell, { demo: page.file.startsWith("(demo)") }, content))));
    rendered.set(page.route, html);
    assert.equal((html.match(/<main\b/g) ?? []).length, 1, page.route + ": main landmark");
    assert.equal((html.match(/<h1\b/g) ?? []).length, 1, page.route + ": primary heading");
    const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map(([, id]) => id);
    assert.equal(new Set(ids).size, ids.length, page.route + ": duplicate ID");
    for (const [, target] of html.matchAll(/\sfor="([^"]+)"/g)) assert(ids.includes(target), page.route + ": missing label target " + target);
    for (const [, attribute, targets] of html.matchAll(/(aria-describedby|aria-labelledby|aria-controls)="([^"]+)"/g)) {
      for (const target of targets.split(" ")) assert(ids.includes(target), page.route + ": missing " + attribute + " target " + target);
    }
    for (const [tag] of html.matchAll(/<(?:input|select|textarea)\b[^>]*>/g)) {
      const id = tag.match(/\sid="([^"]+)"/)?.[1];
      assert(/aria-label(?:ledby)?="[^"]+"/.test(tag) || (id && html.includes(`for="${id}"`)), page.route + ": unlabeled control " + tag);
    }
  }
  for (const [route, html] of rendered) {
    for (const [, href] of html.matchAll(/href="([^"]+)"/g)) {
      const url = new URL(href.replaceAll("&amp;", "&"), "http://retinagrade.local" + route);
      if (url.origin !== "http://retinagrade.local") continue;
      assert(rendered.has(url.pathname), route + ": missing route " + href);
      if (url.hash) assert(rendered.get(url.pathname).includes(`id="${url.hash.slice(1)}"`), route + ": missing anchor " + href);
    }
  }
  assert.equal(rendered.size, 32);
});
