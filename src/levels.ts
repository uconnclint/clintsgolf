export type ContinentId =
  | "africa"
  | "asia"
  | "europe"
  | "north-america"
  | "south-america"
  | "oceania"
  | "antarctica";

export type HazardKind = "water" | "sand" | "rough" | "ice";
export type ObstacleKind = "stone" | "wall" | "wood" | "mound" | "ice" | "reef" | "crate" | "pyramid";

export interface TerrainPoint {
  x: number;
  y: number;
}

export interface Hazard {
  x: number;
  width: number;
  kind: HazardKind;
}

export interface LandmarkProp {
  x: number;
  name: string;
  scale: number;
}

export interface CourseObstacle {
  x: number;
  width: number;
  height: number;
  kind: ObstacleKind;
  name: string;
}

export interface CoursePalette {
  skyTop: number;
  skyBottom: number;
  ground: number;
  groundDark: number;
  soil: number;
  distant: number;
  mid: number;
  water: number;
  sand: number;
  accent: number;
}

export interface CourseLevel {
  id: string;
  globalIndex: number;
  continent: ContinentId;
  continentName: string;
  holeInContinent: number;
  country: string;
  fact: string;
  facts: string[];
  imageKey: string;
  environment: string;
  landmark: string;
  par: number;
  width: number;
  teeX: number;
  holeX: number;
  terrain: TerrainPoint[];
  hazards: Hazard[];
  obstacles: CourseObstacle[];
  props: LandmarkProp[];
  palette: CoursePalette;
}

interface PlaceFact {
  name: string;
  fact: string;
}

interface ContinentConfig {
  id: ContinentId;
  name: string;
  palette: CoursePalette;
  environments: string[];
  landmarks: string[];
  hazards: HazardKind[];
  obstacles: ObstacleKind[];
  places: PlaceFact[];
}

const CONTINENT_CONFIGS: ContinentConfig[] = [
  {
    id: "africa",
    name: "Africa",
    palette: {
      skyTop: 0x7ec8ff,
      skyBottom: 0xffd48a,
      ground: 0x5aaa41,
      groundDark: 0x2f7234,
      soil: 0x9b5a28,
      distant: 0x8ab2a3,
      mid: 0xd89b56,
      water: 0x2798bd,
      sand: 0xe3c169,
      accent: 0xe05243,
    },
    environments: ["savanna", "desert edge", "rainforest", "highland valley", "delta"],
    landmarks: ["pyramids", "baobab grove", "Table Mountain", "Victoria Falls", "Great Rift escarpment"],
    hazards: ["sand", "water", "rough"],
    obstacles: ["mound", "stone", "wood", "crate"],
    places: [
      { name: "Egypt", fact: "Egypt sits along the Nile River, one of the world's longest rivers." },
      { name: "Kenya", fact: "Kenya is crossed by the equator and has savannas, mountains, and coral reefs." },
      { name: "South Africa", fact: "South Africa has three capital cities: Pretoria, Cape Town, and Bloemfontein." },
      { name: "Morocco", fact: "Morocco has coastlines on both the Atlantic Ocean and the Mediterranean Sea." },
      { name: "Tanzania", fact: "Tanzania is home to Mount Kilimanjaro, Africa's highest mountain." },
      { name: "Zambia", fact: "Zambia shares Victoria Falls, one of the world's largest waterfalls, with Zimbabwe." },
      { name: "Nigeria", fact: "Nigeria has the largest population of any country in Africa." },
      { name: "Madagascar", fact: "Madagascar is a large island with many plants and animals found nowhere else." },
      { name: "Ethiopia", fact: "Ethiopia is a highland country where the Blue Nile River begins." },
      { name: "Ghana", fact: "Ghana lies on the Atlantic coast of West Africa." },
      { name: "Namibia", fact: "Namibia has the tall dunes of the Namib Desert along its coast." },
      { name: "DR Congo", fact: "The Democratic Republic of the Congo holds much of the Congo Rainforest." },
    ],
  },
  {
    id: "asia",
    name: "Asia",
    palette: {
      skyTop: 0x8fd5ff,
      skyBottom: 0xd9f0ff,
      ground: 0x4f9b57,
      groundDark: 0x24643d,
      soil: 0x85512f,
      distant: 0x9bb7cb,
      mid: 0x6f8aa3,
      water: 0x2d9dcc,
      sand: 0xe7ca79,
      accent: 0xd84b3c,
    },
    environments: ["mountain pass", "bamboo hills", "river plain", "steppe", "tropical island"],
    landmarks: ["Great Wall", "Mount Fuji", "Taj Mahal", "Himalaya peaks", "Wat Arun temple"],
    hazards: ["water", "rough", "sand"],
    obstacles: ["wall", "wood", "stone", "mound"],
    places: [
      { name: "China", fact: "China has the world's largest population and many different landscapes." },
      { name: "Japan", fact: "Japan is an island country with many volcanoes, including Mount Fuji." },
      { name: "India", fact: "India has deserts, rainforests, mountains, and a long coastline." },
      { name: "Thailand", fact: "Thailand has tropical forests, beaches, and the Chao Phraya River basin." },
      { name: "Mongolia", fact: "Mongolia is known for wide grasslands called steppes." },
      { name: "Indonesia", fact: "Indonesia is made of thousands of islands across the equator." },
      { name: "Nepal", fact: "Nepal includes Mount Everest, the highest point on Earth." },
      { name: "South Korea", fact: "South Korea is a mountainous peninsula in East Asia." },
      { name: "Vietnam", fact: "Vietnam has a long coastline along the South China Sea." },
      { name: "Saudi Arabia", fact: "Saudi Arabia is mostly covered by hot desert." },
      { name: "Kazakhstan", fact: "Kazakhstan is the world's largest landlocked country." },
    ],
  },
  {
    id: "europe",
    name: "Europe",
    palette: {
      skyTop: 0x79bfff,
      skyBottom: 0xddeeff,
      ground: 0x62a84f,
      groundDark: 0x34763e,
      soil: 0x7c5939,
      distant: 0x8fa4bd,
      mid: 0x86a37e,
      water: 0x2d8fd0,
      sand: 0xdfc98b,
      accent: 0x3456a4,
    },
    environments: ["alpine meadow", "river city", "coastal links", "forest hill", "castle valley"],
    landmarks: ["Eiffel Tower", "Colosseum", "Big Ben", "windmills", "Alps"],
    hazards: ["water", "sand", "rough"],
    obstacles: ["wall", "stone", "wood", "crate"],
    places: [
      { name: "France", fact: "France has mountains, farms, beaches, and the Seine River through Paris." },
      { name: "Italy", fact: "Italy is shaped like a boot and has many ancient Roman landmarks." },
      { name: "United Kingdom", fact: "The United Kingdom includes England, Scotland, Wales, and Northern Ireland." },
      { name: "Netherlands", fact: "Much of the Netherlands is very low and protected by dikes." },
      { name: "Greece", fact: "Greece has thousands of islands in the Mediterranean Sea." },
      { name: "Norway", fact: "Norway is famous for deep coastal valleys called fjords." },
      { name: "Spain", fact: "Spain has plateaus, mountains, islands, and both Atlantic and Mediterranean coasts." },
      { name: "Germany", fact: "Germany sits in central Europe and the Rhine River flows through it." },
      { name: "Switzerland", fact: "Switzerland is a mountainous country in the heart of the Alps." },
      { name: "Sweden", fact: "Sweden has thousands of lakes and long northern forests." },
      { name: "Iceland", fact: "Iceland is a volcanic island near the Arctic Circle." },
    ],
  },
  {
    id: "north-america",
    name: "North America",
    palette: {
      skyTop: 0x73bdff,
      skyBottom: 0xd6f1ff,
      ground: 0x48a850,
      groundDark: 0x2d6e3a,
      soil: 0x8f552f,
      distant: 0x7391ad,
      mid: 0x5d7f92,
      water: 0x267fca,
      sand: 0xd9bd73,
      accent: 0xf2bb3c,
    },
    environments: ["rocky mountains", "canyon rim", "prairie", "rainforest coast", "urban park"],
    landmarks: ["Grand Canyon", "Statue of Liberty", "Mayan pyramid", "Niagara Falls", "Rocky peaks"],
    hazards: ["water", "sand", "rough"],
    obstacles: ["stone", "wood", "mound", "crate"],
    places: [
      { name: "United States", fact: "The United States stretches from the Atlantic Ocean to the Pacific Ocean." },
      { name: "Canada", fact: "Canada has more lakes than any other country." },
      { name: "Mexico", fact: "Mexico has deserts, mountains, tropical forests, and long coastlines." },
      { name: "Costa Rica", fact: "Costa Rica protects many rainforests and volcanoes in national parks." },
      { name: "Cuba", fact: "Cuba is the largest island in the Caribbean Sea." },
      { name: "Panama", fact: "Panama connects North and South America and has a famous canal." },
      { name: "Greenland", fact: "Greenland is the world's largest island and is mostly covered by ice." },
      { name: "Guatemala", fact: "Guatemala has volcanoes, rainforests, and ancient Maya cities." },
      { name: "Jamaica", fact: "Jamaica is a mountainous island in the Caribbean Sea." },
      { name: "Honduras", fact: "Honduras has Caribbean beaches and mountain rainforests." },
      { name: "Dominican Republic", fact: "The Dominican Republic shares the island of Hispaniola with Haiti." },
    ],
  },
  {
    id: "south-america",
    name: "South America",
    palette: {
      skyTop: 0x80cfff,
      skyBottom: 0xcff7ef,
      ground: 0x3f9b50,
      groundDark: 0x1f6a43,
      soil: 0x7f4a28,
      distant: 0x699b88,
      mid: 0x547a60,
      water: 0x2198ba,
      sand: 0xe2c06e,
      accent: 0xe37938,
    },
    environments: ["Amazon rainforest", "Andes slope", "grassland pampas", "salt flat", "coastal cliff"],
    landmarks: ["Machu Picchu", "Christ the Redeemer", "Amazon River", "Andes", "Galapagos arch"],
    hazards: ["water", "rough", "sand"],
    obstacles: ["wood", "stone", "mound", "wall"],
    places: [
      { name: "Brazil", fact: "Brazil contains much of the Amazon rainforest and the Amazon River basin." },
      { name: "Peru", fact: "Peru includes part of the Andes Mountains and the ancient city of Machu Picchu." },
      { name: "Argentina", fact: "Argentina has wide grasslands called the Pampas." },
      { name: "Chile", fact: "Chile is a long, narrow country between the Andes and the Pacific Ocean." },
      { name: "Ecuador", fact: "Ecuador is named for the equator, which crosses the country." },
      { name: "Colombia", fact: "Colombia has coasts on both the Pacific Ocean and the Caribbean Sea." },
      { name: "Bolivia", fact: "Bolivia has high plains, rainforest, and the huge Salar de Uyuni salt flat." },
      { name: "Venezuela", fact: "Venezuela has Angel Falls, the world's tallest waterfall." },
      { name: "Uruguay", fact: "Uruguay is a country of grassy plains on the Atlantic coast." },
      { name: "Paraguay", fact: "Paraguay is a landlocked country in central South America." },
      { name: "Guyana", fact: "Guyana has thick rainforest and many rivers." },
    ],
  },
  {
    id: "oceania",
    name: "Oceania",
    palette: {
      skyTop: 0x62c4ff,
      skyBottom: 0xb8f3ff,
      ground: 0x51a65b,
      groundDark: 0x2a7547,
      soil: 0x9d6730,
      distant: 0x64a6b1,
      mid: 0x7bb18b,
      water: 0x1d9bd7,
      sand: 0xe5ce82,
      accent: 0xff8a3d,
    },
    environments: ["coral coast", "outback", "volcanic island", "rainforest ridge", "harbor"],
    landmarks: ["Sydney Opera House", "Great Barrier Reef", "Uluru", "Moai", "volcanic cones"],
    hazards: ["water", "sand", "rough"],
    obstacles: ["reef", "stone", "wood", "mound"],
    places: [
      { name: "Australia", fact: "Australia is both a country and the smallest continent." },
      { name: "New Zealand", fact: "New Zealand has mountains, fjords, volcanoes, and many flightless birds." },
      { name: "Fiji", fact: "Fiji is an island country in the South Pacific Ocean." },
      { name: "Papua New Guinea", fact: "Papua New Guinea has rainforests, mountains, and hundreds of languages." },
      { name: "Samoa", fact: "Samoa is made of volcanic islands in Polynesia." },
      { name: "Tonga", fact: "Tonga is an island kingdom spread across the Pacific." },
      { name: "Solomon Islands", fact: "The Solomon Islands are an archipelago northeast of Australia." },
      { name: "Vanuatu", fact: "Vanuatu is a chain of volcanic islands in the South Pacific." },
      { name: "Palau", fact: "Palau is famous for its Rock Islands and coral reefs." },
      { name: "Kiribati", fact: "Kiribati is made of low coral atolls spread across the Pacific." },
      { name: "Micronesia", fact: "Micronesia is a country of many small islands in the western Pacific." },
    ],
  },
  {
    id: "antarctica",
    name: "Antarctica",
    palette: {
      skyTop: 0xa8d9ff,
      skyBottom: 0xf3fbff,
      ground: 0xd8f3f7,
      groundDark: 0xa3cbd2,
      soil: 0x9dc2c8,
      distant: 0xb6dce8,
      mid: 0x93b7c2,
      water: 0x3aa6d4,
      sand: 0xe6edf0,
      accent: 0x2e6d9f,
    },
    environments: ["ice shelf", "research station", "glacier valley", "snow ridge", "sea ice"],
    landmarks: ["iceberg field", "South Pole marker", "research domes", "Mount Erebus", "glacier wall"],
    hazards: ["ice", "water", "rough"],
    obstacles: ["ice", "crate", "stone", "mound"],
    places: [
      { name: "Antarctica", fact: "Antarctica is the coldest continent and has no permanent cities." },
      { name: "South Pole", fact: "The South Pole is one of the two points where Earth's axis meets the surface." },
      { name: "Ross Ice Shelf", fact: "The Ross Ice Shelf is a huge floating sheet of ice." },
      { name: "McMurdo Station", fact: "McMurdo Station is a research base where scientists study the polar environment." },
      { name: "Mount Erebus", fact: "Mount Erebus is an active volcano in Antarctica." },
      { name: "Antarctic Peninsula", fact: "The Antarctic Peninsula reaches north toward South America." },
      { name: "Weddell Sea", fact: "The Weddell Sea is known for thick sea ice and very clear water." },
      { name: "Vinson Massif", fact: "Vinson Massif is the highest mountain in Antarctica." },
      { name: "Dry Valleys", fact: "The McMurdo Dry Valleys are nearly snow-free, rocky deserts." },
      { name: "Lake Vostok", fact: "Lake Vostok is a giant lake hidden deep under the Antarctic ice." },
    ],
  },
];

