/**
 * Live smoke test against a running API and a seeded database.
 *
 * Not a replacement for the unit tests: those stub the database and prove the
 * authorization rules. This one proves the whole stack works against real
 * Postgres — migrations applied, seed loaded, express mounted, session cookie
 * accepted, every read route answering with real rows.
 *
 *   pnpm db:migrate && pnpm db:seed
 *   NEXTA_DEV_AUTH=1 AUTH_SECRET=local-dev-secret-change-me pnpm dev:api &
 *   pnpm smoke
 */
const base = process.env.NEXTA_API ?? "http://127.0.0.1:8080";

const READ_ROUTES = [
  "/api/nexta/me",
  "/api/nexta/people",
  "/api/nexta/hierarchy",
  "/api/nexta/leads",
  "/api/nexta/tasks",
  "/api/nexta/pow",
  "/api/nexta/pow/history",
  "/api/nexta/approvals",
  "/api/nexta/salary",
  "/api/nexta/notifications",
  "/api/nexta/analytics",
  "/api/nexta/settings",
];

let failures = 0;
const check = (ok, label) => {
  if (!ok) failures += 1;
  console.log(`${ok ? "ok  " : "FAIL"} ${label}`);
};

async function login(userId) {
  const response = await fetch(`${base}/api/auth/dev-login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ userId }),
  });
  const cookie = response.headers.get("set-cookie")?.split(";")[0];
  return { status: response.status, cookie, body: await response.json().catch(() => null) };
}

async function get(path, cookie) {
  const response = await fetch(`${base}${path}`, {
    headers: cookie ? { cookie } : {},
  });
  const text = await response.text();
  let body = null;
  try {
    body = JSON.parse(text);
  } catch {
    body = text;
  }
  return { status: response.status, body };
}

async function main() {
  const health = await get("/health");
  check(health.status === 200, `GET /health -> ${health.status}`);
  check(health.body?.database === "up", `health reports database ${JSON.stringify(health.body?.database)}`);

  const anonymous = await get("/api/nexta/me");
  check(anonymous.status === 401, `unauthenticated GET /api/nexta/me -> ${anonymous.status} (expect 401)`);

  const ceo = await login(1);
  check(ceo.status === 200 && Boolean(ceo.cookie), `dev-login userId=1 -> ${ceo.status}`);
  if (!ceo.cookie) {
    console.log("no session cookie, stopping");
    process.exit(1);
  }

  for (const route of READ_ROUTES) {
    const result = await get(route, ceo.cookie);
    const size = Array.isArray(result.body) ? result.body.length : Object.keys(result.body ?? {}).length;
    check(result.status === 200, `GET ${route} -> ${result.status} (${size} key(s)/row(s))`);
  }

  const me = await get("/api/nexta/me", ceo.cookie);
  check(me.body?.person?.role === "ceo", `session identity resolves to role ceo (${me.body?.person?.role})`);

  const people = await get("/api/nexta/people", ceo.cookie);
  check(people.body?.count === 10, `CEO sees all 10 seeded people (${people.body?.count})`);

  // A login with no workspace gets its own workspace with one founder row and
  // sees nothing from AYZEN — the tenant boundary, checked live.
  const fresh = await login(7777);
  check(fresh.status === 200 && Boolean(fresh.cookie), `dev-login for a brand-new login -> ${fresh.status}`);
  if (fresh.cookie) {
    const freshPeople = await get("/api/nexta/people", fresh.cookie);
    check(freshPeople.body?.count === 1, `new workspace is bootstrapped with one founder row (${freshPeople.body?.count})`);
    const freshMe = await get("/api/nexta/me", fresh.cookie);
    check(freshMe.body?.workspace?.id !== 1, `new login landed in its own workspace (${freshMe.body?.workspace?.id})`);
    check(
      JSON.stringify(freshPeople.body ?? {}).includes("Ayesha Karim") === false,
      "new workspace cannot read the seeded workspace's people",
    );
  }

  const settings = await get("/api/nexta/settings", ceo.cookie);
  check(settings.body?.settings?.timezone === "Asia/Dhaka", `workspace timezone is ${settings.body?.settings?.timezone}`);

  console.log(failures === 0 ? "\nsmoke: all checks passed" : `\nsmoke: ${failures} check(s) failed`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((error) => {
  console.error(`smoke crashed: ${error.message}`);
  process.exit(1);
});
