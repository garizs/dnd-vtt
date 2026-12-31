import { open } from "./pw.mjs";
const { browser, page, errors, shot } = await open("gm.html", [1366, 768]); const log = (k, v) => console.log(k + ":", v);
const grid = await page.locator("[data-field]").boundingBox(), at = p => [grid.x + (p[0] + .5) / 16 * grid.width, grid.y + (p[1] + .5) / 9 * grid.height];
const free = () => page.waitForFunction(() => !document.querySelector(".next").disabled, null, { timeout: 25000 }), n = () => page.locator(".entry .chase").count(), seat = id => page.locator(`.seat[data-unit=${id}]`).getAttribute("aria-label"), spent = id => page.locator(`.seat[data-unit=${id}] .spent`).count();
const go = async (p, name) => { await page.mouse.move(...at(p)); await page.waitForTimeout(150); const who = await page.locator(".tok.chaser").evaluateAll(l => l.map(e => e.ariaLabel).join()); if (name) await shot(name); await page.mouse.click(...at(p)); await page.waitForTimeout(200); await free(); return who; };
const again = async () => { await page.evaluate(() => window.restart()); await page.waitForTimeout(150); }, title = () => page.locator(".entry").last().getAttribute("aria-label");
log("1 гончая уходит от Льва, предупреждение", await go([12, 7], "oa-gm")); log("  ударов", await n() + ", " + await title() + ", реакция Льва потрачена " + await spent("lev") + ", " + await seat("hound"));
await again(); await page.locator("[data-act=disengage]").click(); await page.waitForTimeout(200); log("2 после Отхода, предупреждение", "[" + await go([12, 7]) + "], ударов " + await n());
await again(); await page.mouse.click(...at([9, 4])); await page.locator('.conds button[aria-label="Парализован"]').click(); await page.keyboard.press("Escape"); await page.waitForTimeout(100); log("3 Лев парализован, ударов", (await go([12, 7]), await n()));
await again(); await page.mouse.click(...at([9, 4])); await page.locator(".quick .react").click(); await page.keyboard.press("Escape"); log("4 реакция Льва потрачена, ударов", (await go([12, 7]), await n()));
await browser.close(); console.log("ошибки", errors);

