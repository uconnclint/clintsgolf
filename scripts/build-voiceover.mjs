// build-voiceover.mjs — extract every read-aloud fact from levels.ts, assign each
// a stable key, and emit (1) a Kokoro batch manifest to generate af_heart clips and
// (2) vo-manifest.json (the keys that have clips) shipped with the game. The runtime
// computes the same key from the fact text; a hit plays the clip, a miss falls back
// to the browser voice (unchanged). Run: node scripts/build-voiceover.mjs
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const src = readFileSync(resolve(ROOT, 'src/levels.ts'), 'utf8');

// same tiny hash the runtime uses (h*31, >>>0, base36) — deterministic across JS engines
function voKey(text) {
  const s = text.replace(/\s+/g, ' ').trim();
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return 'f' + h.toString(36);
}

// every `fact: "..."` (handles escaped quotes), the only read-aloud corpus in levels.ts
const facts = new Map(); // key -> text
const re = /\bfact:\s*"((?:[^"\\]|\\.)*)"/g;
let m;
while ((m = re.exec(src)) !== null) {
  const text = m[1].replace(/\\"/g, '"').replace(/\\\\/g, '\\').replace(/\s+/g, ' ').trim();
  if (text.length >= 6) facts.set(voKey(text), text);
}

mkdirSync(resolve(ROOT, 'public/vo'), { recursive: true });
const batch = [...facts].map(([key, text]) => ({
  text, voice: 'af_heart',
  output: resolve(ROOT, `public/vo/${key}.wav`),
}));
writeFileSync(resolve(ROOT, 'scripts/vo-batch.json'), JSON.stringify(batch, null, 2));
writeFileSync(resolve(ROOT, 'public/vo/vo-manifest.json'), JSON.stringify([...facts.keys()].sort()));

console.log(`facts: ${facts.size}`);
console.log(`batch manifest: scripts/vo-batch.json`);
console.log(`ship manifest: public/vo/vo-manifest.json`);
