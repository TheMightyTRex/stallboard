// Takes the store's own pages (home, a category, a plug-in page, search, how to install, submit) from the built site,
// in light and dark, at 1280 and 375 wide. Runs in the Playwright image (tools/store-shots.sh). Writes <name>-<scheme>-<width>.png.
import { chromium } from "playwright";

const base = process.env.BASE, out = process.env.OUT || "/out";
const pages = [
  ["home", "index.html", [1280, 375]],
  ["categories", "category/index.html", [1280]],
  ["category", "category/books.html", [1280]],
  ["plugin", "plugins/direct-play.html", [1280, 375]],
  ["plugin-unmeasured", "plugins/ups-power.html", [1280, 375]],
  ["plugin-gallery", "plugins/library-cleanup.html", [1280]],
  ["starboard", "starboard.html", [1280, 375]],
  ["submit", "submit.html", [1280, 375]],
  ["privacy", "privacy.html", [1280]],
  ["not-found", "404.html", [1280]],
];
const browser = await chromium.launch();
const problems = [], done = [];
for (const scheme of ["light", "dark"]) {
  for (const [name, path, widths] of pages) {
    for (const w of widths) {
      const ctx = await browser.newContext({ viewport: { width: w, height: w > 600 ? 900 : 812 }, colorScheme: scheme });
      const page = await ctx.newPage();
      page.on("pageerror", (e) => problems.push(`${name}: ${e.message}`));
      try {
        await page.goto(`${base}/${path}`, { waitUntil: "networkidle" });
        await page.waitForTimeout(400);
        await page.screenshot({ path: `${out}/${name}-${scheme}-${w}.png`, fullPage: false });
        done.push(`${name}-${scheme}-${w}`);
      } catch (e) { problems.push(`${name}: ${String(e.message).split("\n")[0]}`); }
      await ctx.close();
    }
  }
  // search: type a word on the home page and show the filtered cards with the live count
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, colorScheme: scheme });
  const page = await ctx.newPage();
  try {
    await page.goto(`${base}/index.html`, { waitUntil: "networkidle" });
    const box = page.locator('input[type=search]').first();
    await box.fill("backup");
    await page.waitForTimeout(600);
    await page.screenshot({ path: `${out}/search-${scheme}-1280.png` });
    done.push(`search-${scheme}-1280`);
  } catch (e) { problems.push(`search: ${String(e.message).split("\n")[0]}`); }
  await ctx.close();
}
await browser.close();
console.log("TAKEN", done.length);
if (problems.length) { console.log("PROBLEMS\n" + problems.join("\n")); process.exit(1); }
