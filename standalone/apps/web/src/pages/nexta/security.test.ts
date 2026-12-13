// Regression guard for the shipped sign-in screen (PR #1 security audit).
//
// The SPA entry used to render a "pick a seeded account" picker with the demo password inlined and a
// one-click CEO login: anyone who loaded the app was one tap from the CEO account, and the credential sat in
// the JS bundle. Keep the login screen credential-free.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");
const login = read("../../DevLogin.tsx");
const app = read("../../App.tsx");

test("the login screen does not ship a demo password or seeded accounts", () => {
  assert.doesNotMatch(login, /Nexta@123/);
  assert.doesNotMatch(login, /DEMO_PASSWORD|DEMO_PASS/);
  assert.doesNotMatch(login, /"ceo"/);
  assert.doesNotMatch(login, /intern_a1|manager1|hr1/);
});

test("the login screen asks for credentials instead of signing anyone in on click", () => {
  assert.match(login, /type="password"/);
  assert.match(login, /name="username"/);
  assert.match(login, /JSON\.stringify\(\{ username: username\.trim\(\), password \}\)/);
  assert.match(login, /\/api\/auth\/login/);
  assert.doesNotMatch(login, /onClick=\{\(\) => signIn/);
});

test("the production entry routes /login and the catch-all to that screen", () => {
  assert.match(app, /path="\/login" component=\{DevLogin\}/);
  assert.match(app, /<Route component=\{DevLogin\} \/>/);
});
