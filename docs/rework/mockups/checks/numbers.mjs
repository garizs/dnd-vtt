// Числа врага на телефоне: сложность, бонус и формула урона не показаны, пока осмотр их не открыл. Грани ловит pw.mjs.
import { open } from "./pw.mjs";
const { browser, page, errors, shot } = await open("battle.html", [844, 390], { hasTouch: true, isMobile: true }), bad = []; let foe = 0, route = 0;
const go = async (h, m) => { await page.evaluate(([a, b]) => window.setBattle(a, b), [h, m]); await page.waitForTimeout(500); };
for (const h of ["mira", "lev", "nor"]) {
  await go(h, "hurt"); await page.waitForTimeout(1700); const t = await page.locator(".versus").first().innerText().catch(() => ""); if (!/\d/.test(t)) bad.push(h + ": нет итога атаки"); if (h === "mira") await shot("num-hurt");
  await go(h, "save"); await page.waitForTimeout(1300); const s = await page.locator(".versus").first().innerText().catch(() => "?"); if (/Сл|\b11\b/.test(s)) bad.push(h + ": видна сложность " + s); if (h === "mira") await shot("num-save"); console.log(h, "удар:", t.replace(/\s+/g, " "), "| спасбросок:", s.replace(/\s+/g, " "));
  // Маршрут мимо врага: нажимаем клетки, пока стол не предупредит об ударе вслед.
  await go(h, "turn"); for (let i = 0; i < 90 && !(await page.locator(".foe-hit").count()); i++) { const x = 170 + (i % 15) * 36, y = 60 + Math.floor(i / 15) * 48; await page.touchscreen.tap(x, y); await page.waitForTimeout(110); if (await page.locator(".foe-hit").count()) break; if (i % 15 === 14) await go(h, "turn"); }
  if (await page.locator(".foe-hit").count()) { route++; const r = await page.locator(".foe-hit").first().innerText(); if (/[+\d]/.test(r.replace(/^\s*\S/, ""))) bad.push(h + ": видны числа удара вслед " + r); await shot("num-route-" + h); await page.locator('[aria-label="Идти под удар"]').tap().catch(() => {}); await page.waitForTimeout(2600); }
  foe += await page.evaluate(() => window.__foeRolls);
}
console.log("кадров с броском врага:", foe, "предупреждений об ударе вслед:", route); console.log("нарушений:", bad.length, bad); console.log("ошибки", [...new Set(errors)]); await browser.close();
