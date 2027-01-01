// Lists CC0 Freesound sounds by topic and downloads their HQ previews into the noise folder.
import fs from "node:fs";
const out = process.argv[2];
const topics = {
  vacuum: { q: ["vacuum cleaner", "vacuum cleaning", "aspiradora", "hoover vacuum"], keep: /vacuum|hoover|aspirad|staubsauger/i },
  dryer: { q: ["hairdryer", "hair dryer", "blow dryer"], keep: /dryer|secador|hairdryer|f[oö]hn/i },
  babble: { q: ["restaurant ambience", "cafe chatter", "crowd talking", "bar crowd", "people talking", "spanish people talking", "hair salon", "market people", "office chatter"],
            keep: /crowd|talk|chatter|restaurant|cafe|caf[eé]|bar|pub|people|salon|market|walla|conversa|office|tavern|cafeteria|gente/i },
};
const ua = { "User-Agent": "Mozilla/5.0" };
const manifest = [];
fs.mkdirSync(out, { recursive: true });
for (const [kind, t] of Object.entries(topics)) {
  const seen = new Map();
  for (const q of t.q) for (const page of [1, 2]) {
    const url = `https://freesound.org/search/?q=${encodeURIComponent(q)}&f=license%3A%22Creative+Commons+0%22&s=Downloads+(most+first)&page=${page}`;
    const h = await (await fetch(url, { headers: ua })).text();
    const re = /data-mp3="([^"]+)"[\s\S]*?data-title="([^"]*)"[\s\S]*?data-duration="([^"]*)"/g;
    let m;
    while ((m = re.exec(h))) {
      const [_, mp3, title, dur] = m;
      if (+dur < 8 || +dur > 600 || !t.keep.test(title) || /music|song|siren|engine|car |cars|train|loop$/i.test(title)) continue;
      const id = mp3.split("/").pop().split("_")[0];
      if (!seen.has(id)) seen.set(id, { kind, id, title, dur: +dur, mp3: mp3.replace("-lq.mp3", "-hq.mp3") });
    }
  }
  const cap = { vacuum: 30, dryer: 15, babble: 45 }[kind];
  const pick = [...seen.values()].slice(0, cap);
  for (const s of pick) {
    const file = `${out}/${kind}-${s.id}.mp3`;
    if (!fs.existsSync(file)) {
      const r = await fetch(s.mp3, { headers: ua });
      if (!r.ok) { console.log("skip", s.id, r.status); continue; }
      fs.writeFileSync(file, Buffer.from(await r.arrayBuffer()));
    }
    manifest.push({ ...s, page: `https://freesound.org/s/${s.id}/`, license: "CC0 1.0" });
  }
  console.log(kind, pick.length, Math.round(pick.reduce((a, s) => a + s.dur, 0) / 60), "min");
}
fs.writeFileSync(`${out}/manifest.json`, JSON.stringify(manifest, null, 1));
