import {createHash} from "node:crypto";
import {chromium} from "playwright";
import {resolve,join} from "node:path";
import {readFileSync,existsSync} from "node:fs";
import {pathToFileURL} from "node:url";
import assert from "node:assert/strict";
const folder=resolve(process.argv[2]);
const build=createHash("sha256").update(readFileSync(join(folder,"DndVtt-win-x64.exe"))).digest("hex").slice(0,12);
const browser=await chromium.launch();
try {
 for (const [width,height] of [[1366,768],[390,844],[844,390]]) {
  const page=await browser.newPage({viewport:{width,height},acceptDownloads:true});
  const errors=[];
  page.setDefaultTimeout(6000);
  page.on("pageerror",e=>errors.push(e.message));
  page.on("request",req=>{if(req.url().startsWith("http"))errors.push(req.url())});
  await page.context().setOffline(true);
  await page.goto(pathToFileURL(join(folder,'Руководство ГМа.html')).href);
  const fig=page.locator("figure img"),sections=page.locator("section");
  assert.equal(await page.locator('nav a').count(), await sections.count());
  assert(await sections.count()>=12);
  assert(await fig.count()>=9);
  for (const name of await page.locator('a[href]:not([href^="#"])').evaluateAll(nodes=>nodes.map(n=>n.getAttribute('href'))))assert(existsSync(join(folder,name)),name);
  await page.evaluate(async()=>{for(const img of document.querySelectorAll('figure img')){img.loading='eager';await img.decode()}});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
  if(width===390)await page.locator('#toggle').click();
  await page.locator('nav a[href="#hud"]').click();
  await page.locator('#hud figure button').click();
  assert(await page.locator('dialog img').evaluate(img=>img.naturalWidth>img.naturalHeight));
  await page.keyboard.press('Escape');
  const find=page.locator('#find');
  await find.fill('ЛеСтНиЦА M11');
  assert(await page.locator('#rehearsal').isVisible());
  await find.fill('небывалыйзапрос');
  assert(await page.locator('#empty').isVisible());
  await find.fill('');
  await page.locator('#survey textarea').first().fill('Прогон 42 — проверка формы');
  const saved=page.waitForEvent('download');
  await page.locator('#survey button').click();
  const dl=await saved;
  const body=readFileSync(await dl.path(),'utf8');
  assert(body.includes('Прогон 42') && body.includes(build));
  await page.emulateMedia({media:'print'});assert(await page.locator('aside').isHidden());
  assert.deepEqual(errors,[]);
  console.log({width,height,sections:await sections.count(), images:await fig.count(), feedback:dl.suggestedFilename(),errors});
  await page.close();
 }
} finally {await browser.close()}