const PLACE_EXTRA_FACTS: Record<ContinentId, Record<string, [string, string]>> = {
  africa: {
    Egypt: ["The Pyramids of Giza stand on the edge of the Sahara Desert.", "The Nile Delta spreads into the Mediterranean Sea."],
    Kenya: ["The Great Rift Valley cuts through Kenya from north to south.", "Kenya has Indian Ocean beaches as well as high mountain areas."],
    "South Africa": ["Table Mountain rises above Cape Town near the Atlantic Ocean.", "South Africa touches both the Atlantic and Indian Oceans."],
    Morocco: ["The Atlas Mountains cross Morocco from southwest to northeast.", "The Sahara Desert reaches into eastern and southern Morocco."],
    Tanzania: ["The Serengeti is a famous grassland region in northern Tanzania.", "Tanzania has islands and beaches along the Indian Ocean."],
    Zambia: ["The Zambezi River forms part of Zambia's southern border.", "Zambia is landlocked, which means it has no ocean coastline."],
    Nigeria: ["The Niger River flows through Nigeria on its way to the Gulf of Guinea.", "Lagos is one of the largest urban areas in Africa."],
    Madagascar: ["Madagascar sits in the Indian Ocean east of mainland Africa.", "Many of Madagascar's forests and reefs are found nowhere else."],
    Ethiopia: ["Addis Ababa, the capital, sits high on a plateau.", "The Simien Mountains rise in northern Ethiopia."],
    Ghana: ["Lake Volta, one of the world's largest reservoirs, is in Ghana.", "Ghana lies just a few degrees north of the equator."],
    Namibia: ["The Namib is one of the oldest deserts on Earth.", "Namibia's western edge meets the Atlantic Ocean."],
    "DR Congo": ["The Congo River is the deepest river in the world.", "The country sits on the equator in central Africa."],
  },
  asia: {
    China: ["The Great Wall crosses mountains, deserts, and grasslands in northern China.", "The Yangtze River is the longest river in Asia."],
    Japan: ["Mount Fuji is Japan's tallest mountain and a volcanic cone.", "Japan is an island chain in the Pacific Ocean."],
    India: ["The Himalayas rise along northern India.", "The Ganges River plain is one of India's most important farming regions."],
    Thailand: ["Bangkok grew beside the Chao Phraya River.", "Thailand has rainy monsoon seasons that help grow rice."],
    Mongolia: ["Mongolia is landlocked between Russia and China.", "The Gobi Desert covers part of southern Mongolia."],
    Indonesia: ["Indonesia crosses the equator and has many tropical islands.", "Many Indonesian islands were formed by volcanoes."],
    Nepal: ["Nepal is landlocked between India and China.", "The Himalayas shape much of Nepal's landscape."],
    "South Korea": ["Seoul, the capital, sits on the Han River.", "South Korea is bordered by sea on three sides."],
    Vietnam: ["The Mekong River forms a wide delta in southern Vietnam.", "Ha Long Bay is famous for its limestone islands."],
    "Saudi Arabia": ["The Arabian Peninsula has no permanent rivers.", "Saudi Arabia borders the Red Sea and the Persian Gulf."],
    Kazakhstan: ["Wide grassy steppes cover much of Kazakhstan.", "It stretches across Central Asia between Russia and China."],
  },
  europe: {
    France: ["The Eiffel Tower stands in Paris near the Seine River.", "France includes parts of the Alps and the Pyrenees Mountains."],
    Italy: ["The Apennine Mountains run down much of Italy's peninsula.", "Rome sits near the Tiber River in central Italy."],
    "United Kingdom": ["The United Kingdom is an island country northwest of mainland Europe.", "The River Thames flows through London."],
    Netherlands: ["Canals and windmills help move water in low-lying areas.", "Some Dutch land is below sea level and protected by dikes."],
    Greece: ["The Aegean Sea lies between Greece and Turkey.", "Ancient Greek columns still stand at many historic sites."],
    Norway: ["Norway's fjords were carved by glaciers.", "Northern Norway reaches inside the Arctic Circle."],
    Spain: ["The Pyrenees Mountains separate Spain from France.", "Spain's central plateau is called the Meseta."],
    Germany: ["The Black Forest is a wooded mountain region in the southwest.", "The Alps rise along Germany's southern border."],
    Switzerland: ["Switzerland is landlocked in the middle of Europe.", "Deep lakes lie between its snowy mountains."],
    Sweden: ["Sweden lies on the Scandinavian Peninsula.", "Northern Sweden reaches above the Arctic Circle."],
    Iceland: ["Iceland has glaciers, geysers, and hot springs.", "It sits where two of Earth's tectonic plates meet."],
  },
  "north-america": {
    "United States": ["The Grand Canyon was carved over time by the Colorado River.", "The United States has deserts, forests, plains, mountains, and coasts."],
    Canada: ["Niagara Falls sits on the border between Canada and the United States.", "Canada reaches from the Atlantic Ocean to the Pacific Ocean and the Arctic."],
    Mexico: ["Mexico has ancient pyramid sites built by Maya and other civilizations.", "Mexico touches the Pacific Ocean, Gulf of Mexico, and Caribbean Sea."],
    "Costa Rica": ["Costa Rica is a narrow land bridge in Central America.", "Costa Rica has coasts on both the Pacific Ocean and Caribbean Sea."],
    Cuba: ["Havana is Cuba's capital city on the island's northern coast.", "Cuba sits where the Caribbean Sea, Gulf of Mexico, and Atlantic Ocean meet."],
    Panama: ["The Panama Canal helps ships travel between the Atlantic and Pacific Oceans.", "Panama is a narrow isthmus, or strip of land, between two seas."],
    Greenland: ["Greenland's ice sheet covers most of the island.", "Greenland lies mostly inside the Arctic Circle."],
    Guatemala: ["Lake Atitlán fills an old volcanic crater.", "Guatemala lies in Central America."],
    Jamaica: ["The Blue Mountains rise in eastern Jamaica.", "Warm beaches line much of its coast."],
    Honduras: ["Coral reefs lie off its northern Caribbean coast.", "Honduras is part of Central America."],
    "Dominican Republic": ["Pico Duarte is the highest mountain in the Caribbean.", "It lies between the Atlantic Ocean and the Caribbean Sea."],
  },
  "south-america": {
    Brazil: ["Brazil is the largest country in South America.", "Brazil has a long Atlantic Ocean coastline."],
    Peru: ["Machu Picchu was built high in the Andes Mountains.", "Peru has Pacific coast, mountain, and rainforest regions."],
    Argentina: ["The Andes Mountains line Argentina's western edge.", "Patagonia is a cool, windy region in southern Argentina."],
    Chile: ["The Atacama Desert in northern Chile is one of Earth's driest deserts.", "Chile has a very long Pacific Ocean coastline."],
    Ecuador: ["The Galapagos Islands are part of Ecuador.", "Ecuador has Pacific coast, Andes, and Amazon rainforest regions."],
    Colombia: ["The Andes split into several mountain ranges in Colombia.", "Coffee grows well in Colombia's highland climate."],
    Bolivia: ["Bolivia is landlocked in the middle of South America.", "Lake Titicaca sits high in the Andes on Bolivia's border with Peru."],
    Venezuela: ["The Orinoco River crosses the country.", "Venezuela sits on the Caribbean coast of South America."],
    Uruguay: ["The Río de la Plata lies between Uruguay and Argentina.", "Rolling grasslands cover most of the country."],
    Paraguay: ["The Paraguay River divides the country in two.", "The dry Gran Chaco plain covers the west."],
    Guyana: ["Kaieteur Falls is one of the world's most powerful waterfalls.", "Guyana sits on the Atlantic coast of South America."],
  },
  oceania: {
    Australia: ["Uluru is a giant sandstone landform in central Australia.", "The Great Barrier Reef lies off Australia's northeast coast."],
    "New Zealand": ["New Zealand has two main islands called the North Island and South Island.", "The Southern Alps run along much of the South Island."],
    Fiji: ["Fiji is made of hundreds of islands in the South Pacific.", "Coral reefs and warm ocean water surround many Fijian islands."],
    "Papua New Guinea": ["Papua New Guinea shares the island of New Guinea with Indonesia.", "High mountains and rainforests cover much of Papua New Guinea."],
    Samoa: ["Samoa's islands were formed by volcanoes.", "Samoa is part of Polynesia in the South Pacific."],
    Tonga: ["Tonga is an island kingdom made of many islands.", "Tonga sits near the International Date Line in the Pacific Ocean."],
    "Solomon Islands": ["The Solomon Islands stretch across the South Pacific northeast of Australia.", "Many Solomon Islands are covered by rainforest and coral coastlines."],
    Vanuatu: ["Some of Vanuatu's volcanoes are still active.", "Coral reefs surround many of its islands."],
    Palau: ["Palau lies in the western Pacific Ocean.", "Clear lagoons surround its green Rock Islands."],
    Kiribati: ["Kiribati is one of the lowest-lying countries on Earth.", "Its islands straddle the equator."],
    Micronesia: ["Micronesia lies north of the equator in the western Pacific.", "Reefs and lagoons surround its many islands."],
  },
  antarctica: {
    Antarctica: ["Antarctica's ice sheet holds most of Earth's fresh water.", "Scientists visit Antarctica to study ice, weather, and climate."],
    "South Pole": ["At the South Pole, every direction points north.", "The South Pole sits on a high, icy plateau."],
    "Ross Ice Shelf": ["The Ross Ice Shelf floats on the ocean while attached to Antarctica.", "Its surface is so wide that it looks like a frozen plain."],
    "McMurdo Station": ["McMurdo Station sits on Ross Island.", "Scientists use McMurdo as a base for studying the polar environment."],
    "Mount Erebus": ["Mount Erebus rises on Ross Island.", "It is one of the southernmost active volcanoes on Earth."],
    "Antarctic Peninsula": ["The Antarctic Peninsula points north toward South America.", "Many glaciers flow from the peninsula into the ocean."],
    "Weddell Sea": ["The Weddell Sea lies east of the Antarctic Peninsula.", "Sea ice can spread across much of the Weddell Sea."],
    "Vinson Massif": ["It rises near the Ellsworth Mountains.", "Climbers travel far to reach its icy summit."],
    "Dry Valleys": ["They are some of the driest places on Earth.", "Strong winds keep snow and ice from building up."],
    "Lake Vostok": ["It lies about four kilometers below the ice surface.", "It has been sealed under the ice for a very long time."],
  },
};

