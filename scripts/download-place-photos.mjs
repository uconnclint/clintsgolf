import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const ROOT = path.resolve(new URL("..", import.meta.url).pathname);
const OUT_DIR = path.join(ROOT, "public", "place-photos");
const TMP_DIR = path.join(os.tmpdir(), `clints-golf-place-photos-${Date.now()}`);
const USER_AGENT = "ClintsGeographyGolf/1.0 (classroom game asset prep)";

const PLACE_PAGES = [
  ["africa-egypt", "Egypt pyramids", "Great Pyramid of Giza"],
  ["africa-kenya", "Kenya Great Rift Valley", "Great Rift Valley, Kenya"],
  ["africa-south-africa", "South Africa Table Mountain", "Table Mountain"],
  ["africa-morocco", "Morocco Sahara dunes", "Sahara"],
  ["africa-tanzania", "Tanzania Mount Kilimanjaro", "Mount Kilimanjaro"],
  ["africa-zambia", "Zambia Victoria Falls", "Victoria Falls"],
  ["africa-nigeria", "Nigeria market", "Lagos"],
  ["africa-madagascar", "Madagascar rainforest", "Madagascar"],
  ["asia-china", "China Great Wall", "Great Wall of China"],
  ["asia-japan", "Japan Mount Fuji", "Mount Fuji"],
  ["asia-india", "India Taj Mahal", "Taj Mahal"],
  ["asia-thailand", "Thailand temple", "Wat Arun"],
  ["asia-mongolia", "Mongolia steppe", "Mongolian-Manchurian grassland"],
  ["asia-indonesia", "Indonesia volcanoes", "Mount Bromo"],
  ["asia-nepal", "Nepal Himalaya", "Mount Everest"],
  ["europe-france", "France Eiffel Tower", "Eiffel Tower"],
  ["europe-italy", "Italy Colosseum", "Colosseum"],
  ["europe-united-kingdom", "United Kingdom Big Ben", "Big Ben"],
  ["europe-netherlands", "Netherlands windmills", "Kinderdijk"],
  ["europe-greece", "Greece island columns", "Parthenon"],
  ["europe-norway", "Norway fjord", "Geirangerfjord"],
  ["europe-spain", "Spain plateau", "Meseta Central"],
  ["north-america-united-states", "United States Grand Canyon", "Grand Canyon"],
  ["north-america-canada", "Canada Niagara Falls", "Niagara Falls"],
  ["north-america-mexico", "Mexico Mayan pyramid", "Chichen Itza"],
  ["north-america-costa-rica", "Costa Rica rainforest volcano", "Arenal Volcano"],
  ["north-america-cuba", "Cuba Caribbean cove", "Havana"],
  ["north-america-panama", "Panama Canal locks", "Panama Canal"],
  ["north-america-greenland", "Greenland iceberg", "Greenland ice sheet"],
  ["south-america-brazil", "Brazil Amazon River", "Amazon River"],
  ["south-america-peru", "Peru Machu Picchu", "Machu Picchu"],
  ["south-america-argentina", "Argentina Pampas", "Pampas"],
  ["south-america-chile", "Chile Andes", "Andes"],
  ["south-america-ecuador", "Ecuador Galapagos", "Gal%C3%A1pagos Islands"],
  ["south-america-colombia", "Colombia coffee hills", "Coffee Axis"],
  ["south-america-bolivia", "Bolivia Salar de Uyuni", "Salar de Uyuni"],
  ["oceania-australia", "Australia Uluru", "Uluru"],
  ["oceania-new-zealand", "New Zealand mountains", "Southern Alps"],
  ["oceania-fiji", "Fiji coral coast", "Fiji"],
  ["oceania-papua-new-guinea", "Papua New Guinea rainforest", "Papua New Guinea"],
  ["oceania-samoa", "Samoa volcanic islands", "Samoa"],
  ["oceania-tonga", "Tonga islands", "Tonga"],
  ["oceania-solomon-islands", "Solomon Islands archipelago", "Solomon Islands"],
  ["antarctica-antarctica", "Antarctica iceberg field", "Antarctica"],
  ["antarctica-south-pole", "South Pole marker", "South Pole"],
  ["antarctica-ross-ice-shelf", "Ross Ice Shelf", "Ross Ice Shelf"],
  ["antarctica-mcmurdo-station", "McMurdo Station", "McMurdo Station"],
  ["antarctica-mount-erebus", "Mount Erebus", "Mount Erebus"],
  ["antarctica-antarctic-peninsula", "Antarctic Peninsula glacier", "Antarctic Peninsula"],
  ["antarctica-weddell-sea", "Weddell Sea ice", "Weddell Sea"],
];

