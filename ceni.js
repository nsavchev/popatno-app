// Обновява ceni.json от седмичния бюлетин на Европейската комисия. Пуска го GitHub всеки ден (.github/workflows/ceni.yml).
// Пуска се всеки ден. Сменя цените само ако има по-нови и ако изглеждат нормални.
// Проба без запис: node ceni.js --proba [файл.xlsx]. Токът (el, eld) се сменя ръчно в ceni.json.
const https = require("https"), fs = require("fs"), path = require("path"), zlib = require("zlib");
const URL_ = "https://energy.ec.europa.eu/document/download/264c2d0f-f161-4ea3-a777-78faae59bea0_en";
const OUT = path.join(__dirname, "ceni.json");
const args = process.argv.slice(2), TRY = args.includes("--proba"), LOCAL = args.find(a => a.endsWith(".xlsx"));
const log = t => console.log(t);

// xlsx е zip архив: чете само нужните файлове, в паметта
function unzip(b) {
  let e = b.length - 22; while (e >= 0 && b.readUInt32LE(e) !== 0x06054b50) e--;
  if (e < 0) throw Error("файлът не е xlsx");
  const out = {}; let p = b.readUInt32LE(e + 16);
  for (let i = 0, n = b.readUInt16LE(e + 10); i < n; i++) {
    const m = b.readUInt16LE(p + 10), cs = b.readUInt32LE(p + 20), nl = b.readUInt16LE(p + 28), xl = b.readUInt16LE(p + 30), cl = b.readUInt16LE(p + 32), off = b.readUInt32LE(p + 42);
    const name = b.toString("utf8", p + 46, p + 46 + nl);
    if (/sharedStrings\.xml$|worksheets\/sheet\d+\.xml$/.test(name)) {
      const s = off + 30 + b.readUInt16LE(off + 26) + b.readUInt16LE(off + 28), d = b.subarray(s, s + cs);
      out[name] = (m === 8 ? zlib.inflateRawSync(d, { maxOutputLength: 2e7 }) : d).toString("utf8");
    }
    p += 46 + nl + xl + cl;
  }
  return out;
}
const txt = x => x.replace(/<[^>]*>/g, "").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#10;|\s+/g, " ").trim();
function rows(f) {
  const ss = [...(f["xl/sharedStrings.xml"] || "").matchAll(/<si>([\s\S]*?)<\/si>/g)].map(m => txt(m[1]));
  return Object.keys(f).filter(k => k.includes("worksheets")).sort().map(k => [...f[k].matchAll(/<row [^>]*?(?:\/>|>([\s\S]*?)<\/row>)/g)].map(r => {
    const o = {};
    for (const c of (r[1] || "").matchAll(/<c r="([A-Z]+)\d+"([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const v = /<v>([\s\S]*?)<\/v>/.exec(c[3] || ""), is = /<is>([\s\S]*?)<\/is>/.exec(c[3] || "");
      if (is) o[c[1]] = txt(is[1]); else if (v) o[c[1]] = /t="s"/.test(c[2]) ? ss[+v[1]] : /t="str"/.test(c[2]) ? txt(v[1]) : +v[1];
    }
    return o;
  }));
}
function get(url, left) {
  return new Promise((ok, no) => {
    if (!/^https:\/\/[a-z0-9.-]+\.europa\.eu\//.test(url)) return no(Error("непознат адрес"));
    const q = https.get(url, { headers: { "User-Agent": "price-updater/1.0" } }, r => {
      if (r.statusCode >= 300 && r.statusCode < 400 && r.headers.location && left > 0) { r.resume(); return ok(get(new URL(r.headers.location, url).href, left - 1)); }
      if (r.statusCode !== 200) { r.resume(); return no(Error("сайтът отговори с " + r.statusCode)); }
      const c = []; let n = 0;
      r.on("data", x => { n += x.length; if (n > 5e6) q.destroy(Error("файлът е подозрително голям")); else c.push(x); });
      r.on("end", () => ok(Buffer.concat(c))); r.on("error", no);
    });
    q.on("error", no); q.setTimeout(20000, () => q.destroy(Error("сайтът не отговори навреме")));
  });
}

// Намира датата, колоните по заглавие и реда за България
function bulgaria(sheets) {
  for (const s of sheets) {
    const row = s.find(r => /^bulgaria$/i.test(String(r.A))), h = s[0] || {}, un = s[1] || {};
    if (!row) continue;
    const col = re => { const k = Object.keys(h).find(k => re.test(h[k])); if (!k || String(un[k]).replace(/\s/g, "") !== "1000l") throw Error("колоните във файла са други"); return k; };
    if (!/EUR/.test(h.A)) throw Error("цените не са в евро");
    const date = typeof un.A === "number" ? new Date(Math.round((un.A - 25569) * 864e5)).toISOString().slice(0, 10) : String(un.A);
    if (!/^20\d\d-\d\d-\d\d$/.test(date)) throw Error("няма ясна дата във файла");
    const v = k => Math.round(row[k] / 10) / 100;
    return { date, gas: v(col(/euro-super 95/i)), dsl: v(col(/automotive gas oil/i)), lpg: v(col(/lpg motor fuel/i)) };
  }
  throw Error("няма ред за България");
}

async function main() {
  const n = bulgaria(rows(unzip(LOCAL ? fs.readFileSync(LOCAL) : await get(URL_, 4))));
  const old = JSON.parse(fs.readFileSync(OUT, "utf8")), lim = { gas: [0.8, 3.5], dsl: [0.8, 3.5], lpg: [0.3, 2] };
  if (n.date > new Date(Date.now() + 864e5).toISOString().slice(0, 10)) throw Error("датата във файла е в бъдещето");
  for (const k in lim) {
    if (!(n[k] >= lim[k][0] && n[k] <= lim[k][1])) throw Error("странна цена за " + k + ": " + n[k]);
    if (Math.abs(n[k] - old[k]) / old[k] > 0.4) throw Error("твърде голяма промяна за " + k + ": " + old[k] + " → " + n[k]);
  }
  const t = "бензин " + n.gas + ", дизел " + n.dsl + ", газ " + n.lpg + " €/л към " + n.date;
  if (n.date <= old.date) return log("Няма по-нови цени. Последните са от " + old.date + ". Във файла: " + t);
  if (TRY) return log("Проба, нищо не е записано: " + t);
  fs.writeFileSync(OUT, JSON.stringify({ ...old, ...n }) + "\n");
  log("Нови цени: " + t);
}
main().catch(e => { log("Цените не са сменени: " + e.message); process.exitCode = 1; });