export const CONTINENTS = CONTINENT_CONFIGS.map(({ id, name }) => ({ id, name }));

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function mulberry32(seed: number) {
  return () => {
    let t = (seed += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function terrainYAt(points: TerrainPoint[], x: number) {
  for (let index = 0; index < points.length - 1; index += 1) {
    const a = points[index];
    const b = points[index + 1];
    if (x >= a.x && x <= b.x) {
      const t = (x - a.x) / (b.x - a.x);
      return a.y + (b.y - a.y) * t;
    }
  }
  return points[points.length - 1].y;
}

function generateTerrain(width: number, seed: number, continent: ContinentId, difficulty: number) {
  const random = mulberry32(seed);
  const points: TerrainPoint[] = [];
  const isAntarctica = continent === "antarctica";
  const base = isAntarctica ? 392 : 384;
  const amplitude = 14 + difficulty * 1.55 + (continent === "asia" || continent === "south-america" ? 12 : 0);
  const spacing = 130 + (difficulty % 3) * 12;
  const profile = (difficulty + Math.floor(random() * 7)) % 6;
  const holeOffset = [2, -28, 28, 0, -6, 22][profile];

  for (let x = 0; x <= width; x += spacing) {
    const progress = x / width;
    const wave = Math.sin(progress * Math.PI * (2.4 + difficulty * 0.04)) * amplitude;
    const shortBumps = Math.sin(progress * Math.PI * (7 + (difficulty % 4))) * amplitude * 0.34;
    const noise = (random() - 0.5) * amplitude * 1.1;
    let profileOffset = holeOffset * progress;

    if (profile === 3) {
      profileOffset += Math.sin(progress * Math.PI) * 54;
    } else if (profile === 4) {
      profileOffset -= Math.sin(progress * Math.PI) * 48;
    } else if (profile === 5) {
      profileOffset += progress > 0.48 ? 34 : progress > 0.28 ? -18 : 0;
    }

    const y = clamp(base + wave + shortBumps + noise + profileOffset, 304, 442);
    points.push({ x, y });
  }

  points[0].y = base;
  points[1].y = base;
  points[points.length - 2].y = clamp(base + holeOffset * 0.88, 314, 432);
  points[points.length - 1].y = clamp(base + holeOffset, 314, 432);
  return points;
}

function generateHazards(
  points: TerrainPoint[],
  width: number,
  hazards: HazardKind[],
  seed: number,
  difficulty: number,
) {
  const random = mulberry32(seed + 1618);
  // Holes 2-3 (right after the hazard-free tutorial) stay mostly hazard-free
  // too, so the difficulty ramp doesn't jump straight from "open fairway" to
  // "hazards everywhere" — the fuller gauntlet resumes at hole 4+.
  const count = difficulty <= 3 ? (random() > 0.75 ? 1 : 0) : 1 + Math.floor(difficulty / 7) + (random() > 0.58 ? 1 : 0);
  const result: Hazard[] = [];

  for (let index = 0; index < count; index += 1) {
    const zoneStart = 460 + index * 420 + random() * 130;
    const x = clamp(zoneStart, 410, width - 620);
    const widthValue = 112 + random() * 80 + difficulty * 1.8;
    const kind = hazards[(index + Math.floor(random() * hazards.length)) % hazards.length];
    const groundY = terrainYAt(points, x + widthValue * 0.5);

    if (groundY < 438) {
      result.push({ x, width: widthValue, kind });
    }
  }

  return result;
}

function generateProps(config: ContinentConfig, width: number, seed: number, difficulty: number, featuredLandmark: string) {
  const random = mulberry32(seed + 404);
  const result: LandmarkProp[] = [
    {
      x: clamp(width * 0.54 + (random() - 0.5) * 120, 460, width - 460),
      name: featuredLandmark,
      scale: 1.1 + Math.min(0.42, difficulty * 0.018),
    },
  ];
  const propCount = 2 + Math.min(3, Math.floor(difficulty / 5));

  for (let index = 0; index < propCount; index += 1) {
    const x = 360 + index * ((width - 720) / Math.max(1, propCount - 1)) + (random() - 0.5) * 160;
    const name = ambientPropName(config, index + difficulty);
    if (name === featuredLandmark && result.some((prop) => Math.abs(prop.x - x) < 260)) {
      continue;
    }

    result.push({
      x: clamp(x, 300, width - 320),
      name,
      scale: 0.78 + random() * 0.44,
    });
  }

  return result;
}

function ambientPropName(config: ContinentConfig, index: number) {
  const namesByContinent: Record<ContinentId, string[]> = {
    africa: ["savanna ridge", "distant highland", "acacia plain"],
    asia: ["distant mountain", "river hills", "bamboo ridge"],
    europe: ["meadow hills", "village ridge", "coastal bluff"],
    "north-america": ["park hills", "pine ridge", "canyon mesa"],
    "south-america": ["rainforest ridge", "highland slope", "river basin"],
    oceania: ["island ridge", "coral coast", "harbor hills"],
    antarctica: ["snow ridge", "ice shelf", "polar hills"],
  };

  const names = namesByContinent[config.id];
  return names[index % names.length];
}

function landmarkForPlace(config: ContinentConfig, place: PlaceFact) {
  const byContinent: Record<ContinentId, Record<string, string>> = {
    africa: {
      Egypt: "pyramids",
      Kenya: "Great Rift escarpment",
      "South Africa": "Table Mountain",
      Morocco: "Sahara dunes",
      Tanzania: "Mount Kilimanjaro",
      Zambia: "Victoria Falls",
      Nigeria: "market tents",
      Madagascar: "rainforest canopy",
      Ethiopia: "highland plateau",
      Ghana: "Atlantic coast",
      Namibia: "Namib dunes",
      "DR Congo": "Congo rainforest",
    },
    asia: {
      China: "Great Wall",
      Japan: "Mount Fuji",
      India: "Taj Mahal",
      Thailand: "Wat Arun temple",
      Mongolia: "steppe yurts",
      Indonesia: "volcanic cones",
      Nepal: "Himalaya peaks",
      "South Korea": "mountain temple",
      Vietnam: "limestone bay",
      "Saudi Arabia": "Arabian dunes",
      Kazakhstan: "open steppe",
    },
    europe: {
      France: "Eiffel Tower",
      Italy: "Colosseum",
      "United Kingdom": "Big Ben",
      Netherlands: "windmills",
      Greece: "Greek island columns",
      Norway: "fjord cliffs",
      Spain: "Spanish plateau",
      Germany: "Black Forest",
      Switzerland: "Alpine peaks",
      Sweden: "northern forest",
      Iceland: "volcanic coast",
    },
    "north-america": {
      "United States": "Grand Canyon",
      Canada: "Niagara Falls",
      Mexico: "Mayan pyramid",
      "Costa Rica": "rainforest canopy",
      Cuba: "Caribbean cove",
      Panama: "Panama canal locks",
      Greenland: "iceberg field",
      Guatemala: "volcano highlands",
      Jamaica: "Caribbean coast",
      Honduras: "reef coast",
      "Dominican Republic": "island peaks",
    },
    "south-america": {
      Brazil: "Amazon River",
      Peru: "Machu Picchu",
      Argentina: "pampas grassland",
      Chile: "Andes",
      Ecuador: "Galapagos arch",
      Colombia: "coffee hills",
      Bolivia: "salt flat",
      Venezuela: "tepui falls",
      Uruguay: "coastal plains",
      Paraguay: "river plains",
      Guyana: "rainforest falls",
    },
    oceania: {
      Australia: "Uluru",
      "New Zealand": "volcanic cones",
      Fiji: "coral coast",
      "Papua New Guinea": "rainforest ridge",
      Samoa: "coral coast",
      Tonga: "coral coast",
      "Solomon Islands": "island archipelago",
      Vanuatu: "volcanic isle",
      Palau: "rock islands",
      Kiribati: "coral atoll",
      Micronesia: "island lagoon",
    },
    antarctica: {
      Antarctica: "iceberg field",
      "South Pole": "South Pole marker",
      "Ross Ice Shelf": "ice shelf",
      "McMurdo Station": "research domes",
      "Mount Erebus": "Mount Erebus",
      "Antarctic Peninsula": "glacier wall",
      "Weddell Sea": "sea ice",
      "Vinson Massif": "ice peak",
      "Dry Valleys": "rock valley",
      "Lake Vostok": "ice sheet",
    },
  };

  return byContinent[config.id][place.name] ?? config.landmarks[0];
}

function environmentForPlace(config: ContinentConfig, place: PlaceFact) {
  const byContinent: Record<ContinentId, Record<string, string>> = {
    africa: {
      Egypt: "Nile desert",
      Kenya: "savanna",
      "South Africa": "Table Mountain highland",
      Morocco: "Sahara edge",
      Tanzania: "Kilimanjaro highland",
      Zambia: "waterfall gorge",
      Nigeria: "market delta",
      Madagascar: "rainforest",
      Ethiopia: "Ethiopian highlands",
      Ghana: "Atlantic coast",
      Namibia: "Namib desert",
      "DR Congo": "Congo rainforest",
    },
    asia: {
      China: "mountain wall",
      Japan: "volcanic island",
      India: "river plain",
      Thailand: "tropical temple",
      Mongolia: "steppe",
      Indonesia: "volcanic island",
      Nepal: "Himalaya pass",
      "South Korea": "mountain coast",
      Vietnam: "river delta",
      "Saudi Arabia": "Arabian desert",
      Kazakhstan: "Central Asian steppe",
    },
    europe: {
      France: "river city",
      Italy: "ancient city",
      "United Kingdom": "castle valley",
      Netherlands: "canal lowland",
      Greece: "coastal islands",
      Norway: "fjord valley",
      Spain: "sunny plateau",
      Germany: "river forest",
      Switzerland: "alpine peaks",
      Sweden: "lake forest",
      Iceland: "volcanic island",
    },
    "north-america": {
      "United States": "canyon rim",
      Canada: "waterfall lakes",
      Mexico: "desert ruins",
      "Costa Rica": "rainforest volcano",
      Cuba: "Caribbean coast",
      Panama: "canal crossing",
      Greenland: "ice shelf",
      Guatemala: "volcanic highlands",
      Jamaica: "Caribbean coast",
      Honduras: "Caribbean coast",
      "Dominican Republic": "island coast",
    },
    "south-america": {
      Brazil: "Amazon rainforest",
      Peru: "Andes terrace",
      Argentina: "grassland pampas",
      Chile: "Andes slope",
      Ecuador: "island coast",
      Colombia: "coffee highlands",
      Bolivia: "salt flat",
      Venezuela: "highland falls",
      Uruguay: "grassland coast",
      Paraguay: "river plains",
      Guyana: "rainforest",
    },
    oceania: {
      Australia: "outback",
      "New Zealand": "volcanic island",
      Fiji: "coral coast",
      "Papua New Guinea": "rainforest ridge",
      Samoa: "volcanic island",
      Tonga: "coral coast",
      "Solomon Islands": "island chain",
      Vanuatu: "volcanic island",
      Palau: "coral lagoon",
      Kiribati: "coral atoll",
      Micronesia: "island lagoon",
    },
    antarctica: {
      Antarctica: "iceberg field",
      "South Pole": "snow plain",
      "Ross Ice Shelf": "ice shelf",
      "McMurdo Station": "research station",
      "Mount Erebus": "polar volcano",
      "Antarctic Peninsula": "glacier valley",
      "Weddell Sea": "sea ice",
      "Vinson Massif": "ice mountains",
      "Dry Valleys": "rocky valley",
      "Lake Vostok": "ice sheet",
    },
  };

  return byContinent[config.id][place.name] ?? config.environments[0];
}

// Kenya/Tanzania obstacles all used to say "acacia root" no matter the kind or
// how many appeared on a hole — vary by kind (and rotate within a kind via
// `index`) so a busy hole doesn't read the same obstacle name three times.
const SAVANNA_OBSTACLE_NAMES: Partial<Record<ObstacleKind, string[]>> = {
  wood: ["acacia root", "thorn scrub root"],
  stone: ["sun-baked boulder", "termite mound stone"],
  mound: ["termite mound", "anthill ridge"],
};

function obstacleName(config: ContinentConfig, place: PlaceFact, kind: ObstacleKind, index = 0) {
  if (config.id === "africa") {
    if (place.name === "Egypt") return kind === "mound" ? "desert dune" : "ancient stone block";
    if (place.name === "Kenya" || place.name === "Tanzania") {
      const pool = SAVANNA_OBSTACLE_NAMES[kind] ?? ["acacia root"];
      return pool[index % pool.length];
    }
    if (place.name === "Morocco") return "sahara dune";
    if (place.name === "Madagascar") return "rainforest log";
    return kind === "crate" ? "market crate" : "savanna rock";
  }

  if (config.id === "asia") {
    if (place.name === "China") return "great wall block";
    if (place.name === "Japan") return "torii rail";
    if (place.name === "India") return "sandstone step";
    if (place.name === "Indonesia") return "volcanic stone";
    if (place.name === "Nepal") return "mountain cairn";
    return kind === "wood" ? "bamboo barrier" : "old stone marker";
  }

  if (config.id === "europe") {
    if (place.name === "Netherlands") return "windmill beam";
    if (place.name === "Italy") return "roman column";
    if (place.name === "United Kingdom") return "castle wall";
    if (place.name === "Norway") return "fjord stone";
    return kind === "crate" ? "village crate" : "cobblestone wall";
  }

  if (config.id === "north-america") {
    if (place.name === "Mexico") return "mayan stone";
    if (place.name === "Canada") return "fallen pine";
    if (place.name === "Greenland") return "ice shelf chunk";
    if (place.name === "Panama") return "canal cargo crate";
    return kind === "mound" ? "canyon ridge" : "park boulder";
  }

  if (config.id === "south-america") {
    if (place.name === "Brazil") return "rainforest log";
    if (place.name === "Peru") return "inca stone";
    if (place.name === "Chile") return "andes rock";
    if (place.name === "Bolivia") return "salt flat mound";
    return kind === "wood" ? "jungle root" : "terrace wall";
  }

  if (config.id === "oceania") {
    if (place.name === "Australia") return "red outback rock";
    if (place.name === "New Zealand") return "volcanic stone";
    if (place.name === "Fiji" || place.name === "Samoa" || place.name === "Tonga") return "coral reef";
    return kind === "wood" ? "island log" : "reef stone";
  }

  if (place.name === "McMurdo Station") return "research crate";
  if (place.name === "Mount Erebus") return "volcanic ice rock";
  return kind === "crate" ? "polar supply crate" : "ice block";
}

function obstacleKindsForPlace(config: ContinentConfig, place: PlaceFact) {
  if (config.id === "africa") {
    if (place.name === "Egypt" || place.name === "Morocco") return ["mound", "stone", "wall"] satisfies ObstacleKind[];
    if (place.name === "Madagascar") return ["wood", "stone", "mound"] satisfies ObstacleKind[];
    if (place.name === "Nigeria") return ["crate", "wood", "stone"] satisfies ObstacleKind[];
    return ["wood", "stone", "mound"] satisfies ObstacleKind[];
  }

  if (config.id === "asia") {
    if (place.name === "China") return ["wall", "stone", "wood"] satisfies ObstacleKind[];
    if (place.name === "Japan") return ["wood", "stone", "wall"] satisfies ObstacleKind[];
    if (place.name === "India" || place.name === "Mongolia") return ["stone", "mound", "wall"] satisfies ObstacleKind[];
    return ["stone", "wood", "mound"] satisfies ObstacleKind[];
  }

  if (config.id === "europe") {
    if (place.name === "United Kingdom" || place.name === "Italy") return ["wall", "stone", "crate"] satisfies ObstacleKind[];
    if (place.name === "Netherlands") return ["wood", "wall", "crate"] satisfies ObstacleKind[];
    return ["stone", "wall", "wood"] satisfies ObstacleKind[];
  }

  if (config.id === "north-america") {
    if (place.name === "Mexico") return ["stone", "wall", "mound"] satisfies ObstacleKind[];
    if (place.name === "Canada") return ["wood", "stone", "mound"] satisfies ObstacleKind[];
    if (place.name === "Greenland") return ["ice", "stone", "mound"] satisfies ObstacleKind[];
    return ["stone", "mound", "crate"] satisfies ObstacleKind[];
  }

  if (config.id === "south-america") {
    if (place.name === "Brazil" || place.name === "Colombia") return ["wood", "stone", "wall"] satisfies ObstacleKind[];
    if (place.name === "Peru") return ["wall", "stone", "mound"] satisfies ObstacleKind[];
    return ["stone", "mound", "wood"] satisfies ObstacleKind[];
  }

  if (config.id === "oceania") {
    if (place.name === "Fiji" || place.name === "Samoa" || place.name === "Tonga" || place.name === "Solomon Islands") {
      return ["reef", "wood", "stone"] satisfies ObstacleKind[];
    }
    if (place.name === "Australia") return ["stone", "mound", "wood"] satisfies ObstacleKind[];
    return ["stone", "wood", "reef"] satisfies ObstacleKind[];
  }

  return ["ice", "crate", "stone"] satisfies ObstacleKind[];
}

function generateObstacles(
  config: ContinentConfig,
  place: PlaceFact,
  width: number,
  seed: number,
  difficulty: number,
) {
  const random = mulberry32(seed + 808);
  // More obstacles for a busier, more challenging course (was 1-3): ~2 on
  // early holes up to ~5 on the hardest. Set-piece features add even more on
  // top. Holes 2-3 ease down to a single obstacle right after the
  // hazard-free tutorial hole — the fuller gauntlet resumes at hole 4+.
  const desired = difficulty <= 3 ? 1 : Math.min(5, 2 + Math.floor((difficulty - 4) / 4));
  const result: CourseObstacle[] = [];
  const obstacleKinds = obstacleKindsForPlace(config, place);

  // Two playable approach corridors — left of and right of the central
  // set-piece, and clear of the putting green — so obstacles survive the
  // set-piece-lane cull and never block the cup. Each corridor is divided into
  // fixed-width slots (one obstacle each) so obstacles never overlap and always
  // leave a gap the ball can pass through, keeping every hole completable.
  const MAX_OB_W = 120;
  const SLOT = 185;
  const center = width * 0.5;
  const holeX = width - 205;
  const corridors = [
    { start: 322, end: center - 330 - MAX_OB_W },
    { start: center + 350, end: holeX - 150 - MAX_OB_W },
  ].filter((corridor) => corridor.end - corridor.start > 100);

  const slots: { start: number; width: number }[] = [];
  for (const corridor of corridors) {
    const span = corridor.end - corridor.start;
    const slotCount = Math.max(1, Math.floor(span / SLOT));
    const slotWidth = span / slotCount;
    for (let i = 0; i < slotCount; i += 1) {
      slots.push({ start: corridor.start + i * slotWidth, width: slotWidth });
    }
  }

  const count = Math.min(desired, slots.length);
  for (let index = 0; index < count; index += 1) {
    // Spread the chosen obstacles evenly across the available slots.
    const slot = slots[Math.floor((index * slots.length) / count)];
    const kind = obstacleKinds[(index + difficulty + Math.floor(random() * obstacleKinds.length)) % obstacleKinds.length];
    const widthValue = kind === "wall" ? 54 + random() * 16 : kind === "wood" ? 86 + random() * 26 : 58 + random() * 34;
    const x = slot.start + random() * Math.max(0, slot.width - widthValue);
    const height =
      kind === "wall" ? 52 + difficulty * 0.7 : kind === "mound" ? 28 + difficulty * 0.35 : 34 + random() * 16 + difficulty * 0.35;

    result.push({
      x,
      width: widthValue,
      height: clamp(height, 24, 68),
      kind,
      name: obstacleName(config, place, kind, index),
    });
  }

  return result;
}

function addSetPieceFeatures(
  config: ContinentConfig,
  place: PlaceFact,
  landmark: string,
  width: number,
  hazards: Hazard[],
  obstacles: CourseObstacle[],
  props: LandmarkProp[],
) {
  const center = width * 0.5;
  const clearStart = center - 330;
  const clearEnd = center + 330;
  const overlapsSetPieceLane = (x: number, itemWidth: number) => x <= clearEnd && x + itemWidth >= clearStart;

  for (let index = obstacles.length - 1; index >= 0; index -= 1) {
    if (overlapsSetPieceLane(obstacles[index].x, obstacles[index].width)) {
      obstacles.splice(index, 1);
    }
  }

  for (let index = hazards.length - 1; index >= 0; index -= 1) {
    if (overlapsSetPieceLane(hazards[index].x, hazards[index].width)) {
      hazards.splice(index, 1);
    }
  }

  if (config.id === "africa" && place.name === "Egypt") {
    obstacles.push({
      x: center - 118,
      width: 236,
      height: 132,
      kind: "pyramid",
      name: "Great Pyramid",
    });
    hazards.push({ x: center - 285, width: 138, kind: "sand" }, { x: center + 150, width: 132, kind: "sand" });
    props.push({ x: center + 20, name: "pyramids", scale: 1.75 });
  }

  if (config.id === "africa" && (place.name === "Kenya" || place.name === "Tanzania")) {
    hazards.push({ x: center - 180, width: 170, kind: "rough" });
    obstacles.push({ x: center + 80, width: 138, height: 38, kind: "wood", name: "acacia root" });
    props.push({ x: center - 60, name: "baobab grove", scale: 1.45 }, { x: center + 210, name: "Great Rift escarpment", scale: 1.25 });
  }

  if (config.id === "africa" && place.name === "South Africa") {
    obstacles.push({ x: center - 118, width: 236, height: 46, kind: "stone", name: "Table Mountain ledge" });
    props.push({ x: center, name: "Table Mountain", scale: 1.65 });
  }

  if (config.id === "africa" && place.name === "Morocco") {
    hazards.push({ x: center - 210, width: 180, kind: "sand" }, { x: center + 70, width: 170, kind: "sand" });
    obstacles.push({ x: center - 38, width: 156, height: 42, kind: "mound", name: "sahara dune" });
    props.push({ x: center + 44, name: "Sahara dunes", scale: 1.55 });
  }

  if (config.id === "africa" && place.name === "Madagascar") {
    hazards.push({ x: center - 160, width: 210, kind: "rough" });
    obstacles.push({ x: center + 92, width: 154, height: 36, kind: "wood", name: "rainforest log" });
    props.push({ x: center - 30, name: "rainforest canopy", scale: 1.42 });
  }

  if (config.id === "africa" && place.name === "Nigeria") {
    obstacles.push(
      { x: center - 130, width: 60, height: 46, kind: "crate", name: "market crate" },
      { x: center + 18, width: 64, height: 52, kind: "crate", name: "market crate" },
    );
    props.push({ x: center + 150, name: "market tents", scale: 1.3 });
  }

  if (config.id === "africa" && landmark.includes("Victoria Falls")) {
    hazards.push({ x: center - 135, width: 270, kind: "water" });
    props.push({ x: center, name: "Victoria Falls", scale: 1.95 });
    obstacles.push(
      { x: center - 205, width: 54, height: 92, kind: "stone", name: "basalt cliff" },
      { x: center + 158, width: 54, height: 86, kind: "stone", name: "basalt cliff" },
    );
  }

  if (config.id === "asia" && place.name === "China") {
    obstacles.push({ x: center - 108, width: 216, height: 76, kind: "wall", name: "Great Wall crossing" });
    props.push({ x: center + 42, name: "Great Wall", scale: 1.45 });
  }

  if (config.id === "asia" && place.name === "Japan") {
    hazards.push({ x: center - 210, width: 128, kind: "water" });
    obstacles.push({ x: center + 60, width: 112, height: 42, kind: "wood", name: "torii rail" });
    props.push({ x: center - 30, name: "Mount Fuji", scale: 1.65 }, { x: center + 180, name: "torii gate", scale: 1.2 });
  }

  if (config.id === "asia" && place.name === "India") {
    hazards.push({ x: center - 165, width: 130, kind: "water" }, { x: center + 105, width: 116, kind: "sand" });
    obstacles.push({ x: center - 18, width: 96, height: 46, kind: "wall", name: "sandstone step" });
    props.push({ x: center + 30, name: "Taj Mahal", scale: 1.45 });
  }

  if (config.id === "asia" && place.name === "Thailand") {
    hazards.push({ x: center - 180, width: 160, kind: "water" }, { x: center + 110, width: 170, kind: "rough" });
    obstacles.push({ x: center - 12, width: 70, height: 62, kind: "stone", name: "temple stone" });
    props.push({ x: center + 24, name: "Wat Arun temple", scale: 1.45 });
  }

  if (config.id === "asia" && place.name === "Mongolia") {
    hazards.push({ x: center - 210, width: 190, kind: "rough" });
    obstacles.push({ x: center + 48, width: 150, height: 34, kind: "mound", name: "steppe ridge" });
    props.push({ x: center - 12, name: "steppe yurts", scale: 1.35 });
  }

  if (config.id === "asia" && place.name === "Indonesia") {
    hazards.push({ x: center - 225, width: 170, kind: "water" }, { x: center + 128, width: 120, kind: "rough" });
    obstacles.push({ x: center - 8, width: 84, height: 64, kind: "stone", name: "volcanic stone" });
    props.push({ x: center + 30, name: "volcanic cones", scale: 1.55 });
  }

  if (config.id === "asia" && place.name === "Nepal") {
    hazards.push({ x: center - 180, width: 128, kind: "ice" });
    obstacles.push({ x: center + 45, width: 92, height: 72, kind: "stone", name: "mountain cairn" });
    props.push({ x: center - 10, name: "Himalaya peaks", scale: 1.75 });
  }

  if (config.id === "europe" && place.name === "France") {
    hazards.push({ x: center - 220, width: 150, kind: "water" });
    obstacles.push({ x: center + 82, width: 66, height: 50, kind: "stone", name: "Paris bridge pier" });
    props.push({ x: center + 20, name: "Eiffel Tower", scale: 1.6 });
  }

  if (config.id === "europe" && place.name === "Italy") {
    obstacles.push(
      { x: center - 132, width: 72, height: 58, kind: "wall", name: "roman column" },
      { x: center + 52, width: 82, height: 58, kind: "wall", name: "roman column" },
    );
    props.push({ x: center, name: "Colosseum", scale: 1.45 });
  }

  if (config.id === "europe" && place.name === "United Kingdom") {
    hazards.push({ x: center - 205, width: 132, kind: "water" });
    obstacles.push({ x: center + 60, width: 132, height: 64, kind: "wall", name: "castle wall" });
    props.push({ x: center + 12, name: "Big Ben", scale: 1.45 });
  }

  if (config.id === "europe" && place.name === "Netherlands") {
    hazards.push({ x: center - 245, width: 156, kind: "water" }, { x: center + 125, width: 140, kind: "water" });
    obstacles.push({ x: center - 10, width: 116, height: 34, kind: "wood", name: "windmill beam" });
    props.push({ x: center + 26, name: "windmills", scale: 1.45 });
  }

  if (config.id === "europe" && place.name === "Greece") {
    hazards.push({ x: center - 210, width: 170, kind: "water" }, { x: center + 158, width: 128, kind: "sand" });
    obstacles.push({ x: center + 20, width: 52, height: 62, kind: "stone", name: "Greek column" });
    props.push({ x: center - 24, name: "Greek island columns", scale: 1.35 });
  }

  if (config.id === "europe" && place.name === "Norway") {
    hazards.push({ x: center - 150, width: 250, kind: "water" });
    obstacles.push(
      { x: center - 220, width: 56, height: 82, kind: "stone", name: "fjord stone" },
      { x: center + 125, width: 58, height: 84, kind: "stone", name: "fjord stone" },
    );
    props.push({ x: center + 12, name: "fjord cliffs", scale: 1.55 });
  }

  if (config.id === "europe" && place.name === "Spain") {
    hazards.push({ x: center - 190, width: 146, kind: "sand" }, { x: center + 110, width: 152, kind: "rough" });
    obstacles.push({ x: center - 18, width: 118, height: 42, kind: "wall", name: "plateau wall" });
    props.push({ x: center + 20, name: "Spanish plateau", scale: 1.35 });
  }

  if (config.id === "north-america" && landmark.includes("Grand Canyon")) {
    hazards.push({ x: center - 118, width: 236, kind: "rough" });
    props.push({ x: center, name: "Grand Canyon", scale: 1.55 });
    obstacles.push({ x: center + 120, width: 130, height: 44, kind: "mound", name: "canyon ridge" });
  }

  if (config.id === "north-america" && place.name === "United States" && landmark.includes("Statue")) {
    hazards.push({ x: center - 205, width: 170, kind: "water" });
    obstacles.push({ x: center + 82, width: 64, height: 58, kind: "stone", name: "harbor pedestal" });
    props.push({ x: center + 24, name: "Statue of Liberty", scale: 1.4 });
  }

  if (config.id === "north-america" && place.name === "Canada") {
    hazards.push({ x: center - 135, width: 270, kind: "water" });
    obstacles.push({ x: center + 168, width: 122, height: 34, kind: "wood", name: "fallen pine" });
    props.push({ x: center, name: "Niagara Falls", scale: 1.6 });
  }

  if (config.id === "north-america" && place.name === "Mexico") {
    hazards.push({ x: center - 248, width: 140, kind: "sand" });
    obstacles.push({ x: center - 108, width: 216, height: 106, kind: "pyramid", name: "Mayan pyramid" });
    props.push({ x: center + 18, name: "Mayan pyramid", scale: 1.45 });
  }

  if (config.id === "north-america" && place.name === "Costa Rica") {
    hazards.push({ x: center - 190, width: 210, kind: "rough" }, { x: center + 142, width: 118, kind: "water" });
    obstacles.push({ x: center + 38, width: 136, height: 35, kind: "wood", name: "rainforest log" });
    props.push({ x: center - 20, name: "rainforest canopy", scale: 1.45 });
  }

  if (config.id === "north-america" && place.name === "Cuba") {
    hazards.push({ x: center - 230, width: 176, kind: "water" }, { x: center + 125, width: 134, kind: "sand" });
    obstacles.push({ x: center + 10, width: 108, height: 34, kind: "reef", name: "coral reef" });
    props.push({ x: center + 15, name: "Caribbean cove", scale: 1.35 });
  }

  if (config.id === "north-america" && place.name === "Panama") {
    hazards.push({ x: center - 150, width: 300, kind: "water" });
    obstacles.push(
      { x: center - 220, width: 56, height: 54, kind: "crate", name: "canal cargo crate" },
      { x: center + 170, width: 58, height: 56, kind: "crate", name: "canal cargo crate" },
    );
    props.push({ x: center, name: "Panama canal locks", scale: 1.35 });
  }

  if (config.id === "north-america" && place.name === "Greenland") {
    hazards.push({ x: center - 180, width: 145, kind: "ice" }, { x: center + 120, width: 140, kind: "water" });
    obstacles.push({ x: center + 6, width: 116, height: 78, kind: "ice", name: "ice shelf chunk" });
    props.push({ x: center + 16, name: "iceberg field", scale: 1.6 });
  }

  if (config.id === "south-america" && place.name === "Peru") {
    obstacles.push(
      { x: center - 145, width: 86, height: 58, kind: "wall", name: "Inca terrace" },
      { x: center + 26, width: 94, height: 72, kind: "wall", name: "Inca terrace" },
    );
    props.push({ x: center - 20, name: "Machu Picchu", scale: 1.35 });
  }

  if (config.id === "south-america" && place.name === "Brazil") {
    hazards.push({ x: center - 190, width: 240, kind: "water" }, { x: center + 135, width: 154, kind: "rough" });
    obstacles.push({ x: center + 58, width: 148, height: 34, kind: "wood", name: "rainforest log" });
    props.push({ x: center - 10, name: "Amazon River", scale: 1.45 }, { x: center + 210, name: "Christ the Redeemer", scale: 1.2 });
  }

  if (config.id === "south-america" && place.name === "Argentina") {
    hazards.push({ x: center - 205, width: 250, kind: "rough" });
    obstacles.push({ x: center + 94, width: 162, height: 30, kind: "mound", name: "pampas rise" });
    props.push({ x: center + 16, name: "pampas grassland", scale: 1.35 });
  }

  if (config.id === "south-america" && place.name === "Chile") {
    hazards.push({ x: center - 198, width: 135, kind: "sand" });
    obstacles.push({ x: center + 26, width: 104, height: 82, kind: "stone", name: "andes rock" });
    props.push({ x: center - 10, name: "Andes", scale: 1.75 });
  }

  if (config.id === "south-america" && place.name === "Ecuador") {
    hazards.push({ x: center - 220, width: 190, kind: "water" });
    obstacles.push({ x: center + 78, width: 116, height: 42, kind: "reef", name: "Galapagos arch" });
    props.push({ x: center + 22, name: "Galapagos arch", scale: 1.45 });
  }

  if (config.id === "south-america" && place.name === "Colombia") {
    hazards.push({ x: center - 190, width: 188, kind: "rough" }, { x: center + 135, width: 122, kind: "water" });
    obstacles.push({ x: center + 28, width: 132, height: 34, kind: "wood", name: "jungle root" });
    props.push({ x: center + 12, name: "coffee hills", scale: 1.35 });
  }

  if (config.id === "south-america" && place.name === "Bolivia") {
    hazards.push({ x: center - 230, width: 172, kind: "sand" }, { x: center + 108, width: 158, kind: "sand" });
    obstacles.push({ x: center - 22, width: 156, height: 32, kind: "mound", name: "salt flat mound" });
    props.push({ x: center + 24, name: "salt flat", scale: 1.45 });
  }

  if (config.id === "oceania" && place.name === "Australia") {
    obstacles.push({ x: center - 110, width: 220, height: 62, kind: "mound", name: "Uluru red rock" });
    hazards.push({ x: center - 260, width: 128, kind: "sand" });
    props.push({ x: center, name: "Uluru", scale: 1.65 });
  }

  if (config.id === "oceania" && place.name === "New Zealand") {
    hazards.push({ x: center - 178, width: 145, kind: "water" }, { x: center + 120, width: 120, kind: "rough" });
    obstacles.push({ x: center + 16, width: 94, height: 66, kind: "stone", name: "volcanic stone" });
    props.push({ x: center - 10, name: "volcanic cones", scale: 1.55 });
  }

  if (config.id === "oceania" && place.name === "Papua New Guinea") {
    hazards.push({ x: center - 210, width: 210, kind: "rough" }, { x: center + 145, width: 122, kind: "water" });
    obstacles.push({ x: center + 30, width: 132, height: 34, kind: "wood", name: "rainforest log" });
    props.push({ x: center + 12, name: "rainforest ridge", scale: 1.4 });
  }

  if (config.id === "oceania" && (place.name === "Fiji" || place.name === "Samoa" || place.name === "Tonga" || place.name === "Solomon Islands")) {
    hazards.push({ x: center - 235, width: 180, kind: "water" }, { x: center + 130, width: 156, kind: "sand" });
    obstacles.push({ x: center - 8, width: 130, height: 40, kind: "reef", name: "coral reef" });
    props.push({ x: center + 18, name: place.name === "Solomon Islands" ? "island archipelago" : "coral coast", scale: 1.35 });
  }

  if (config.id === "oceania" && landmark.includes("Moai")) {
    obstacles.push({ x: center + 90, width: 62, height: 78, kind: "stone", name: "Moai stone" });
    props.push({ x: center + 30, name: "Moai", scale: 1.45 });
  }

  if (config.id === "antarctica" && (landmark.includes("glacier") || landmark.includes("iceberg"))) {
    obstacles.push({ x: center - 95, width: 190, height: 96, kind: "ice", name: "glacier wall" });
    hazards.push({ x: center + 165, width: 150, kind: "ice" });
    props.push({ x: center + 20, name: "glacier wall", scale: 1.6 });
  }

  if (config.id === "antarctica" && place.name === "South Pole") {
    hazards.push({ x: center - 200, width: 142, kind: "ice" });
    obstacles.push({ x: center + 68, width: 58, height: 50, kind: "crate", name: "polar marker crate" });
    props.push({ x: center + 20, name: "South Pole marker", scale: 1.45 });
  }

  if (config.id === "antarctica" && place.name === "Ross Ice Shelf") {
    hazards.push({ x: center - 210, width: 165, kind: "ice" }, { x: center + 128, width: 142, kind: "water" });
    obstacles.push({ x: center + 12, width: 128, height: 64, kind: "ice", name: "ice shelf chunk" });
    props.push({ x: center + 8, name: "ice shelf", scale: 1.55 });
  }

  if (config.id === "antarctica" && place.name === "McMurdo Station") {
    hazards.push({ x: center - 190, width: 140, kind: "ice" });
    obstacles.push(
      { x: center - 18, width: 62, height: 50, kind: "crate", name: "research crate" },
      { x: center + 92, width: 64, height: 48, kind: "crate", name: "research crate" },
    );
    props.push({ x: center + 10, name: "research domes", scale: 1.45 });
  }

  if (config.id === "antarctica" && place.name === "Mount Erebus") {
    hazards.push({ x: center - 205, width: 158, kind: "rough" }, { x: center + 130, width: 135, kind: "ice" });
    obstacles.push({ x: center + 12, width: 112, height: 74, kind: "stone", name: "volcanic ice rock" });
    props.push({ x: center + 4, name: "Mount Erebus", scale: 1.6 });
  }

  if (config.id === "antarctica" && (place.name === "Antarctic Peninsula" || place.name === "Weddell Sea")) {
    hazards.push({ x: center - 225, width: 170, kind: "water" }, { x: center + 122, width: 145, kind: "ice" });
    obstacles.push({ x: center + 4, width: 108, height: 70, kind: "ice", name: "sea ice block" });
    props.push({ x: center + 18, name: place.name === "Weddell Sea" ? "sea ice" : "iceberg field", scale: 1.5 });
  }
}

function factsForPlace(config: ContinentConfig, place: PlaceFact, repeat = 0) {
  const extras = PLACE_EXTRA_FACTS[config.id][place.name] ?? [];
  const all = [place.fact, ...extras].slice(0, 3);
  if (all.length <= 1 || repeat <= 0) {
    return all;
  }

  // Each continent only has 7-8 countries but 20 holes, so countries repeat.
  // Lead with a different fact on each repeat visit so the lesson stays fresh.
  const shift = repeat % all.length;
  return [...all.slice(shift), ...all.slice(0, shift)];
}

function slugForAsset(value: string) {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

function imageKeyForPlace(config: ContinentConfig, place: PlaceFact) {
  return `${config.id}-${slugForAsset(place.name)}`;
}

const GREEN_HALF_WIDTH = 120;

// Flatten a putting "green" centered on the cup so the ball can come to rest
// next to the hole. Without this the cup often lands on a slope steep enough
// that the ball can never settle, and it rolls back down away from the hole.
function carveGreen(points: TerrainPoint[], holeX: number) {
  const cupY = terrainYAt(points, holeX);
  const left = holeX - GREEN_HALF_WIDTH;
  const right = holeX + GREEN_HALF_WIDTH;
  const kept = points.filter((point) => point.x <= left - 1 || point.x >= right + 1);
  kept.push({ x: left, y: cupY }, { x: holeX, y: cupY }, { x: right, y: cupY });
  kept.sort((a, b) => a.x - b.x);
  return kept;
}

// A short, gentle, hazard-free first hole. New players (often young kids) get
// to learn the slingshot aim before any pyramids or water show up.
function tutorialTerrain(width: number): TerrainPoint[] {
  const base = 384;
  const points: TerrainPoint[] = [];
  for (let x = 0; x <= width; x += 130) {
    points.push({ x, y: base + Math.sin((x / width) * Math.PI * 2) * 6 });
  }
  if (points[points.length - 1].x < width) {
    points.push({ x: width, y: base });
  }
  return points;
}

export function createWorldLevels(): CourseLevel[] {
  const levels: CourseLevel[] = [];

  CONTINENT_CONFIGS.forEach((config, continentIndex) => {
    for (let hole = 1; hole <= 20; hole += 1) {
      const globalIndex = continentIndex * 20 + hole - 1;
      const isTutorial = globalIndex === 0;
      const seed = (continentIndex + 1) * 1000 + hole * 97;
      // The tutorial is gentle (flat, no hazards/obstacles) but long enough that
      // it takes two comfortable shots — only a near-perfect drive can ace it, so
      // a hole-in-one stays a rare, skillful reward instead of the default.
      const width = isTutorial ? 1650 : 1900 + hole * 26 + continentIndex * 45;
      const holeX = width - 205;
      const baseTerrain = isTutorial ? tutorialTerrain(width) : generateTerrain(width, seed, config.id, hole);
      const terrain = carveGreen(baseTerrain, holeX);
      const place = config.places[(hole - 1) % config.places.length];
      const repeat = Math.floor((hole - 1) / config.places.length);
      const landmark = landmarkForPlace(config, place);
      const facts = factsForPlace(config, place, repeat);
      const par = hole % 5 === 0 ? 4 : hole % 9 === 0 ? 5 : 3;
      const hazards = isTutorial ? [] : generateHazards(terrain, width, config.hazards, seed, hole);
      const obstacles = isTutorial ? [] : generateObstacles(config, place, width, seed, hole);
      const props = generateProps(config, width, seed, hole, landmark);
      if (!isTutorial) {
        addSetPieceFeatures(config, place, landmark, width, hazards, obstacles, props);
      }

      levels.push({
        id: `${config.id}-${hole}`,
        globalIndex,
        continent: config.id,
        continentName: config.name,
        holeInContinent: hole,
        country: place.name,
        fact: facts[0],
        facts,
        imageKey: imageKeyForPlace(config, place),
        environment: environmentForPlace(config, place),
        landmark,
        par,
        width,
        teeX: 142,
        holeX,
        terrain,
        hazards,
        obstacles,
        props,
        palette: config.palette,
      });
    }
  });

  return levels;
}

export function levelIndexFor(continent: ContinentId, holeInContinent: number) {
  const continentIndex = CONTINENTS.findIndex((item) => item.id === continent);
  return Math.max(0, continentIndex) * 20 + clamp(holeInContinent, 1, 20) - 1;
}
