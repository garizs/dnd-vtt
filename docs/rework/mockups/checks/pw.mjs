import fs from "node:fs"; import { createRequire } from "node:module";
const require = createRequire("D:/DnD/.work/mock/package.json");
const { chromium } = require("@playwright/test");
export const out = process.env.TEMP + "/vtt-shots/"; fs.mkdirSync(out, { recursive: true });
export async function open(file, size, opts = {}) {
  let browser; for (const channel of [undefined, "msedge", "chrome"]) { try { browser = await chromium.launch({ channel, headless: true }); break; } catch {} }
  if (!browser) throw Error("нет браузера");
  const page = await browser.newPage({ viewport: { width: size[0], height: size[1] }, ...opts }), errors = [];
  page.on("pageerror", e => errors.push(e.message)); page.on("console", m => { if (m.type() === "error" && !/vibrate/.test(m.text())) errors.push(m.text()); });
  // Числа врага на телефоне и ТВ: грань, сумма спасброска и сложность не появляются ни на миг. Ошибка попадает в общий список.
  if (/battle|tv/.test(file)) await page.addInitScript(() => { const own = ["lev", "mira", "nor", "norin"], seen = new Set(), say = x => { if (!seen.has(x)) { seen.add(x); console.error("число врага: " + x); } }; window.__foeRolls = 0;
    setInterval(() => { for (const tok of document.querySelectorAll("[data-tok]")) { if (own.includes(tok.dataset.tok)) continue; if (tok.querySelector(".fx.save")) window.__foeRolls++; if (tok.querySelector(".fx.save [data-face]")) say("грань у " + tok.dataset.tok); const s = tok.querySelector(".fx.save small"); if (s) say("сумма у " + tok.dataset.tok + " " + s.textContent); }
      const now = document.querySelector(".tv-now"), name = now?.querySelector("h2")?.textContent ?? ""; if (/^(Укус|Тяжёлый арбалет|Длинный меч|Короткий меч|Огненное дыхание)/.test(name) && now.querySelector("[data-face]")) say("кость на ТВ: " + name); }, 60); });
  await page.goto("file:///D:/DnD/dnd-vtt/docs/rework/mockups/" + file); await page.waitForTimeout(700);
  return { browser, page, errors, shot: n => page.screenshot({ path: out + n + ".png" }) };
}
