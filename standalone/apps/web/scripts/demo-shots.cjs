/**
 * Render the Nexta demo, role by role, into PNGs.
 *
 * Reads each role's sidebar straight out of the running page (the same nav the
 * API hands the shell), then screenshots every one of those pages. Playwright is
 * the global install so this script needs no project dependency.
 */
const { chromium } = require("/usr/local/lib/node_modules/playwright");
const fs = require("fs");
const path = require("path");

const ORIGIN = process.env.DEMO_ORIGIN || "http://127.0.0.1:8099";
const OUT = process.env.SHOT_OUT || path.join(process.cwd(), "shots");
const ROLES = (process.env.DEMO_ROLES || "ceo,manager,intern").split(",");

const slug = (href) => href.replace(/^\/nexta\/?/, "").replace(/\//g, "-") || "overview";

(async () => {
  const browser = await chromium.launch({ args: ["--force-color-profile=srgb", "--font-render-hinting=none"] });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const manifest = {};

  for (const role of ROLES) {
    const dir = path.join(OUT, role);
    fs.mkdirSync(dir, { recursive: true });
    await page.goto(`${ORIGIN}/demo.html?role=${role}&path=/nexta`, { waitUntil: "networkidle" });
    await page.waitForSelector(".nx-main, main, .nx-card", { timeout: 20000 });
    await page.waitForTimeout(600);

    let hrefs = await page.evaluate(() =>
      Array.from(document.querySelectorAll("a[href^='/nexta']"))
        .map((a) => a.getAttribute("href"))
        .filter((h, i, all) => h && all.indexOf(h) === i),
    );
    if (!hrefs.length) {
      hrefs = await page.evaluate(() =>
        Array.from(document.querySelectorAll("[data-href]")).map((n) => n.getAttribute("data-href")),
      );
    }
    if (!hrefs.length) throw new Error(`no sidebar links found for ${role}`);
    if (!hrefs.includes("/nexta")) hrefs.unshift("/nexta");

    const shots = [];
    for (let i = 0; i < hrefs.length; i++) {
      const href = hrefs[i];
      await page.goto(`${ORIGIN}/demo.html?role=${role}&path=${encodeURIComponent(href)}`, { waitUntil: "networkidle" });
      await page.waitForSelector(".nx-main, main, .nx-card", { timeout: 20000 });
      await page.waitForTimeout(500);
      const file = path.join(dir, `${String(i + 1).padStart(2, "0")}-${slug(href)}.png`);
      await page.screenshot({ path: file, fullPage: true });
      shots.push({ href, file, title: await page.title() });
    }

    // one rail (collapsed) frame and one phone frame, on the overview
    await page.setViewportSize({ width: 1600, height: 1000 });
    await page.goto(`${ORIGIN}/demo.html?role=${role}&path=/nexta&rail=1`, { waitUntil: "networkidle" });
    await page.evaluate(() => localStorage.setItem("nexta.sidebar.rail", "1"));
    await page.goto(`${ORIGIN}/demo.html?role=${role}&path=/nexta`, { waitUntil: "networkidle" });
    await page.waitForTimeout(600);
    await page.screenshot({ path: path.join(dir, "zz-rail-collapsed.png"), fullPage: true });
    await page.evaluate(() => localStorage.removeItem("nexta.sidebar.rail"));

    await page.setViewportSize({ width: 430, height: 932 });
    await page.goto(`${ORIGIN}/demo.html?role=${role}&path=/nexta`, { waitUntil: "networkidle" });
    await page.waitForTimeout(600);
    await page.screenshot({ path: path.join(dir, "zz-mobile.png"), fullPage: true });
    await page.setViewportSize({ width: 1600, height: 1000 });

    manifest[role] = shots;
    console.log(`${role}: ${shots.length} pages + rail + mobile`);
  }

  fs.writeFileSync(path.join(OUT, "manifest.json"), JSON.stringify(manifest, null, 2));
  await browser.close();
})();
