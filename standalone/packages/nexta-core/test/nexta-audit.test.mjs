import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_LIMITS,
  canEditPerson,
  leadPoints,
  normalizeLeadImport,
  normalizePhone,
  pointsFor,
  resolveLimits,
} from "../src/index.mjs";

/**
 * Backend-audit wave: the rules the API used to hard-code (or ignore) now live
 * here, so the routers cannot drift from the SPA again.
 */

test("limits: settings row overrides the defaults, junk falls back", () => {
  assert.deepEqual(resolveLimits(null), { ...DEFAULT_LIMITS });
  assert.deepEqual(resolveLimits(undefined), { ...DEFAULT_LIMITS });
  const raised = resolveLimits({ maxInternsPerManager: 8, dailyMsgTarget: 45, defaultTargetPoints: 40 });
  assert.deepEqual(raised, { maxInternsPerManager: 8, dailyMsgTarget: 45, defaultTargetPoints: 40 });
  // zero, negative and fractional values are not limits
  assert.equal(resolveLimits({ maxInternsPerManager: 0 }).maxInternsPerManager, DEFAULT_LIMITS.maxInternsPerManager);
  assert.equal(resolveLimits({ dailyMsgTarget: -3 }).dailyMsgTarget, DEFAULT_LIMITS.dailyMsgTarget);
  assert.equal(resolveLimits({ defaultTargetPoints: 12.5 }).defaultTargetPoints, DEFAULT_LIMITS.defaultTargetPoints);
  // the column caps
  assert.equal(resolveLimits({ maxInternsPerManager: 999 }).maxInternsPerManager, 50);
});

test("person edits follow user:update then the creatable-role ladder", () => {
  assert.equal(canEditPerson("hr", "intern"), true);
  assert.equal(canEditPerson("hr", "manager"), true);
  assert.equal(canEditPerson("hr", "ceo"), false);
  assert.equal(canEditPerson("cio", "it_intern"), true);
  assert.equal(canEditPerson("cio", "manager"), false);
  assert.equal(canEditPerson("ceo", "manager"), true);
  // managers can run their team but cannot hold the people directory pen
  assert.equal(canEditPerson("manager", "intern"), false);
  assert.equal(canEditPerson("intern", "intern"), false);
  // an unknown role is never editable
  assert.equal(canEditPerson("ceo", "wizard"), false);
});

test("lead points: one formula, 6-month sale bonus included", () => {
  assert.equal(leadPoints({ status: "sold", plan: "1m" }), 5);
  assert.equal(leadPoints({ status: "sold", plan: "6m" }), 7);
  assert.equal(leadPoints({ status: "messaged" }), 1);
  assert.equal(leadPoints({ status: "spam" }), -4);
  assert.equal(leadPoints({ status: "not_a_stage" }), 0);
  assert.equal(pointsFor([
    { status: "messaged" },
    { status: "sold", plan: "6m" },
    { status: "no_reply" },
  ]), 1 + 7 - 2);
  assert.equal(pointsFor([]), 0);
});

test("phone normalisation gives one Bangladeshi shape", () => {
  assert.equal(normalizePhone("+880 1712-345678"), "01712345678");
  assert.equal(normalizePhone("008801712345678"), "01712345678");
  assert.equal(normalizePhone("01712345678"), "01712345678");
  assert.equal(normalizePhone(""), "");
  assert.equal(normalizePhone(null), "");
  assert.equal(normalizePhone("123"), "");
});

test("lead import: rejects with a reason, de-dupes file and workspace", () => {
  const { valid, rejected, truncated } = normalizeLeadImport(
    [
      { name: "Karim Rahman", phone: "+8801712000001", company: "Bhai Ltd" },
      { name: "Sadia Akter", phone: "01712000002" },
      { name: "Karim Again", phone: "01712000001" }, // duplicate inside the file
      { name: "Known Lead", phone: "01712000003" }, // already in the workspace
      { name: "A", phone: "01712000004" }, // name too short
      { name: "No Phone" }, // no phone
      null,
    ],
    { existingPhones: ["01712000003"] },
  );
  assert.equal(valid.length, 2);
  assert.deepEqual(valid[0], { name: "Karim Rahman", phone: "01712000001", company: "Bhai Ltd", source: "import" });
  assert.equal(valid[1].company, null);
  assert.equal(rejected.length, 5);
  assert.match(rejected[0].reason, /duplicate phone/);
  assert.equal(rejected[0].index, 2);
  assert.match(rejected[1].reason, /duplicate phone/);
  assert.equal(rejected[2].index, 4);
  assert.equal(rejected[4].index, 6);
  assert.equal(truncated, false);
});

test("lead import caps a batch instead of accepting an unbounded upload", () => {
  const rows = Array.from({ length: 6 }, (_, i) => ({ name: `Lead ${i}`, phone: `0171200010${i}` }));
  const { valid, truncated } = normalizeLeadImport(rows, { max: 3 });
  assert.equal(valid.length, 3);
  assert.equal(truncated, true);
  assert.equal(normalizeLeadImport("nope").rejected[0].reason, "rows must be an array");
});