fs.mkdirSync(OUT_DIR, { recursive: true });
fs.mkdirSync(TMP_DIR, { recursive: true });

function wait(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function fetchJson(url) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const response = await fetch(url, { headers: { "User-Agent": USER_AGENT } });
    if (response.ok) {
      return response.json();
    }

    if (response.status !== 429) {
      throw new Error(`${response.status} ${response.statusText}: ${url}`);
    }

    await wait(2500 + attempt * 2500);
  }

  throw new Error(`429 Too Many Requests: ${url}`);
}

async function getPageImage(title) {
  const params = new URLSearchParams({
    action: "query",
    format: "json",
    origin: "*",
    prop: "pageimages|info",
    piprop: "thumbnail|name|original",
    pithumbsize: "1200",
    inprop: "url",
    redirects: "1",
    titles: title,
  });
  const json = await fetchJson(`https://en.wikipedia.org/w/api.php?${params.toString()}`);
  const page = Object.values(json.query.pages)[0];
  if (!page?.thumbnail?.source) {
    throw new Error(`No thumbnail for ${title}`);
  }
  return page;
}

async function getImageMetadata(fileName) {
  if (!fileName) {
    return {};
  }

  const params = new URLSearchParams({
    action: "query",
    format: "json",
    origin: "*",
    prop: "imageinfo",
    iiprop: "extmetadata|url",
    titles: `File:${fileName}`,
  });
  const json = await fetchJson(`https://commons.wikimedia.org/w/api.php?${params.toString()}`);
  const page = Object.values(json.query.pages)[0];
  return page?.imageinfo?.[0]?.extmetadata ?? {};
}

function cleanMetadata(value) {
  return String(value ?? "")
    .replace(/<[^>]+>/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

async function downloadImage(url, destination) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const response = await fetch(url, { headers: { "User-Agent": USER_AGENT } });
    if (response.ok) {
      fs.writeFileSync(destination, Buffer.from(await response.arrayBuffer()));
      return;
    }

    if (response.status !== 429) {
      throw new Error(`${response.status} ${response.statusText}: ${url}`);
    }

    await wait(2500 + attempt * 2500);
  }

  throw new Error(`429 Too Many Requests: ${url}`);
}

const attributions = [
  "# Place Photo Attributions",
  "",
  "Photos are sourced from Wikimedia projects for classroom use in Clint's Geography Golf. Each file has been resized and bundled locally so the game works offline.",
  "",
];

for (const [key, label, title] of PLACE_PAGES) {
  try {
    await wait(900);
    const page = await getPageImage(decodeURIComponent(title));
    await wait(900);
    const metadata = await getImageMetadata(page.pageimage);
    const sourceFile = path.join(TMP_DIR, `${key}.source`);
    const outputFile = path.join(OUT_DIR, `${key}.jpg`);
    if (!fs.existsSync(outputFile)) {
      await wait(900);
      await downloadImage(page.thumbnail.source, sourceFile);
      execFileSync("sips", ["-s", "format", "jpeg", "-Z", "1200", sourceFile, "--out", outputFile], { stdio: "ignore" });
    }

    const artist = cleanMetadata(metadata.Artist?.value) || "Wikimedia contributor";
    const license = cleanMetadata(metadata.LicenseShortName?.value || metadata.UsageTerms?.value) || "See Wikimedia source";
    const credit = cleanMetadata(metadata.Credit?.value);
    const source = page.fullurl || `https://en.wikipedia.org/wiki/${encodeURIComponent(decodeURIComponent(title).replaceAll(" ", "_"))}`;
    attributions.push(`- ${label}: ${source} | Image: ${page.pageimage ?? "page image"} | ${artist} | ${license}${credit ? ` | ${credit}` : ""}`);
    console.log(`saved ${outputFile}`);
  } catch (error) {
    console.warn(`skipped ${key}: ${error.message}`);
  }
}

fs.writeFileSync(path.join(OUT_DIR, "ATTRIBUTIONS.md"), `${attributions.join("\n")}\n`);
