// Автономный макет боя. Собирает настоящие компоненты листа в один HTML без сети и сохранений.
import fs from "node:fs/promises";
import { resolve } from "node:path";
import react from "@vitejs/plugin-react";
import { build } from "vite";
import { packedName } from "../../src/data/art-url.ts";
import { prepareImage, resolveAsset } from "./art-source.mjs";
const read = p => fs.readFile(p, "utf8"), json = async p => JSON.parse(await read(p));
const out = process.argv[2], entry = process.argv[3] ?? "battle", title = { gm: "Макет · бой у ГМа", mob: "Макет · подготовка", tv: "Макет · экран ТВ", sets: "Макет · наборы заклинаний" }[entry] ?? "Макет · бой на телефоне", index = await json("src/data/art-index.json"), lock = await json("src/data/bg3-lock.json");
const src = (await read("src/battle/heroes.ts")) + (await read("src/battle/model.ts")) + (await read("src/battle/Moments.tsx")) + (await read("src/gm/model.ts")) + (entry === "mob" ? await read("src/mob/model.ts") + await read("src/mob/Library.tsx") + await read("src/mob/bestiary.json") : "");
const spells = await json("src/data/gen/spells.json"), used = new Set(spells.map(s => s.id).filter(id => src.includes('"' + id + '"')));
for (const id of ["cure-wounds", "lesser-restoration", "spiritual-weapon", "beacon-of-hope", "revivify", "guardian-of-faith", "death-ward", "mass-cure-wounds", "raise-dead", "bless"]) used.add(id);
const classes = ["monk", "wizard", "cleric"], subs = ["open-hand", "evocation", "life", ...(entry === "sets" ? ["twilight"] : [])];
// Наборам нужен весь список жреца доступных кругов.
if (entry === "sets") for (const s of spells) if (s.level < 4 && s.classes.includes("cleric") || ["faerie-fire", "sleep", "see-invisibility", "moonbeam", "aura-of-vitality", "tiny-hut"].includes(s.id)) used.add(s.id);
// В макет попадают только данные трёх героев, а не весь каталог книг.
const keep = { spells: x => used.has(x.id), classes: x => classes.includes(x.id), subclasses: x => subs.includes(x.id), features: x => classes.includes(x.class) && (!x.subclass || subs.includes(x.subclass)),
  magicItems: x => ["cloak-of-protection", "potion-of-healing"].includes(x.id), races: x => x.id === "human", subraces: () => false, traits: () => false, backgrounds: () => false, feats: () => false,
  equipment: x => ["dagger", "dart", "mace", "chain-mail", "shield", "flute"].includes(x.id) };
const feats = (await json("src/data/gen/features.json")).filter(keep.features).map(x => x.id);
const want = k => { const [p, id] = [k.slice(0, k.indexOf(":")), k.slice(k.indexOf(":") + 1)]; return p === "die" || p === "damage" || p === "condition" || p === "badge" && [...classes, ...subs].includes(id)
  || p === "spell" && used.has(id) || p === "feature" && (/^(base:|unarmed)/.test(id) || feats.some(f => id === f || id.startsWith(f + "#"))) || p === "resource" && /^(ki|channel-divinity|hit-dice|inspiration)$|slot/.test(id)
  || src.includes('"' + k + '"')
  || p === "item" && ["dagger", "dart", "mace", "chain-mail", "shield", "cloak-of-protection", "potion-of-healing"].includes(id); };
const files = new Set(Object.entries(index).filter(([k, f]) => f && want(k)).map(([, f]) => f)), images = {};
for (const f of files) { const b = await prepareImage(await resolveAsset(f, lock[f])); images[packedName(f, lock[f])] = `data:image/${f.split(".").pop()};base64,` + b.toString("base64"); }
const packed = resolve("src/data/packed-image.ts");
const { output } = await build({ configFile: false, publicDir: false, base: "./", logLevel: "warn",
  resolve: { alias: { "@garizs/sheet-host": resolve("src/table/host.ts") } },
  define: { "import.meta.env.VITE_STANDALONE_SHEET": '"true"', __APP_BUILD__: '"mock"', __APP_BUILT_AT__: '""' },
  plugins: [react(), { name: "mock", enforce: "pre", async load(id) {
    const p = resolve(id.split("?")[0]); if (p === packed) return "const map=" + JSON.stringify(images) + ";export const packedImage=n=>map[n];";
    const g = p.replaceAll("\\", "/").match(/data\/gen\/(\w+)\.json$/)?.[1]; if (g && keep[g]) return { code: JSON.stringify((await json(p)).filter(keep[g])), moduleType: "json" };
  } }],
  build: { write: false, cssCodeSplit: false, assetsInlineLimit: 1e8, modulePreload: false, chunkSizeWarningLimit: 18000, rolldownOptions: { input: resolve("src/" + entry + "/main.tsx"), output: { format: "iife", codeSplitting: false } } } });
const js = output.filter(c => c.type === "chunk"), css = output.filter(c => c.fileName.endsWith(".css"));
if (js.length !== 1 || css.length !== 1) throw Error(output.map(c => c.fileName).join());
const memory = 'try{const m={};Object.defineProperty(window,"localStorage",{value:{getItem:k=>m[k]??null,setItem:(k,v)=>{m[k]=String(v)},removeItem:k=>{delete m[k]},key:()=>null,length:0}})}catch{}';
const html = `<!doctype html><html lang="ru" data-theme="dark"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><title>${title}</title><style>${css[0].source}</style><script>${memory}</script></head><body><div id="root"></div><script id="app">${js[0].code.replace(/<\/script/gi, "<\\/script")}</script></body></html>`;
await fs.writeFile(out, html);
console.log(out, (Buffer.byteLength(html) / 1e6).toFixed(1) + " MB", Object.keys(images).length + " images");