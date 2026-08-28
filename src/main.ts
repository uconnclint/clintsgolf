// Copyright (c) 2026 Clint McLeod. All rights reserved.
// Copyright (c) 2026 Clint McLeod. All rights reserved.
import Phaser from "phaser";
import "./style.css";
import {
  CONTINENTS,
  type ContinentId,
  type CourseLevel,
  type CourseObstacle,
  type Hazard,
  createWorldLevels,
  levelIndexFor,
} from "./levels";
import { createGameContext } from "../engine/core/context.js";
import { installResizeGuards } from "../engine/phaser/scale.js";
import { celebrate, tryAgain, burst, shake } from "../engine/phaser/juice.js";

const WORLD_LEVELS = createWorldLevels();
const VIEW_HEIGHT = 540;
const BALL_RADIUS = 13;
const GRAVITY = 980;
const MAX_AIM_PULL = 170;
const MIN_SHOT_PULL = 12;
// Tuned so a full-power shot carries ~1400px: the longest hole is reachable in
// roughly two strong shots, and the short tutorial hole can be aced.
const SHOT_IMPULSE = 5.9;
const AIR_DRAG = 0.9935;
const CUP_RADIUS = 24;
const CUP_CAPTURE_SPEED = 520;
const LANDMARK_SPRITE_HEIGHT = 180;
const UNLOCK_STORAGE_KEY = "clints-geography-golf:max-unlocked";
const COMPLETED_STORAGE_KEY = "clints-geography-golf:completed-levels";
const ACHIEVEMENT_STORAGE_KEY = "clints-geography-golf:achievements";
const BEST_SCORE_STORAGE_KEY = "clints-geography-golf:best-scores";

interface BallState {
  x: number;
  y: number;
  vx: number;
  vy: number;
}

interface HudState {
  level: CourseLevel;
  strokes: number;
  power: number;
  message?: {
    title: string;
    body: string;
    hidden?: boolean;
    durationMs?: number;
    // Set only on the hole-complete message: the hole-out itself happened
    // inside the same gesture chain as the shot that sank it, so it's safe to
    // start speech here the way a fresh button tap would.
    autoRead?: boolean;
  };
}

interface AchievementContext {
  level?: CourseLevel;
  strokes?: number;
}

interface Achievement {
  id: string;
  title: string;
  description: string;
  badgeIndex: number;
  isUnlocked: (context?: AchievementContext) => boolean;
}

function getElement<T extends HTMLElement>(id: string) {
  const element = document.getElementById(id);
  if (!element) {
    throw new Error(`Missing element #${id}`);
  }
  return element as T;
}

function sampleTerrain(points: CourseLevel["terrain"], x: number) {
  if (x <= points[0].x) {
    return points[0].y;
  }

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

function sampleSlope(points: CourseLevel["terrain"], x: number) {
  for (let index = 0; index < points.length - 1; index += 1) {
    const a = points[index];
    const b = points[index + 1];
    if (x >= a.x && x <= b.x) {
      return (b.y - a.y) / (b.x - a.x);
    }
  }
  return 0;
}

function colorForHazard(level: CourseLevel, hazard: Hazard) {
  if (hazard.kind === "sand") {
    return level.palette.sand;
  }
  if (hazard.kind === "ice") {
    return 0xdaf8ff;
  }
  if (hazard.kind === "rough") {
    return level.palette.groundDark;
  }
  return level.palette.water;
}

function colorForObstacle(level: CourseLevel, obstacle: CourseObstacle) {
  if (obstacle.kind === "pyramid") return 0xd7a64f;
  if (obstacle.kind === "ice") return 0xdaf8ff;
  if (obstacle.kind === "reef") return 0xffb58a;
  if (obstacle.kind === "wood") return 0x755131;
  if (obstacle.kind === "crate") return 0xb26d35;
  if (obstacle.kind === "mound") return level.palette.sand;
  if (obstacle.kind === "wall") return 0x8a7058;
  return 0x6d7373;
}

function clampLevelIndex(index: number) {
  return Phaser.Math.Clamp(index, 0, WORLD_LEVELS.length - 1);
}

// Tiny synthesized sound effects — no audio files to download. The context is
// created lazily inside a user-gesture call chain so iPad Safari allows it.
let audioContext: AudioContext | undefined;

// Shared engine context (clint-engine docs/CONTRACTS.md). This migration round only
// wires up ctx.settings (mute + read-aloud persistence, near the HUD controls below) —
// ctx.save/audio/speech stay unused: the legacy clints-geography-golf:* progress keys
// are NOT part of this migration and must keep living untouched in their own local
// storage (no legacySaveKeys passed, so ctx.save never sees or adopts them).
const ctx = createGameContext({ gameId: "clintsgolf" });

function playTone(startFreq: number, endFreq: number, durationMs: number, type: OscillatorType, volume: number, delayMs = 0) {
  if (ctx.settings.get("muted")) {
    return;
  }

  try {
    audioContext ??= new AudioContext();
    if (audioContext.state === "suspended") {
      void audioContext.resume();
    }
    const start = audioContext.currentTime + delayMs / 1000;
    const end = start + durationMs / 1000;
    const osc = audioContext.createOscillator();
    const gain = audioContext.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(startFreq, start);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), end);
    gain.gain.setValueAtTime(volume, start);
    gain.gain.exponentialRampToValueAtTime(0.0001, end);
    osc.connect(gain).connect(audioContext.destination);
    osc.start(start);
    osc.stop(end);
  } catch {
    // Audio unavailable — stay silent.
  }
}

const sfx = {
  shot: () => playTone(300, 170, 110, "triangle", 0.12),
  hole: () => {
    playTone(660, 660, 130, "sine", 0.12);
    playTone(880, 880, 220, "sine", 0.12, 140);
  },
  splash: () => playTone(260, 60, 320, "sine", 0.13),
  // A quick, thin sawtooth sweep reads as a "swish" through thick grass.
  rough: () => playTone(420, 110, 140, "sawtooth", 0.055),
};

// Emoji flags render natively on iPads, Chromebooks, and macOS.
// Places without a country flag (Antarctica research areas) share 🇦🇶.
const COUNTRY_FLAGS: Record<string, string> = {
  Egypt: "🇪🇬",
  Kenya: "🇰🇪",
  "South Africa": "🇿🇦",
  Morocco: "🇲🇦",
  Tanzania: "🇹🇿",
  Zambia: "🇿🇲",
  Nigeria: "🇳🇬",
  Madagascar: "🇲🇬",
  China: "🇨🇳",
  Japan: "🇯🇵",
  India: "🇮🇳",
  Thailand: "🇹🇭",
  Mongolia: "🇲🇳",
  Indonesia: "🇮🇩",
  Nepal: "🇳🇵",
  France: "🇫🇷",
  Italy: "🇮🇹",
  "United Kingdom": "🇬🇧",
  Netherlands: "🇳🇱",
  Greece: "🇬🇷",
  Norway: "🇳🇴",
  Spain: "🇪🇸",
  "United States": "🇺🇸",
  Canada: "🇨🇦",
  Mexico: "🇲🇽",
  "Costa Rica": "🇨🇷",
  Cuba: "🇨🇺",
  Panama: "🇵🇦",
  Greenland: "🇬🇱",
  Brazil: "🇧🇷",
  Peru: "🇵🇪",
  Argentina: "🇦🇷",
  Chile: "🇨🇱",
  Ecuador: "🇪🇨",
  Colombia: "🇨🇴",
  Bolivia: "🇧🇴",
  Australia: "🇦🇺",
  "New Zealand": "🇳🇿",
  Fiji: "🇫🇯",
  "Papua New Guinea": "🇵🇬",
  Samoa: "🇼🇸",
  Tonga: "🇹🇴",
  "Solomon Islands": "🇸🇧",
  Antarctica: "🇦🇶",
  "South Pole": "🇦🇶",
  "Ross Ice Shelf": "🇦🇶",
  "McMurdo Station": "🇦🇶",
  "Mount Erebus": "🇦🇶",
  "Antarctic Peninsula": "🇦🇶",
  "Weddell Sea": "🇦🇶",
  "Vinson Massif": "🇦🇶",
  "Dry Valleys": "🇦🇶",
  "Lake Vostok": "🇦🇶",
  Ethiopia: "🇪🇹",
  Ghana: "🇬🇭",
  Namibia: "🇳🇦",
  "DR Congo": "🇨🇩",
  "South Korea": "🇰🇷",
  Vietnam: "🇻🇳",
  "Saudi Arabia": "🇸🇦",
  Kazakhstan: "🇰🇿",
  Germany: "🇩🇪",
  Switzerland: "🇨🇭",
  Sweden: "🇸🇪",
  Iceland: "🇮🇸",
  Guatemala: "🇬🇹",
  Jamaica: "🇯🇲",
  Honduras: "🇭🇳",
  "Dominican Republic": "🇩🇴",
  Venezuela: "🇻🇪",
  Uruguay: "🇺🇾",
  Paraguay: "🇵🇾",
  Guyana: "🇬🇾",
  Vanuatu: "🇻🇺",
  Palau: "🇵🇼",
  Kiribati: "🇰🇮",
  Micronesia: "🇫🇲",
};

// Managed school devices can block storage entirely, which makes even reading
// window.localStorage throw. Progress simply doesn't persist in that case.
function storageGet(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function storageSet(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Storage unavailable — skip persisting.
  }
}

function loadMaxUnlockedIndex() {
  const rawValue = storageGet(UNLOCK_STORAGE_KEY);
  const storedIndex = rawValue ? Number(rawValue) : 0;
  return Number.isFinite(storedIndex) ? clampLevelIndex(storedIndex) : 0;
}

let maxUnlockedIndex = loadMaxUnlockedIndex();

function completedHoleCount() {
  return completedLevels.size;
}

function loadCompletedLevels() {
  const rawValue = storageGet(COMPLETED_STORAGE_KEY);
  if (rawValue) {
    try {
      const parsed = JSON.parse(rawValue) as unknown;
      if (Array.isArray(parsed)) {
        return new Set(parsed.filter((item): item is number => Number.isInteger(item)).map(clampLevelIndex));
      }
    } catch {
      // Fall through to deriving from old unlock-only progress.
    }
  }

  return new Set(Array.from({ length: maxUnlockedIndex }, (_, index) => index));
}

function saveCompletedLevels() {
  storageSet(COMPLETED_STORAGE_KEY, JSON.stringify(Array.from(completedLevels)));
}

let completedLevels = loadCompletedLevels();

function loadEarnedAchievements() {
  const rawValue = storageGet(ACHIEVEMENT_STORAGE_KEY);
  if (!rawValue) {
    return new Set<string>();
  }

  try {
    const parsed = JSON.parse(rawValue) as unknown;
    return new Set(Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : []);
  } catch {
    return new Set<string>();
  }
}

function saveEarnedAchievements() {
  storageSet(ACHIEVEMENT_STORAGE_KEY, JSON.stringify(Array.from(earnedAchievements)));
}

let earnedAchievements = loadEarnedAchievements();

// Best (fewest) strokes per hole, keyed by global level index, so kids can try
// to beat their own record.
function loadBestScores(): Map<number, number> {
  const rawValue = storageGet(BEST_SCORE_STORAGE_KEY);
  if (rawValue) {
    try {
      const parsed = JSON.parse(rawValue) as unknown;
      if (parsed && typeof parsed === "object") {
        const entries = Object.entries(parsed as Record<string, unknown>)
          .map(([key, value]) => [Number(key), Number(value)] as const)
          .filter(([key, value]) => Number.isInteger(key) && Number.isFinite(value) && value > 0);
        return new Map(entries);
      }
    } catch {
      // Corrupt data — start fresh.
    }
  }
  return new Map<number, number>();
}

function saveBestScores() {
  storageSet(BEST_SCORE_STORAGE_KEY, JSON.stringify(Object.fromEntries(bestScores)));
}

let bestScores = loadBestScores();

function starsForScore(strokes: number, par: number) {
  if (strokes <= par) {
    return 3;
  }
  if (strokes <= par + 2) {
    return 2;
  }
  return 1;
}

const ACHIEVEMENTS: Achievement[] = [
  {
    id: "first-tee",
    title: "First Tee",
    description: "Start your geography golf trip.",
    badgeIndex: 0,
    isUnlocked: () => true,
  },
  {
    id: "first-hole",
    title: "First Finish",
    description: "Complete your first hole.",
    badgeIndex: 1,
    isUnlocked: () => completedHoleCount() >= 1,
  },
  {
    id: "par-pal",
    title: "Par Pal",
    description: "Finish a hole at par or better.",
    badgeIndex: 2,
    isUnlocked: (context) => Boolean(context?.level && context.strokes !== undefined && context.strokes <= context.level.par),
  },
  {
    id: "hole-in-one",
    title: "Ace Explorer",
    description: "Sink a hole in one shot.",
    badgeIndex: 3,
    isUnlocked: (context) => context?.strokes === 1,
  },
  {
    id: "three-holes",
    title: "Map Rookie",
    description: "Complete 3 holes.",
    badgeIndex: 4,
    isUnlocked: () => completedHoleCount() >= 3,
  },
  {
    id: "five-holes",
    title: "Fairway Finder",
    description: "Complete 5 holes.",
    badgeIndex: 5,
    isUnlocked: () => completedHoleCount() >= 5,
  },
  {
    id: "ten-holes",
    title: "Globe Trekker",
    description: "Complete 10 holes.",
    badgeIndex: 6,
    isUnlocked: () => completedHoleCount() >= 10,
  },
  {
    id: "twenty-holes",
    title: "Africa Adventurer",
    description: "Complete all Africa holes.",
    badgeIndex: 7,
    isUnlocked: () => completedLevels.has(19),
  },
  {
    id: "asia-starter",
    title: "Asia Starter",
    description: "Complete an Asia hole.",
    badgeIndex: 8,
    isUnlocked: () => completedLevels.has(20),
  },
  {
    id: "europe-starter",
    title: "Europe Starter",
    description: "Complete a Europe hole.",
    badgeIndex: 9,
    isUnlocked: () => completedLevels.has(40),
  },
  {
    id: "north-america-starter",
    title: "North America Starter",
    description: "Complete a North America hole.",
    badgeIndex: 10,
    isUnlocked: () => completedLevels.has(60),
  },
  {
    id: "south-america-starter",
    title: "South America Starter",
    description: "Complete a South America hole.",
    badgeIndex: 11,
    isUnlocked: () => completedLevels.has(80),
  },
  {
    id: "oceania-starter",
    title: "Oceania Starter",
    description: "Complete an Oceania hole.",
    badgeIndex: 12,
    isUnlocked: () => completedLevels.has(100),
  },
  {
    id: "antarctica-starter",
    title: "Antarctica Starter",
    description: "Complete an Antarctica hole.",
    badgeIndex: 13,
    isUnlocked: () => completedLevels.has(120),
  },
  {
    id: "sand-saver",
    title: "Sand Saver",
    description: "Complete a desert or sand hole.",
    badgeIndex: 16,
    isUnlocked: (context) => Boolean(context?.level?.environment.includes("desert") || context?.level?.hazards.some((hazard) => hazard.kind === "sand")),
  },
  {
    id: "water-watcher",
    title: "Water Watcher",
    description: "Complete a hole with water nearby.",
    badgeIndex: 17,
    isUnlocked: (context) => Boolean(context?.level?.hazards.some((hazard) => hazard.kind === "water")),
  },
  {
    id: "mountain-climber",
    title: "Mountain Climber",
    description: "Complete a mountain or highland hole.",
    badgeIndex: 18,
    isUnlocked: (context) => Boolean(context?.level && /mountain|highland|alpine|andes|rocky/i.test(context.level.environment)),
  },
  {
    id: "landmark-looker",
    title: "Landmark Looker",
    description: "Complete a hole with a landmark.",
    badgeIndex: 19,
    isUnlocked: (context) => Boolean(context?.level?.landmark),
  },
  {
    id: "under-par",
    title: "Under Par Star",
    description: "Finish a hole under par.",
    badgeIndex: 20,
    isUnlocked: (context) => Boolean(context?.level && context.strokes !== undefined && context.strokes < context.level.par),
  },
  {
    id: "fifty-holes",
    title: "World Walker",
    description: "Complete 50 holes.",
    badgeIndex: 21,
    isUnlocked: () => completedHoleCount() >= 50,
  },
  {
    id: "hundred-holes",
    title: "Atlas Master",
    description: "Complete 100 holes.",
    badgeIndex: 22,
    isUnlocked: () => completedHoleCount() >= 100,
  },
  {
    id: "world-champion",
    title: "World Champion",
    description: "Complete the world tour.",
    badgeIndex: 23,
    isUnlocked: () => completedLevels.size >= WORLD_LEVELS.length,
  },
];

function earnAchievement(achievement: Achievement) {
  if (earnedAchievements.has(achievement.id)) {
    return;
  }

  earnedAchievements.add(achievement.id);
  saveEarnedAchievements();
  window.dispatchEvent(new CustomEvent<Achievement>("achievement-earned", { detail: achievement }));
}

function evaluateAchievements(context?: AchievementContext) {
  ACHIEVEMENTS.forEach((achievement) => {
    if (!earnedAchievements.has(achievement.id) && achievement.isUnlocked(context)) {
      earnAchievement(achievement);
    }
  });
}

function unlockThrough(index: number) {
  const nextIndex = clampLevelIndex(index);
  if (nextIndex <= maxUnlockedIndex) {
    return false;
  }

  maxUnlockedIndex = nextIndex;
  storageSet(UNLOCK_STORAGE_KEY, `${maxUnlockedIndex}`);
  return true;
}

class GeographyGolfScene extends Phaser.Scene {
  private levelIndex = 0;
  private level = WORLD_LEVELS[0];
  private strokes = 0;
  private ball: BallState = { x: 0, y: 0, vx: 0, vy: 0 };
  private previousBall: BallState = { x: 0, y: 0, vx: 0, vy: 0 };
  private lastLie: BallState = { x: 0, y: 0, vx: 0, vy: 0 };
  private isAiming = false;
  private aimingPower = 0;
  private aimWorldX = 0;
  private aimWorldY = 0;
  private holeComplete = false;
  private worldGraphics!: Phaser.GameObjects.Graphics;
  private ballGraphics!: Phaser.GameObjects.Graphics;
  private aimGraphics!: Phaser.GameObjects.Graphics;
  private flagGraphics!: Phaser.GameObjects.Graphics;
  private teeGraphics!: Phaser.GameObjects.Graphics;
  private resetGuard = 0;
  private isPanning = false;
  private panStartX = 0;
  private panCameraStartX = 0;
  private manualCameraUntil = 0;
  private activePointerId: number | undefined;
  private landmarkSprite?: Phaser.GameObjects.Image;
  private landmarkSpriteX?: number;
  private loadedSpriteKeys: Set<string> = new Set();
  private flagEmojiText?: Phaser.GameObjects.Text;
  // Stuck-kid coaching: count discrete impacts against the SAME obstacle
  // (debounced via bonkCooldown so one continuous contact doesn't rack up
  // dozens of counts) and offer a gentle tip every third bonk.
  private bonkObstacle?: CourseObstacle;
  private bonkCount = 0;
  private bonkCooldown = 0;
  private lastHazardKind?: Hazard["kind"];

  constructor() {
    super("GeographyGolfScene");
  }

  preload() {
    this.load.on("loaderror", () => {
      // Missing landmark sprites fall back to vector drawing.
    });
    this.load.on("filecomplete", (key: string) => {
      this.loadedSpriteKeys.add(key);
      // Upgrade the current hole from vector fallback as soon as its sprite
      // lands. worldGraphics only exists after create() — `level` defaults to
      // WORLD_LEVELS[0], so it can't serve as the "scene ready" guard here, and
      // throwing inside a loader callback kills the whole load queue.
      if (this.worldGraphics && key === this.level.imageKey) {
        this.drawWorld();
      }
    });

    // Load just the first hole's sprite here. Keeping one real file in the
    // preload queue keeps scene boot asynchronous, which guarantees the DOM
    // code at the bottom of this module attaches its hud:update listener
    // before create() emits the first HUD state.
    this.load.image(WORLD_LEVELS[0].imageKey, `./landmark-sprites/${WORLD_LEVELS[0].imageKey}.png`);
  }

  // Trickle sprites in after the scene is playable instead of blocking the
  // start screen on the full set — matters on slow school networks.
  private queueLandmarkSprites() {
    const currentContinent = this.level.continent;
    const ordered = [...WORLD_LEVELS].sort(
      (a, b) => Number(b.continent === currentContinent) - Number(a.continent === currentContinent),
    );
    const seen = new Set<string>();
    ordered.forEach((level) => {
      if (seen.has(level.imageKey) || this.textures.exists(level.imageKey)) {
        return;
      }
      seen.add(level.imageKey);
      this.load.image(level.imageKey, `./landmark-sprites/${level.imageKey}.png`);
    });
    this.load.start();
  }

  create() {
    this.worldGraphics = this.add.graphics();
    this.ballGraphics = this.add.graphics();
    this.aimGraphics = this.add.graphics();
    this.flagGraphics = this.add.graphics();
    this.teeGraphics = this.add.graphics();

    this.cameras.main.setZoom(1);
    this.input.on("pointerdown", this.handlePointerDown, this);
    this.input.on("pointermove", this.handlePointerMove, this);
    this.input.on("pointerup", this.handlePointerUp, this);
    window.addEventListener("pointermove", this.handleWindowPointerMove);
    window.addEventListener("pointerup", this.handleWindowPointerUp);
    window.addEventListener("pointercancel", this.handleWindowPointerUp);
    window.addEventListener("blur", this.cancelActiveDrag);
    this.input.on("wheel", (_pointer: Phaser.Input.Pointer, _objects: unknown, deltaX: number, deltaY: number) => {
      this.panCameraBy(deltaX || deltaY);
    });
    this.input.keyboard?.on("keydown-LEFT", () => this.panCameraBy(-160));
    this.input.keyboard?.on("keydown-RIGHT", () => this.panCameraBy(160));
    this.input.keyboard?.on("keydown-R", () => this.restartLevel());
    this.input.keyboard?.on("keydown-N", () => this.changeLevel(this.levelIndex + 1));
    this.input.keyboard?.on("keydown-P", () => this.changeLevel(this.levelIndex - 1));
    this.scale.on("resize", () => {
      // Redraw the world so sky/soil fills cover the new viewport height
      // (e.g. after an iPad orientation change), then re-center the camera.
      this.drawWorld();
      this.refreshCamera();
    });
    // Belt-and-suspenders defensive layer on top of the "resize" redraw above:
    // canvas bounds (and therefore pointer->world coordinate mapping) can go
    // stale after an iPad rotation or split-view change even when no Phaser
    // "resize" event fires, leaving taps mapped to the wrong y until some
    // unrelated nudge forces a refresh. installResizeGuards recomputes bounds
    // on orientationchange/visibilitychange/ResizeObserver and on every
    // pointerdown, so input stays accurate without the player noticing.
    installResizeGuards(this.game, { hostId: "game-container" });

    this.game.events.on("ui:restart", this.restartLevel, this);
    this.game.events.on("ui:next", () => this.changeLevel(this.levelIndex + 1), this);
    this.game.events.on("ui:previous", () => this.changeLevel(this.levelIndex - 1), this);
    this.game.events.on("ui:level", (nextIndex: number) => this.changeLevel(nextIndex), this);

    this.loadLevel(0);
    this.queueLandmarkSprites();
  }

  update(_: number, delta: number) {
    if (!this.holeComplete && !this.isAiming) {
      const dt = Math.min(delta / 1000, 0.033);
      const steps = 3;
      for (let step = 0; step < steps; step += 1) {
        this.stepBall(dt / steps);
      }
      this.settleBallIfReady();
      this.checkHole();
    }

    this.updateCamera(delta);
    this.resetGuard = Math.max(0, this.resetGuard - delta);
    this.bonkCooldown = Math.max(0, this.bonkCooldown - delta);
    this.drawBall();
    this.updateAimLine();
  }

  private loadLevel(index: number) {
    this.levelIndex = Math.min(clampLevelIndex(index), maxUnlockedIndex);
    this.level = WORLD_LEVELS[this.levelIndex];
    this.strokes = 0;
    this.holeComplete = false;
    this.isAiming = false;
    this.isPanning = false;
    this.activePointerId = undefined;
    this.manualCameraUntil = 0;
    this.resetGuard = 0;
    if (this.landmarkSprite) {
      this.landmarkSprite.destroy();
      this.landmarkSprite = undefined;
    }
    this.landmarkSpriteX = undefined;
    this.bonkObstacle = undefined;
    this.bonkCount = 0;
    this.bonkCooldown = 0;
    this.lastHazardKind = undefined;
    this.resetBall(false, false);
    this.drawBall();
    this.refreshCamera();
    this.drawWorld();
    this.drawTee();
    this.drawFlag();
    this.emitHud({
      title: `${this.level.continentName}: Hole ${this.level.holeInContinent}`,
      body: `${this.level.country} - ${this.level.environment}`,
    });
  }

  private changeLevel(index: number) {
    const nextIndex = clampLevelIndex(index);
    if (nextIndex > maxUnlockedIndex) {
      const lockedLevel = WORLD_LEVELS[nextIndex];
      this.emitHud({
        title: "Locked hole",
        body: `Finish the earlier holes to unlock ${lockedLevel.continentName} Hole ${lockedLevel.holeInContinent}.`,
      });
      return;
    }

    this.loadLevel(nextIndex);
  }

  private restartLevel() {
    this.loadLevel(this.levelIndex);
  }

  private resetBall(withPenalty: boolean, showMessage = true) {
    const groundY = sampleTerrain(this.level.terrain, this.level.teeX);
    const x = withPenalty ? this.lastLie.x : this.level.teeX;
    const y = withPenalty ? this.lastLie.y : groundY - BALL_RADIUS - 2;
    this.ball = { x, y, vx: 0, vy: 0 };
    this.previousBall = { ...this.ball };
    this.lastLie = { ...this.ball };

    if (withPenalty) {
      this.strokes += 1;
      sfx.splash();
    }

    if (showMessage) {
      this.emitHud({
        title: withPenalty ? "Penalty drop" : "Restarted",
        body: withPenalty ? "Water or out-of-bounds adds one shot." : "Back to the tee.",
      });
    } else {
      this.emitHud();
    }
  }

  private refreshCamera() {
    const camera = this.cameras.main;
    camera.setZoom(1);
    camera.setBounds(0, 0, this.level.width, this.visibleWorldHeight());
    this.centerCameraOn(this.ball.x - 120);
  }

  private handlePointerDown(pointer: Phaser.Input.Pointer) {
    if (this.holeComplete) {
      return;
    }

    if (!this.isBallStill()) {
      this.settleBallIfReady(true);
    }

    if (!this.isBallStill()) {
      return;
    }

    const distance = Phaser.Math.Distance.Between(pointer.worldX, pointer.worldY, this.ball.x, this.ball.y);
    if (distance <= 76) {
      this.isAiming = true;
      this.isPanning = false;
      this.activePointerId = pointer.id;
      this.aimingPower = 0;
      this.aimWorldX = pointer.worldX;
      this.aimWorldY = pointer.worldY;
      this.updateAimLine(pointer);
      return;
    }

    this.isPanning = true;
    this.activePointerId = pointer.id;
    this.panStartX = pointer.x;
    this.panCameraStartX = this.cameras.main.scrollX;
    this.manualCameraUntil = Number.POSITIVE_INFINITY;
  }

  private handlePointerMove(pointer: Phaser.Input.Pointer) {
    if (this.isAiming) {
      this.aimWorldX = pointer.worldX;
      this.aimWorldY = pointer.worldY;
      this.updateAimLine(pointer);
    } else if (this.isPanning) {
      const delta = this.panStartX - pointer.x;
      this.setCameraScroll(this.panCameraStartX + delta);
    }
  }

  private handlePointerUp(pointer: Phaser.Input.Pointer) {
    if (this.activePointerId !== undefined && pointer.id !== this.activePointerId) {
      return;
    }

    if (this.isPanning) {
      this.finishPanning();
      return;
    }

    this.releaseShotAt(pointer.worldX, pointer.worldY);
  }

  private handleWindowPointerMove = (event: PointerEvent) => {
    if (!this.isAiming && !this.isPanning) {
      return;
    }

    const worldPoint = this.clientToWorld(event.clientX, event.clientY);
    if (this.isAiming) {
      this.aimWorldX = worldPoint.x;
      this.aimWorldY = worldPoint.y;
      this.updateAimLine();
    } else if (this.isPanning) {
      const delta = this.panStartX - this.clientToGameX(event.clientX);
      this.setCameraScroll(this.panCameraStartX + delta);
    }
  };

  private handleWindowPointerUp = (event: PointerEvent) => {
    if (!this.isAiming && !this.isPanning) {
      return;
    }

    if (this.isPanning) {
      this.finishPanning();
      return;
    }

    const worldPoint = this.clientToWorld(event.clientX, event.clientY);
    this.releaseShotAt(worldPoint.x, worldPoint.y);
  };

  private cancelActiveDrag = () => {
    if (!this.isAiming && !this.isPanning) {
      return;
    }

    this.isAiming = false;
    this.isPanning = false;
    this.activePointerId = undefined;
    this.aimingPower = 0;
    this.aimGraphics.clear();
    this.emitHud();
  };

  private finishPanning() {
    this.isPanning = false;
    this.activePointerId = undefined;
    this.manualCameraUntil = Number.POSITIVE_INFINITY;
  }

  private clientToGameX(clientX: number) {
    const rect = this.game.canvas.getBoundingClientRect();
    return Phaser.Math.Clamp(clientX - rect.left, 0, rect.width);
  }

  private clientToWorld(clientX: number, clientY: number) {
    const rect = this.game.canvas.getBoundingClientRect();
    const camera = this.cameras.main;
    const screenX = Phaser.Math.Clamp(clientX - rect.left, 0, rect.width);
    const screenY = Phaser.Math.Clamp(clientY - rect.top, 0, rect.height);
    return {
      x: camera.scrollX + screenX / camera.zoom,
      y: camera.scrollY + screenY / camera.zoom,
    };
  }

  private releaseShotAt(worldX: number, worldY: number) {
    if (!this.isAiming) {
      return;
    }

    const dx = this.ball.x - worldX;
    const dy = this.ball.y - worldY;
    const length = Phaser.Math.Clamp(Math.sqrt(dx * dx + dy * dy), 0, MAX_AIM_PULL);
    this.isAiming = false;
    this.activePointerId = undefined;
    this.aimingPower = 0;
    this.aimGraphics.clear();

    if (length < MIN_SHOT_PULL) {
      this.emitHud();
      return;
    }

    const nx = dx / Math.max(1, length);
    const ny = dy / Math.max(1, length);
    const impulse = length * SHOT_IMPULSE;
    this.lastLie = { ...this.ball, vx: 0, vy: 0 };
    this.ball.vx = nx * impulse;
    this.ball.vy = ny * impulse;
    this.strokes += 1;
    sfx.shot();
    this.manualCameraUntil = 0;
    this.emitHud();
  }

  private stepBall(dt: number) {
    this.previousBall = { ...this.ball };
    const airDrag = Math.pow(AIR_DRAG, dt * 60);
    this.ball.vx *= airDrag;
    this.ball.vy *= airDrag;
    this.ball.vy += GRAVITY * dt;
    this.ball.x += this.ball.vx * dt;
    this.ball.y += this.ball.vy * dt;

    if (this.ball.x < 18) {
      this.ball.x = 18;
      this.ball.vx = Math.abs(this.ball.vx) * 0.35;
    }

    if (this.ball.x > this.level.width - BALL_RADIUS - 2 && this.resetGuard <= 0) {
      this.resetGuard = 800;
      this.resetBall(true);
      return;
    }

    const terrainY = sampleTerrain(this.level.terrain, this.ball.x);
    const slope = sampleSlope(this.level.terrain, this.ball.x);
    const hazard = this.currentHazard();
    const playableObstacle = this.currentPlayableObstacle();
    const isBunkerLie = hazard?.kind === "sand" || playableObstacle?.kind === "mound";
    const ballBottom = this.ball.y + BALL_RADIUS;

    // A discrete "landed in the rough" swish, not a continuous per-frame
    // sound: only fires on the transition into rough, mirroring how bonk
    // tracking debounces obstacle hits.
    if (hazard?.kind === "rough" && this.lastHazardKind !== "rough") {
      sfx.rough();
    }
    this.lastHazardKind = hazard?.kind;

    if (hazard?.kind === "water" && ballBottom >= terrainY - 7 && this.resetGuard <= 0) {
      this.resetGuard = 800;
      this.resetBall(true);
      return;
    }

    // Past the right edge of the green counts as out of bounds. Keep this beyond
    // the flat green (cup ± 120) so landing just right of the cup isn't punished.
    if (this.ball.x > this.level.holeX + 150 && ballBottom >= terrainY - 4 && this.resetGuard <= 0) {
      this.resetGuard = 800;
      this.resetBall(true);
      return;
    }

    if (this.ball.y > this.visibleWorldHeight() + 180 && this.resetGuard <= 0) {
      this.resetGuard = 800;
      this.resetBall(true);
      return;
    }

    if (ballBottom >= terrainY) {
      this.ball.y = terrainY - BALL_RADIUS;
      const normal = new Phaser.Math.Vector2(-slope, -1).normalize();
      const tangent = new Phaser.Math.Vector2(1, slope).normalize();
      const velocity = new Phaser.Math.Vector2(this.ball.vx, this.ball.vy);
      const normalSpeed = velocity.dot(normal);
      const tangentSpeed = velocity.dot(tangent);
      const bounce = isBunkerLie ? 0.05 : hazard?.kind === "rough" ? 0.1 : hazard?.kind === "ice" ? 0.16 : 0.26;
      const slopeAccel = GRAVITY * tangent.y;
      const frictionAccel = isBunkerLie ? 510 : hazard?.kind === "rough" ? 290 : hazard?.kind === "ice" ? 25 : 150;
      let nextNormalSpeed = 0;
      let nextTangentSpeed = tangentSpeed + slopeAccel * dt;

      if (normalSpeed < -34) {
        nextNormalSpeed = -normalSpeed * bounce;
      }

      if (Math.abs(nextTangentSpeed) <= frictionAccel * dt && Math.abs(slopeAccel) < frictionAccel * 0.72) {
        nextTangentSpeed = 0;
      } else if (nextTangentSpeed !== 0) {
        nextTangentSpeed -= Math.sign(nextTangentSpeed) * frictionAccel * dt;
      }

      this.ball.vx = tangent.x * nextTangentSpeed + normal.x * nextNormalSpeed;
      this.ball.vy = tangent.y * nextTangentSpeed + normal.y * nextNormalSpeed;

      if (Math.abs(nextTangentSpeed) < 6 && Math.abs(nextNormalSpeed) < 4 && Math.abs(slopeAccel) < frictionAccel * 0.72) {
        this.ball.vx = 0;
        this.ball.vy = 0;
        this.ball.y = terrainY - BALL_RADIUS;
      }
    }

    this.handleObstacleCollisions();
  }

  private handleObstacleCollisions() {
    this.level.obstacles.forEach((obstacle) => {
      if (obstacle.kind === "mound") {
        return;
      }

      if (obstacle.kind === "pyramid") {
        this.handlePyramidCollision(obstacle);
        return;
      }

      const rect = this.obstacleRect(obstacle);
      const closestX = Phaser.Math.Clamp(this.ball.x, rect.left, rect.right);
      const closestY = Phaser.Math.Clamp(this.ball.y, rect.top, rect.bottom);
      let dx = this.ball.x - closestX;
      let dy = this.ball.y - closestY;
      let distance = Math.sqrt(dx * dx + dy * dy);

      if (distance >= BALL_RADIUS) {
        return;
      }

      if (distance < 0.001) {
        const overlapLeft = Math.abs(this.ball.x - rect.left);
        const overlapRight = Math.abs(rect.right - this.ball.x);
        const overlapTop = Math.abs(this.ball.y - rect.top);
        const smallest = Math.min(overlapLeft, overlapRight, overlapTop);
        if (smallest === overlapTop) {
          dx = 0;
          dy = -1;
        } else {
          dx = overlapLeft < overlapRight ? -1 : 1;
          dy = 0;
        }
        distance = 1;
      }

      const nx = dx / distance;
      const ny = dy / distance;
      this.ball.x += nx * (BALL_RADIUS - distance + 0.5);
      this.ball.y += ny * (BALL_RADIUS - distance + 0.5);

      const velocityAlongNormal = this.ball.vx * nx + this.ball.vy * ny;
      if (velocityAlongNormal < -60) {
        this.registerBonk(obstacle);
      }
      if (velocityAlongNormal < 0) {
        const bounce = obstacle.kind === "wood" ? 0.32 : obstacle.kind === "ice" ? 0.46 : 0.38;
        this.ball.vx -= (1 + bounce) * velocityAlongNormal * nx;
        this.ball.vy -= (1 + bounce) * velocityAlongNormal * ny;
      }

      const slowdown = obstacle.kind === "wood" ? 0.78 : obstacle.kind === "reef" ? 0.7 : 0.9;
      if (ny < -0.55) {
        this.ball.vx *= slowdown;
        if (Math.abs(this.ball.vy) < 45) {
          this.ball.vy = 0;
        }
      } else {
        this.ball.vx *= obstacle.kind === "ice" ? 0.96 : 0.72;
        this.ball.vy *= 0.86;
      }
    });
  }

  private handlePyramidCollision(obstacle: CourseObstacle) {
    const rect = this.obstacleRect(obstacle);
    const points = [
      new Phaser.Math.Vector2(rect.left, rect.bottom),
      new Phaser.Math.Vector2(rect.left + obstacle.width * 0.5, rect.top),
      new Phaser.Math.Vector2(rect.right, rect.bottom),
    ];
    const triangle = new Phaser.Geom.Triangle(points[0].x, points[0].y, points[1].x, points[1].y, points[2].x, points[2].y);
    const center = new Phaser.Math.Vector2(this.ball.x, this.ball.y);
    const isInside = Phaser.Geom.Triangle.Contains(triangle, center.x, center.y);
    let closestPoint = this.closestPointOnSegment(center, points[0], points[1]);
    let closestDistance = Phaser.Math.Distance.Between(center.x, center.y, closestPoint.x, closestPoint.y);

    for (const [a, b] of [
      [points[1], points[2]],
      [points[2], points[0]],
    ]) {
      const candidate = this.closestPointOnSegment(center, a, b);
      const distance = Phaser.Math.Distance.Between(center.x, center.y, candidate.x, candidate.y);
      if (distance < closestDistance) {
        closestPoint = candidate;
        closestDistance = distance;
      }
    }

    if (!isInside && closestDistance >= BALL_RADIUS) {
      return;
    }

    const outwardX = isInside ? closestPoint.x - center.x : center.x - closestPoint.x;
    const outwardY = isInside ? closestPoint.y - center.y : center.y - closestPoint.y;
    const normalLength = Math.max(0.001, Math.hypot(outwardX, outwardY));
    const nx = outwardX / normalLength;
    const ny = outwardY / normalLength;
    const pushDistance = (isInside ? BALL_RADIUS + closestDistance : BALL_RADIUS - closestDistance) + 0.5;
    this.ball.x += nx * pushDistance;
    this.ball.y += ny * pushDistance;

    const velocityAlongNormal = this.ball.vx * nx + this.ball.vy * ny;
    if (velocityAlongNormal < -60) {
      this.registerBonk(obstacle);
    }
    if (velocityAlongNormal < 0) {
      this.ball.vx -= 1.34 * velocityAlongNormal * nx;
      this.ball.vy -= 1.34 * velocityAlongNormal * ny;
    }

    this.ball.vx *= ny < -0.55 ? 0.86 : 0.74;
    this.ball.vy *= 0.88;
  }

  private closestPointOnSegment(point: Phaser.Math.Vector2, a: Phaser.Math.Vector2, b: Phaser.Math.Vector2) {
    const ab = b.clone().subtract(a);
    const t = Phaser.Math.Clamp(point.clone().subtract(a).dot(ab) / Math.max(1, ab.lengthSq()), 0, 1);
    return a.clone().add(ab.scale(t));
  }

  private registerBonk(obstacle: CourseObstacle) {
    if (this.bonkCooldown > 0) {
      return;
    }

    this.bonkCooldown = 550;
    // A soft "not quite" ack on every bonk (never a shake or red flash, per
    // the no-fail philosophy) — coachStuckPlayer below adds the named tip on
    // top of this every 3rd bonk, but the pulse itself fires every time.
    tryAgain(this.ballGraphics, { settings: ctx.settings });
    if (this.bonkObstacle === obstacle) {
      this.bonkCount += 1;
    } else {
      this.bonkObstacle = obstacle;
      this.bonkCount = 1;
    }

    if (this.bonkCount % 3 === 0) {
      this.coachStuckPlayer(obstacle);
    }
  }

  // Kids repeatedly bonking the same obstacle get a named, specific tip
  // instead of silence (clint-engine's feedback.diagnose — the goofy-rocket-lab
  // "Almost! ... Try changing X." pattern) so struggle never reads as a dead end.
  private coachStuckPlayer(obstacle: CourseObstacle) {
    const tip = ctx.feedback.diagnose({
      observed: `Your ball keeps bumping the ${obstacle.name}`,
      suggestion: "to a higher, gentler shot so it arcs over",
    });
    this.emitHud({ title: "Tip!", body: tip, durationMs: 4200 });
  }

  private checkHole() {
    const terrainY = sampleTerrain(this.level.terrain, this.level.holeX);
    const speed = Math.sqrt(this.ball.vx * this.ball.vx + this.ball.vy * this.ball.vy);
    const ballBottomY = this.ball.y + BALL_RADIUS;
    const bottomDistance = Phaser.Math.Distance.Between(this.ball.x, ballBottomY, this.level.holeX, terrainY);
    const minCupX = Math.min(this.previousBall.x, this.ball.x);
    const maxCupX = Math.max(this.previousBall.x, this.ball.x);
    const crossedCup =
      minCupX <= this.level.holeX + CUP_RADIUS &&
      maxCupX >= this.level.holeX - CUP_RADIUS &&
      minCupX <= this.level.holeX &&
      maxCupX >= this.level.holeX;
    const closeToCupSurface = Math.abs(ballBottomY - terrainY) < 22 || Math.abs(this.previousBall.y + BALL_RADIUS - terrainY) < 22;

    if ((bottomDistance < CUP_RADIUS || (crossedCup && closeToCupSurface)) && speed < CUP_CAPTURE_SPEED) {
      this.completeHole(terrainY);
    }
  }

  private completeHole(terrainY: number) {
    this.holeComplete = true;
    sfx.hole();
    this.ball.x = this.level.holeX;
    this.ball.y = terrainY - BALL_RADIUS + 9;
    this.ball.vx = 0;
    this.ball.vy = 0;
    this.drawBall();
    this.celebrateHoleOut();
    completedLevels.add(this.levelIndex);
    saveCompletedLevels();
    const didUnlockNext = unlockThrough(Math.min(this.levelIndex + 1, WORLD_LEVELS.length - 1));
    this.game.events.emit("progress:unlocked", maxUnlockedIndex);
    evaluateAchievements({ level: this.level, strokes: this.strokes });

    const previousBest = bestScores.get(this.levelIndex);
    const isNewBest = previousBest === undefined || this.strokes < previousBest;
    if (isNewBest) {
      bestScores.set(this.levelIndex, this.strokes);
      saveBestScores();
    }
    const stars = starsForScore(this.strokes, this.level.par);
    const starText = "★".repeat(stars) + "☆".repeat(3 - stars);
    const recordText = isNewBest ? " New best!" : ` Best: ${previousBest}.`;

    const scoreWord = this.strokes <= this.level.par ? "Great geography golf" : "Hole complete";
    const nextLevel = WORLD_LEVELS[Math.min(this.levelIndex + 1, WORLD_LEVELS.length - 1)];
    const progressText = didUnlockNext
      ? ` You unlocked ${nextLevel.continentName} Hole ${nextLevel.holeInContinent}.`
      : "";
    // Reward the win with one more fact than the card showed before the shot.
    const bonusFact = this.level.facts[1 + (this.strokes % Math.max(1, this.level.facts.length - 1))] ?? this.level.facts[1];
    const bonusText = bonusFact ? ` Did you know? ${bonusFact}` : "";
    this.emitHud({
      title: `${starText}  ${scoreWord}!`,
      body: `You finished ${this.level.country} in ${this.strokes} shot${this.strokes === 1 ? "" : "s"} (par ${this.level.par}).${recordText}${progressText}${bonusText}`,
      durationMs: bonusFact ? 6500 : undefined,
      autoRead: true,
    });
  }

  // Sinking the putt used to be silent motion + a tone, nothing more. drawBall()
  // hides the ball the moment holeComplete flips true (it "drops in"), so there's
  // no ball sprite left to pop — celebrate the flag instead when one is showing
  // (nearly every level has a country flag); fall back to a bare burst+shake at
  // the cup when it isn't, rather than popping flagGraphics (which draws at
  // world coordinates from local origin 0,0 — scaling the object would distort
  // the whole green, not just the flag).
  private celebrateHoleOut() {
    if (this.flagEmojiText) {
      celebrate(this.flagEmojiText, { settings: ctx.settings });
      return;
    }

    const groundY = sampleTerrain(this.level.terrain, this.level.holeX);
    burst(this, this.level.holeX, groundY - 40, "celebrate", { settings: ctx.settings });
    shake(this, "small", { settings: ctx.settings });
  }

  private isBallStill() {
    const speed = Math.hypot(this.ball.vx, this.ball.vy);
    const terrainY = sampleTerrain(this.level.terrain, this.ball.x);
    const surfaceGap = Math.abs(terrainY - (this.ball.y + BALL_RADIUS));
    return (speed < 1 && surfaceGap < 28) || (speed < 8 && surfaceGap < 18);
  }

  private settleBallIfReady(force = false) {
    const terrainY = sampleTerrain(this.level.terrain, this.ball.x);
    const ballBottom = this.ball.y + BALL_RADIUS;
    const surfaceGap = terrainY - ballBottom;
    const speed = Math.hypot(this.ball.vx, this.ball.vy);
    const hazard = this.hazardAtX(this.ball.x);
    const playableObstacle = this.currentPlayableObstacle();
    const isSoftLie = hazard?.kind === "sand" || hazard?.kind === "rough" || playableObstacle?.kind === "mound";
    const snapDistance = isSoftLie ? 36 : 18;
    const speedLimit = force ? 95 : isSoftLie ? 62 : 34;

    if (surfaceGap >= -6 && surfaceGap <= snapDistance && speed <= speedLimit) {
      this.ball.y = terrainY - BALL_RADIUS;
      this.ball.vx = 0;
      this.ball.vy = 0;
      return true;
    }

    return false;
  }

  private hazardAtX(x: number) {
    return this.level.hazards.find((hazard) => x >= hazard.x && x <= hazard.x + hazard.width);
  }

  private currentHazard() {
    const terrainY = sampleTerrain(this.level.terrain, this.ball.x);
    if (this.ball.y + BALL_RADIUS < terrainY - 10) {
      return undefined;
    }

    return this.hazardAtX(this.ball.x);
  }

  private currentPlayableObstacle() {
    const terrainY = sampleTerrain(this.level.terrain, this.ball.x);
    if (Math.abs(this.ball.y + BALL_RADIUS - terrainY) > 38) {
      return undefined;
    }

    return this.level.obstacles.find(
      (obstacle) =>
        obstacle.kind === "mound" && this.ball.x >= obstacle.x - BALL_RADIUS && this.ball.x <= obstacle.x + obstacle.width + BALL_RADIUS,
    );
  }

  private obstacleRect(obstacle: CourseObstacle) {
    const groundY = sampleTerrain(this.level.terrain, obstacle.x + obstacle.width * 0.5);
    return {
      left: obstacle.x,
      right: obstacle.x + obstacle.width,
      top: groundY - obstacle.height,
      bottom: groundY + 4,
      groundY,
    };
  }

  private updateAimLine(pointer?: Phaser.Input.Pointer) {
    this.aimGraphics.clear();

    if (!this.isAiming) {
      this.emitHud();
      return;
    }

    if (pointer) {
      this.aimWorldX = pointer.worldX;
      this.aimWorldY = pointer.worldY;
    }

    const dx = this.ball.x - this.aimWorldX;
    const dy = this.ball.y - this.aimWorldY;
    const length = Phaser.Math.Clamp(Math.sqrt(dx * dx + dy * dy), 0, MAX_AIM_PULL);
    const nx = dx / Math.max(1, length);
    const ny = dy / Math.max(1, length);
    this.aimingPower = length / MAX_AIM_PULL;

    // Show where the ball will actually fly so kids can learn to aim. The dots
    // trace the real launch velocity through gravity and air drag.
    if (length >= MIN_SHOT_PULL) {
      const impulse = length * SHOT_IMPULSE;
      this.drawPredictedPath(nx * impulse, ny * impulse);
    }

    const arrowLength = 28 + length * 0.96;
    const endX = this.ball.x + nx * arrowLength;
    const endY = this.ball.y + ny * arrowLength;
    const headSize = 13 + this.aimingPower * 9;
    this.aimGraphics.lineStyle(9, 0x17212b, 0.35);
    this.aimGraphics.strokeLineShape(new Phaser.Geom.Line(this.ball.x, this.ball.y, endX, endY));
    this.aimGraphics.lineStyle(5, 0xf4b63d, 0.98);
    this.aimGraphics.strokeLineShape(new Phaser.Geom.Line(this.ball.x, this.ball.y, endX, endY));
    this.drawArrowHead(this.aimGraphics, endX, endY, nx, ny, headSize);
    this.drawPowerTicks(this.aimGraphics, nx, ny, arrowLength);
    this.emitHud();
  }

  private drawPredictedPath(initialVx: number, initialVy: number) {
    let vx = initialVx;
    let vy = initialVy;
    let x = this.ball.x;
    let y = this.ball.y;
    const dt = 1 / 180;
    let drawn = 0;

    for (let step = 0; step < 150 && drawn < 11; step += 1) {
      const airDrag = Math.pow(AIR_DRAG, dt * 60);
      vx *= airDrag;
      vy *= airDrag;
      vy += GRAVITY * dt;
      x += vx * dt;
      y += vy * dt;

      if (x < 18 || x > this.level.width) {
        break;
      }

      const terrainY = sampleTerrain(this.level.terrain, x);
      const hitGround = y + BALL_RADIUS >= terrainY;
      if (hitGround) {
        y = terrainY - BALL_RADIUS;
      }

      if (step % 13 === 0 || hitGround) {
        const fade = 0.5 - drawn * 0.035;
        this.aimGraphics.fillStyle(0xffffff, Math.max(0.12, fade));
        this.aimGraphics.fillCircle(x, y, 4);
        drawn += 1;
      }

      if (hitGround) {
        break;
      }
    }
  }

  private drawArrowHead(
    graphics: Phaser.GameObjects.Graphics,
    x: number,
    y: number,
    nx: number,
    ny: number,
    size: number,
  ) {
    const leftX = x - nx * size - ny * size * 0.62;
    const leftY = y - ny * size + nx * size * 0.62;
    const rightX = x - nx * size + ny * size * 0.62;
    const rightY = y - ny * size - nx * size * 0.62;
    graphics.fillStyle(0xf4b63d, 0.98);
    graphics.fillTriangle(x, y, leftX, leftY, rightX, rightY);
    graphics.lineStyle(2, 0x17212b, 0.38);
    graphics.strokeTriangle(x, y, leftX, leftY, rightX, rightY);
  }

  private drawPowerTicks(graphics: Phaser.GameObjects.Graphics, nx: number, ny: number, arrowLength: number) {
    const tangentX = -ny;
    const tangentY = nx;
    graphics.lineStyle(2, 0xffffff, 0.82);
    for (let index = 1; index <= 4; index += 1) {
      const distance = (arrowLength * index) / 5;
      const tickX = this.ball.x + nx * distance;
      const tickY = this.ball.y + ny * distance;
      graphics.strokeLineShape(
        new Phaser.Geom.Line(tickX - tangentX * 6, tickY - tangentY * 6, tickX + tangentX * 6, tickY + tangentY * 6),
      );
    }
  }

  private updateCamera(delta: number) {
    if (this.isPanning || this.isAiming) {
      return;
    }

    const shouldFollowBall = !this.isBallStill() || this.time.now > this.manualCameraUntil;
    if (!shouldFollowBall) {
      return;
    }

    const camera = this.cameras.main;
    const targetX = Phaser.Math.Clamp(this.ball.x - camera.width * 0.32, 0, this.maxCameraScrollX());
    const lerp = !this.isBallStill() ? 0.075 : 0.035;
    camera.scrollX = Phaser.Math.Linear(camera.scrollX, targetX, 1 - Math.pow(1 - lerp, Math.max(1, delta / 16.67)));
  }

  private panCameraBy(deltaX: number) {
    if (Math.abs(deltaX) < 1) {
      return;
    }

    this.manualCameraUntil = Number.POSITIVE_INFINITY;
    this.setCameraScroll(this.cameras.main.scrollX + deltaX);
  }

  private centerCameraOn(worldX: number) {
    this.setCameraScroll(worldX - this.cameras.main.width * 0.5);
  }

  private setCameraScroll(scrollX: number) {
    this.cameras.main.scrollX = Phaser.Math.Clamp(scrollX, 0, this.maxCameraScrollX());
  }

  private maxCameraScrollX() {
    return Math.max(0, this.level.width - this.cameras.main.width);
  }

  private drawBall() {
    this.ballGraphics.clear();
    this.ballGraphics.setDepth(20);
    this.ballGraphics.x = this.ball.x;
    this.ballGraphics.y = this.ball.y;

    if (this.holeComplete) {
      return;
    }

    this.ballGraphics.fillStyle(0xffffff, 1);
    this.ballGraphics.lineStyle(3, 0x17303d, 0.9);
    this.ballGraphics.fillCircle(0, 0, BALL_RADIUS);
    this.ballGraphics.strokeCircle(0, 0, BALL_RADIUS);
    this.ballGraphics.fillStyle(0xdde7ef, 1);
    this.ballGraphics.fillCircle(-4, -4, 3);
  }

  private drawFlag() {
    const groundY = sampleTerrain(this.level.terrain, this.level.holeX);
    this.flagGraphics.clear();
    this.flagGraphics.setDepth(15);

    // The flat putting green around the cup — a clear target for the player.
    this.flagGraphics.fillStyle(0x3f9d4f, 0.5);
    this.flagGraphics.fillEllipse(this.level.holeX, groundY + 2, 226, 30);
    this.flagGraphics.fillStyle(0x7fd06a, 0.55);
    this.flagGraphics.fillEllipse(this.level.holeX, groundY - 1, 196, 22);

    this.flagGraphics.lineStyle(3, 0x29323a, 1);
    this.flagGraphics.strokeLineShape(new Phaser.Geom.Line(this.level.holeX, groundY - 4, this.level.holeX, groundY - 62));

    if (this.flagEmojiText) {
      this.flagEmojiText.destroy();
      this.flagEmojiText = undefined;
    }

    const flag = COUNTRY_FLAGS[this.level.country];
    if (flag) {
      this.flagEmojiText = this.add
        .text(this.level.holeX + 2, groundY - 62, flag, { fontSize: "30px" })
        .setOrigin(0, 0)
        .setDepth(15);
    } else {
      this.flagGraphics.fillStyle(this.level.palette.accent, 1);
      this.flagGraphics.fillTriangle(this.level.holeX + 2, groundY - 61, this.level.holeX + 52, groundY - 49, this.level.holeX + 2, groundY - 36);
    }

    this.flagGraphics.fillStyle(0x17212b, 0.85);
    this.flagGraphics.fillEllipse(this.level.holeX, groundY + 1, 34, 8);
  }

  private drawTee() {
    const groundY = sampleTerrain(this.level.terrain, this.level.teeX);
    this.teeGraphics.clear();
    this.teeGraphics.setDepth(12);
    this.teeGraphics.fillStyle(0xf4f0df, 1);
    this.teeGraphics.fillRoundedRect(this.level.teeX - 23, groundY - 11, 46, 8, 4);
    this.teeGraphics.fillStyle(0xc24b3b, 1);
    this.teeGraphics.fillTriangle(this.level.teeX - 7, groundY - 9, this.level.teeX + 7, groundY - 9, this.level.teeX, groundY + 5);
  }

  private drawWorld() {
    const graphics = this.worldGraphics;
    const level = this.level;
    const worldHeight = this.visibleWorldHeight();
    graphics.clear();
    graphics.setDepth(-5);

    graphics.fillStyle(level.palette.skyTop, 1);
    graphics.fillRect(0, 0, level.width, worldHeight);
    graphics.fillStyle(level.palette.skyBottom, 0.68);
    graphics.fillRect(0, 190, level.width, 230);

    this.drawClouds(graphics);
    this.drawMountains(graphics, 0.38, 275, level.palette.distant, 0.68);
    this.drawMountains(graphics, 0.52, 325, level.palette.mid, 0.86);

    level.props.forEach((prop) => {
      this.drawLandmark(graphics, prop.name, prop.x, sampleTerrain(level.terrain, prop.x), prop.scale);
    });

    level.hazards.forEach((hazard) => {
      const y = sampleTerrain(level.terrain, hazard.x + hazard.width * 0.5);
      graphics.fillStyle(colorForHazard(level, hazard), hazard.kind === "rough" ? 0.82 : 0.95);
      if (hazard.kind === "rough") {
        for (let x = hazard.x; x < hazard.x + hazard.width; x += 12) {
          graphics.fillTriangle(x, y + 3, x + 7, y - 15, x + 14, y + 3);
        }
      } else {
        graphics.fillRoundedRect(hazard.x, y - 4, hazard.width, 18, 8);
        graphics.fillStyle(0xffffff, hazard.kind === "ice" ? 0.5 : 0.25);
        graphics.fillEllipse(hazard.x + hazard.width * 0.5, y + 2, hazard.width * 0.72, 7);
      }
    });

    const terrainPath = new Phaser.Curves.Path(0, level.terrain[0].y);
    level.terrain.slice(1).forEach((point) => terrainPath.lineTo(point.x, point.y));
    graphics.fillStyle(level.palette.soil, 1);
    graphics.beginPath();
    graphics.moveTo(0, worldHeight);
    level.terrain.forEach((point) => graphics.lineTo(point.x, point.y));
    graphics.lineTo(level.width, worldHeight);
    graphics.closePath();
    graphics.fillPath();

    graphics.lineStyle(8, level.palette.groundDark, 1);
    for (let index = 0; index < level.terrain.length - 1; index += 1) {
      const a = level.terrain[index];
      const b = level.terrain[index + 1];
      graphics.strokeLineShape(new Phaser.Geom.Line(a.x, a.y, b.x, b.y));
    }

    graphics.lineStyle(5, level.palette.ground, 1);
    for (let index = 0; index < level.terrain.length - 1; index += 1) {
      const a = level.terrain[index];
      const b = level.terrain[index + 1];
      graphics.strokeLineShape(new Phaser.Geom.Line(a.x, a.y - 5, b.x, b.y - 5));
    }

    this.drawDirtDecorations(graphics);
    level.obstacles.forEach((obstacle) => this.drawObstacle(graphics, obstacle));
  }

  // The soil below the terrain line is otherwise empty brown space — bury a
  // few small fossils/gems/roots in it for kids to spot. Positions are a
  // deterministic function of the level id + x (not Math.random()), so they
  // stay put across the repeated drawWorld() calls a single hole gets
  // (resize, landmark sprite arriving) instead of jittering every redraw.
  private drawDirtDecorations(graphics: Phaser.GameObjects.Graphics) {
    const level = this.level;
    const worldHeight = this.visibleWorldHeight();
    let hash = 0;
    for (let index = 0; index < level.id.length; index += 1) {
      hash = (hash * 31 + level.id.charCodeAt(index)) >>> 0;
    }

    const spacing = 260;
    for (let x = 90; x < level.width - 60; x += spacing) {
      const groundY = sampleTerrain(level.terrain, x);
      const bandTop = groundY + 34;
      const bandBottom = worldHeight - 28;
      if (bandBottom - bandTop < 24) {
        continue;
      }

      const seed = (hash + x * 2654435761) >>> 0;
      const kind = seed % 3;
      const px = x + ((seed >> 3) % 40) - 20;
      const y = bandTop + (((seed >> 6) % 100) / 100) * (bandBottom - bandTop);

      if (kind === 0) {
        graphics.fillStyle(0x7fd6ff, 0.5);
        graphics.fillCircle(px, y, 6);
        graphics.fillStyle(0xffffff, 0.45);
        graphics.fillCircle(px - 2, y - 2, 2);
      } else if (kind === 1) {
        graphics.lineStyle(3, 0x5a3b22, 0.4);
        graphics.beginPath();
        graphics.arc(px, y, 12, Math.PI, Math.PI * 1.8, false);
        graphics.strokePath();
      } else {
        graphics.lineStyle(2, 0x8a7a63, 0.4);
        graphics.strokeCircle(px, y, 7);
        graphics.strokeCircle(px, y, 4);
      }
    }
  }

  private drawObstacle(graphics: Phaser.GameObjects.Graphics, obstacle: CourseObstacle) {
    const rect = this.obstacleRect(obstacle);

    // If a landmark sprite is showing and this obstacle is the matching set-piece
    // (i.e. its center is near the sprite's x), skip the cosmetic draw but keep
    // the collision body — collision is handled separately in the physics loop.
    if (this.landmarkSpriteX !== undefined) {
      const obstacleCenterX = obstacle.x + obstacle.width * 0.5;
      if (Math.abs(obstacleCenterX - this.landmarkSpriteX) < 200) {
        return;
      }
    }

    const color = colorForObstacle(this.level, obstacle);
    graphics.lineStyle(3, 0x17212b, 0.28);
    graphics.fillStyle(color, 0.96);

    if (obstacle.kind === "pyramid") {
      const midX = rect.left + obstacle.width * 0.5;
      graphics.fillTriangle(rect.left, rect.bottom, midX, rect.top, rect.right, rect.bottom);
      graphics.strokeTriangle(rect.left, rect.bottom, midX, rect.top, rect.right, rect.bottom);
      graphics.fillStyle(0xb87938, 0.32);
      graphics.fillTriangle(midX, rect.top, rect.right, rect.bottom, midX + obstacle.width * 0.18, rect.bottom);
      graphics.lineStyle(2, 0x8b5d2d, 0.32);
      for (let row = 1; row <= 5; row += 1) {
        const y = rect.top + (obstacle.height * row) / 6;
        const inset = ((y - rect.top) / obstacle.height) * obstacle.width * 0.5;
        graphics.strokeLineShape(new Phaser.Geom.Line(rect.left + inset, y, rect.right - inset, y));
      }
      return;
    }

    if (obstacle.kind === "wood") {
      graphics.fillRoundedRect(rect.left, rect.top + obstacle.height * 0.22, obstacle.width, obstacle.height * 0.56, 16);
      graphics.strokeRoundedRect(rect.left, rect.top + obstacle.height * 0.22, obstacle.width, obstacle.height * 0.56, 16);
      graphics.lineStyle(2, 0x4e3522, 0.45);
      graphics.strokeLineShape(new Phaser.Geom.Line(rect.left + 12, rect.top + obstacle.height * 0.5, rect.right - 12, rect.top + obstacle.height * 0.5));
      return;
    }

    if (obstacle.kind === "mound") {
      graphics.fillEllipse(rect.left + obstacle.width * 0.5, rect.bottom, obstacle.width, obstacle.height * 1.6);
      graphics.strokeEllipse(rect.left + obstacle.width * 0.5, rect.bottom, obstacle.width, obstacle.height * 1.6);
      return;
    }

    if (obstacle.kind === "wall") {
      const brickHeight = obstacle.height / 3;
      for (let row = 0; row < 3; row += 1) {
        const offset = row % 2 === 0 ? 0 : obstacle.width * 0.16;
        for (let x = rect.left - offset; x < rect.right; x += obstacle.width * 0.38) {
          graphics.fillRoundedRect(x, rect.top + row * brickHeight, obstacle.width * 0.34, brickHeight - 2, 4);
          graphics.strokeRoundedRect(x, rect.top + row * brickHeight, obstacle.width * 0.34, brickHeight - 2, 4);
        }
      }
      return;
    }

    if (obstacle.kind === "ice") {
      graphics.fillTriangle(rect.left, rect.bottom, rect.left + obstacle.width * 0.34, rect.top, rect.right, rect.bottom);
      graphics.fillStyle(0xffffff, 0.45);
      graphics.fillTriangle(rect.left + obstacle.width * 0.28, rect.top + 8, rect.left + obstacle.width * 0.35, rect.top, rect.left + obstacle.width * 0.5, rect.top + 18);
      graphics.strokeTriangle(rect.left, rect.bottom, rect.left + obstacle.width * 0.34, rect.top, rect.right, rect.bottom);
      return;
    }

    if (obstacle.kind === "reef") {
      for (let index = 0; index < 4; index += 1) {
        const x = rect.left + index * (obstacle.width / 4) + 8;
        graphics.fillCircle(x, rect.bottom - 10 - (index % 2) * 8, 13 + (index % 2) * 4);
        graphics.strokeCircle(x, rect.bottom - 10 - (index % 2) * 8, 13 + (index % 2) * 4);
      }
      return;
    }

    if (obstacle.kind === "crate") {
      graphics.fillRoundedRect(rect.left, rect.top, obstacle.width, obstacle.height, 6);
      graphics.strokeRoundedRect(rect.left, rect.top, obstacle.width, obstacle.height, 6);
      graphics.lineStyle(3, 0x6a3b20, 0.45);
      graphics.strokeLineShape(new Phaser.Geom.Line(rect.left + 8, rect.top + 8, rect.right - 8, rect.bottom - 8));
      graphics.strokeLineShape(new Phaser.Geom.Line(rect.right - 8, rect.top + 8, rect.left + 8, rect.bottom - 8));
      return;
    }

    graphics.fillRoundedRect(rect.left, rect.top, obstacle.width, obstacle.height, 10);
    graphics.strokeRoundedRect(rect.left, rect.top, obstacle.width, obstacle.height, 10);
    graphics.fillStyle(0xffffff, 0.22);
    graphics.fillEllipse(rect.left + obstacle.width * 0.32, rect.top + obstacle.height * 0.28, obstacle.width * 0.28, obstacle.height * 0.18);
  }

  private drawClouds(graphics: Phaser.GameObjects.Graphics) {
    graphics.fillStyle(0xffffff, 0.35);
    for (let x = 120; x < this.level.width; x += 360) {
      const y = 64 + ((x / 360) % 3) * 22;
      graphics.fillEllipse(x, y, 95, 20);
      graphics.fillEllipse(x + 42, y - 5, 82, 18);
      graphics.fillEllipse(x + 90, y + 2, 116, 18);
    }
  }

  private visibleWorldHeight() {
    return Math.max(VIEW_HEIGHT, this.scale.height);
  }

  private drawMountains(graphics: Phaser.GameObjects.Graphics, spacingFactor: number, baseY: number, color: number, alpha: number) {
    graphics.fillStyle(color, alpha);
    const spacing = 360 * spacingFactor;
    for (let x = -80; x < this.level.width + 180; x += spacing) {
      const height = 86 + ((x / spacing) % 4) * 12;
      graphics.fillTriangle(x, baseY, x + spacing * 0.62, baseY - height, x + spacing * 1.28, baseY);
      graphics.fillTriangle(x + 70, baseY, x + spacing * 0.95, baseY - height * 0.78, x + spacing * 1.55, baseY);
    }
  }

  private drawLandmark(graphics: Phaser.GameObjects.Graphics, name: string, x: number, groundY: number, scale: number) {
    if (this.loadedSpriteKeys.has(this.level.imageKey)) {
      if (this.landmarkSprite) {
        this.landmarkSprite.destroy();
      }
      const sprite = this.add.image(x, groundY, this.level.imageKey);
      sprite.setOrigin(0.5, 1);
      sprite.setDepth(-1);
      const targetHeight = LANDMARK_SPRITE_HEIGHT * scale;
      sprite.setDisplaySize(sprite.width * (targetHeight / sprite.height), targetHeight);
      this.landmarkSprite = sprite;
      this.landmarkSpriteX = x;
      return;
    }

    const palette = this.level.palette;
    const s = scale;
    graphics.setDepth(-1);

    if (name.includes("pyramids")) {
      graphics.fillStyle(0xd8a653, 0.88);
      graphics.fillTriangle(x - 112 * s, groundY, x - 18 * s, groundY - 132 * s, x + 108 * s, groundY);
      graphics.fillStyle(0xc08b43, 0.75);
      graphics.fillTriangle(x - 18 * s, groundY - 132 * s, x + 108 * s, groundY, x + 22 * s, groundY);
      graphics.fillStyle(0xe2bd72, 0.82);
      graphics.fillTriangle(x - 158 * s, groundY, x - 96 * s, groundY - 74 * s, x - 22 * s, groundY);
    } else if (name.includes("Great Wall")) {
      graphics.fillStyle(0x8e6a49, 0.88);
      for (let index = 0; index < 6; index += 1) {
        graphics.fillRect(x - 92 * s + index * 32 * s, groundY - (28 + index * 5) * s, 28 * s, 22 * s);
      }
      graphics.lineStyle(5 * s, 0x5f4532, 0.9);
      graphics.strokeLineShape(new Phaser.Geom.Line(x - 92 * s, groundY - 30 * s, x + 96 * s, groundY - 58 * s));
    } else if (name.includes("Eiffel")) {
      graphics.lineStyle(5 * s, 0x354257, 0.9);
      graphics.strokeTriangle(x - 38 * s, groundY, x, groundY - 110 * s, x + 38 * s, groundY);
      graphics.strokeLineShape(new Phaser.Geom.Line(x - 22 * s, groundY - 54 * s, x + 22 * s, groundY - 54 * s));
    } else if (name.includes("Mount Fuji")) {
      graphics.fillStyle(0x6f84a5, 0.86);
      graphics.fillTriangle(x - 150 * s, groundY, x, groundY - 145 * s, x + 160 * s, groundY);
      graphics.fillStyle(0xffffff, 0.86);
      graphics.fillTriangle(x - 34 * s, groundY - 112 * s, x, groundY - 145 * s, x + 42 * s, groundY - 108 * s);
    } else if (name.includes("Taj Mahal")) {
      graphics.fillStyle(0xf2ead9, 0.96);
      graphics.fillRoundedRect(x - 82 * s, groundY - 58 * s, 164 * s, 58 * s, 12 * s);
      graphics.fillCircle(x, groundY - 66 * s, 46 * s);
      graphics.fillStyle(0xd8c8aa, 0.9);
      graphics.fillRect(x - 106 * s, groundY - 86 * s, 14 * s, 86 * s);
      graphics.fillRect(x + 92 * s, groundY - 86 * s, 14 * s, 86 * s);
      graphics.fillStyle(0xffffff, 0.72);
      graphics.fillRect(x - 58 * s, groundY - 28 * s, 116 * s, 12 * s);
    } else if (name.includes("Wat Arun") || name.includes("temple")) {
      // A central tall prang flanked by smaller spires (Wat Arun, Bangkok).
      graphics.fillStyle(0xe7dcc4, 0.94);
      const heights = [70, 96, 132, 96, 70];
      for (let index = 0; index < heights.length; index += 1) {
        const towerX = x - 86 * s + index * 43 * s;
        const height = heights[index] * s;
        graphics.fillRect(towerX - 15 * s, groundY - height, 30 * s, height);
        graphics.fillTriangle(towerX - 21 * s, groundY - height, towerX, groundY - height - 30 * s, towerX + 21 * s, groundY - height);
      }
    } else if (name.includes("steppe yurts")) {
      graphics.fillStyle(0xf2ead9, 0.95);
      for (let index = 0; index < 3; index += 1) {
        const yurtX = x - 70 * s + index * 70 * s;
        graphics.fillEllipse(yurtX, groundY - 10 * s, 58 * s, 42 * s);
        graphics.fillStyle(0xb46445, 0.85);
        graphics.fillRect(yurtX - 10 * s, groundY - 20 * s, 20 * s, 24 * s);
        graphics.fillStyle(0xf2ead9, 0.95);
      }
    } else if (name.includes("volcanic cones") || name.includes("Mount Erebus")) {
      graphics.fillStyle(name.includes("Erebus") ? 0x6c7278 : 0x5f5f5f, 0.92);
      graphics.fillTriangle(x - 112 * s, groundY, x - 18 * s, groundY - 126 * s, x + 92 * s, groundY);
      graphics.fillTriangle(x + 22 * s, groundY, x + 82 * s, groundY - 86 * s, x + 148 * s, groundY);
      graphics.fillStyle(name.includes("Erebus") ? 0xe8fbff : 0xe96b3a, 0.82);
      graphics.fillEllipse(x - 18 * s, groundY - 124 * s, 44 * s, 16 * s);
    } else if (name.includes("Grand Canyon")) {
      graphics.fillStyle(0xc75f36, 0.78);
      graphics.fillTriangle(x - 120 * s, groundY, x - 40 * s, groundY - 72 * s, x + 34 * s, groundY);
      graphics.fillStyle(0x93482f, 0.72);
      graphics.fillTriangle(x - 20 * s, groundY, x + 70 * s, groundY - 58 * s, x + 132 * s, groundY);
    } else if (name.includes("Mayan pyramid")) {
      graphics.fillStyle(0x9d7b4f, 0.94);
      for (let row = 0; row < 5; row += 1) {
        const width = (180 - row * 28) * s;
        graphics.fillRect(x - width * 0.5, groundY - (row + 1) * 20 * s, width, 18 * s);
      }
      graphics.fillStyle(0x6f5439, 0.75);
      graphics.fillRect(x - 12 * s, groundY - 72 * s, 24 * s, 72 * s);
    } else if (name.includes("Machu")) {
      graphics.fillStyle(0x62785b, 0.9);
      for (let index = 0; index < 5; index += 1) {
        graphics.fillRect(x - 80 * s + index * 34 * s, groundY - (24 + index * 8) * s, 30 * s, 18 * s);
      }
    } else if (name.includes("Colosseum")) {
      graphics.fillStyle(0xb38d63, 0.92);
      graphics.fillRoundedRect(x - 112 * s, groundY - 82 * s, 224 * s, 82 * s, 18 * s);
      graphics.fillStyle(0x6e5641, 0.68);
      for (let index = 0; index < 8; index += 1) {
        graphics.fillRoundedRect(x - 92 * s + index * 26 * s, groundY - 58 * s, 14 * s, 36 * s, 7 * s);
      }
    } else if (name.includes("Big Ben")) {
      graphics.fillStyle(0x8b7559, 0.94);
      graphics.fillRect(x - 28 * s, groundY - 130 * s, 56 * s, 130 * s);
      graphics.fillStyle(0x4f3d30, 0.9);
      graphics.fillTriangle(x - 36 * s, groundY - 130 * s, x, groundY - 174 * s, x + 36 * s, groundY - 130 * s);
      graphics.fillStyle(0xf4ead0, 0.9);
      graphics.fillCircle(x, groundY - 102 * s, 18 * s);
    } else if (name.includes("windmills")) {
      graphics.fillStyle(0xf3efe0, 0.95);
      graphics.fillRect(x - 20 * s, groundY - 78 * s, 40 * s, 78 * s);
      graphics.fillStyle(0x835d3e, 0.9);
      graphics.fillTriangle(x - 28 * s, groundY - 78 * s, x, groundY - 116 * s, x + 28 * s, groundY - 78 * s);
      graphics.lineStyle(5 * s, 0x68472f, 0.88);
      graphics.strokeLineShape(new Phaser.Geom.Line(x - 56 * s, groundY - 86 * s, x + 56 * s, groundY - 54 * s));
      graphics.strokeLineShape(new Phaser.Geom.Line(x - 16 * s, groundY - 118 * s, x + 16 * s, groundY - 24 * s));
    } else if (name.includes("Greek island columns")) {
      graphics.fillStyle(0xf1ead8, 0.94);
      for (let index = 0; index < 4; index += 1) {
        const columnX = x - 66 * s + index * 44 * s;
        graphics.fillRect(columnX - 10 * s, groundY - 72 * s, 20 * s, 72 * s);
        graphics.fillRect(columnX - 18 * s, groundY - 78 * s, 36 * s, 8 * s);
      }
    } else if (name.includes("fjord cliffs")) {
      graphics.fillStyle(0x5f7180, 0.9);
      graphics.fillTriangle(x - 160 * s, groundY, x - 88 * s, groundY - 128 * s, x - 12 * s, groundY);
      graphics.fillTriangle(x + 152 * s, groundY, x + 78 * s, groundY - 118 * s, x + 10 * s, groundY);
      graphics.fillStyle(palette.water, 0.72);
      graphics.fillRect(x - 20 * s, groundY - 10 * s, 40 * s, 18 * s);
    } else if (name.includes("Spanish plateau")) {
      graphics.fillStyle(0x9b7650, 0.88);
      graphics.fillRect(x - 126 * s, groundY - 52 * s, 252 * s, 52 * s);
      graphics.fillStyle(0x6e563e, 0.45);
      graphics.fillTriangle(x - 96 * s, groundY, x - 54 * s, groundY - 52 * s, x + 20 * s, groundY);
    } else if (name.includes("Opera")) {
      graphics.fillStyle(0xf4f0df, 0.94);
      graphics.fillTriangle(x - 78 * s, groundY, x - 22 * s, groundY - 82 * s, x + 10 * s, groundY);
      graphics.fillTriangle(x - 20 * s, groundY, x + 36 * s, groundY - 96 * s, x + 78 * s, groundY);
      graphics.fillStyle(0x356f8e, 0.5);
      graphics.fillRect(x - 92 * s, groundY - 4 * s, 190 * s, 10 * s);
    } else if (name.includes("iceberg") || name.includes("glacier")) {
      graphics.fillStyle(0xebfbff, 0.94);
      graphics.fillTriangle(x - 92 * s, groundY, x - 26 * s, groundY - 94 * s, x + 38 * s, groundY);
      graphics.fillStyle(0xb8e3ee, 0.86);
      graphics.fillTriangle(x + 16 * s, groundY, x + 60 * s, groundY - 64 * s, x + 96 * s, groundY);
    } else if (name.includes("Victoria Falls")) {
      graphics.fillStyle(0x6e785f, 0.92);
      graphics.fillRect(x - 150 * s, groundY - 182 * s, 300 * s, 184 * s);
      graphics.fillStyle(0x43533f, 0.55);
      graphics.fillTriangle(x - 150 * s, groundY, x - 78 * s, groundY - 170 * s, x - 12 * s, groundY);
      graphics.fillTriangle(x + 150 * s, groundY, x + 72 * s, groundY - 166 * s, x + 16 * s, groundY);
      graphics.fillStyle(palette.water, 0.92);
      graphics.fillRoundedRect(x - 66 * s, groundY - 176 * s, 48 * s, 192 * s, 12 * s);
      graphics.fillRoundedRect(x - 8 * s, groundY - 170 * s, 62 * s, 194 * s, 12 * s);
      graphics.fillStyle(0xe8fbff, 0.68);
      graphics.fillRoundedRect(x - 51 * s, groundY - 170 * s, 12 * s, 176 * s, 6 * s);
      graphics.fillRoundedRect(x + 18 * s, groundY - 164 * s, 16 * s, 176 * s, 6 * s);
      graphics.fillStyle(0xffffff, 0.32);
      graphics.fillEllipse(x - 28 * s, groundY + 10 * s, 120 * s, 32 * s);
      graphics.fillEllipse(x + 50 * s, groundY + 8 * s, 132 * s, 30 * s);
    } else if (name.includes("Falls")) {
      graphics.fillStyle(palette.mid, 0.78);
      graphics.fillRect(x - 72 * s, groundY - 88 * s, 144 * s, 88 * s);
      graphics.fillStyle(palette.water, 0.82);
      graphics.fillRoundedRect(x - 20 * s, groundY - 82 * s, 42 * s, 88 * s, 8 * s);
    } else if (name.includes("Uluru")) {
      graphics.fillStyle(0xb95731, 0.9);
      graphics.fillEllipse(x, groundY - 22 * s, 220 * s, 86 * s);
      graphics.fillStyle(0x8e3f25, 0.62);
      graphics.fillEllipse(x + 34 * s, groundY - 16 * s, 146 * s, 54 * s);
    } else if (name.includes("Statue of Liberty")) {
      graphics.fillStyle(0x72a99a, 0.92);
      graphics.fillRect(x - 18 * s, groundY - 92 * s, 36 * s, 92 * s);
      graphics.fillCircle(x, groundY - 112 * s, 20 * s);
      graphics.fillTriangle(x + 18 * s, groundY - 88 * s, x + 72 * s, groundY - 138 * s, x + 30 * s, groundY - 78 * s);
      graphics.fillStyle(0x8f7356, 0.9);
      graphics.fillRect(x - 40 * s, groundY - 20 * s, 80 * s, 20 * s);
    } else if (name.includes("Caribbean cove") || name.includes("coral coast")) {
      graphics.fillStyle(palette.water, 0.65);
      graphics.fillEllipse(x, groundY + 6 * s, 230 * s, 38 * s);
      graphics.fillStyle(0xf2d58e, 0.9);
      graphics.fillEllipse(x - 12 * s, groundY - 2 * s, 180 * s, 30 * s);
      graphics.fillStyle(0x5aa053, 0.85);
      graphics.fillTriangle(x + 62 * s, groundY - 6 * s, x + 102 * s, groundY - 68 * s, x + 118 * s, groundY - 6 * s);
    } else if (name.includes("Panama canal locks")) {
      graphics.fillStyle(0x7a6650, 0.9);
      graphics.fillRect(x - 138 * s, groundY - 46 * s, 276 * s, 46 * s);
      graphics.fillStyle(palette.water, 0.84);
      graphics.fillRect(x - 112 * s, groundY - 36 * s, 224 * s, 26 * s);
      graphics.fillStyle(0x4f3f33, 0.72);
      graphics.fillRect(x - 12 * s, groundY - 46 * s, 24 * s, 46 * s);
    } else if (name.includes("Amazon River")) {
      graphics.fillStyle(0x2e7d50, 0.9);
      graphics.fillEllipse(x - 70 * s, groundY - 52 * s, 90 * s, 78 * s);
      graphics.fillEllipse(x + 44 * s, groundY - 72 * s, 112 * s, 88 * s);
      graphics.fillStyle(palette.water, 0.86);
      graphics.fillRoundedRect(x - 128 * s, groundY - 20 * s, 256 * s, 34 * s, 17 * s);
    } else if (name.includes("Christ the Redeemer")) {
      graphics.fillStyle(0xdedbd2, 0.92);
      graphics.fillRect(x - 10 * s, groundY - 112 * s, 20 * s, 112 * s);
      graphics.fillRect(x - 62 * s, groundY - 94 * s, 124 * s, 14 * s);
      graphics.fillCircle(x, groundY - 126 * s, 16 * s);
    } else if (name.includes("pampas grassland")) {
      graphics.fillStyle(0xc6aa5e, 0.8);
      for (let index = 0; index < 16; index += 1) {
        const grassX = x - 130 * s + index * 18 * s;
        graphics.fillTriangle(grassX, groundY, grassX + 6 * s, groundY - (24 + (index % 3) * 10) * s, grassX + 12 * s, groundY);
      }
    } else if (name.includes("Andes")) {
      graphics.fillStyle(0x6f766f, 0.92);
      graphics.fillTriangle(x - 150 * s, groundY, x - 50 * s, groundY - 145 * s, x + 26 * s, groundY);
      graphics.fillTriangle(x - 22 * s, groundY, x + 70 * s, groundY - 126 * s, x + 158 * s, groundY);
      graphics.fillStyle(0xffffff, 0.7);
      graphics.fillTriangle(x - 78 * s, groundY - 104 * s, x - 50 * s, groundY - 145 * s, x - 22 * s, groundY - 98 * s);
    } else if (name.includes("Galapagos arch")) {
      graphics.lineStyle(18 * s, 0x7a6b58, 0.92);
      graphics.strokeCircle(x, groundY - 18 * s, 60 * s);
      graphics.fillStyle(palette.skyBottom, 1);
      graphics.fillRect(x - 54 * s, groundY - 22 * s, 108 * s, 46 * s);
    } else if (name.includes("coffee hills")) {
      graphics.fillStyle(0x3e7b47, 0.86);
      graphics.fillEllipse(x - 68 * s, groundY + 6 * s, 140 * s, 70 * s);
      graphics.fillEllipse(x + 48 * s, groundY + 2 * s, 150 * s, 78 * s);
      graphics.fillStyle(0x244f2b, 0.55);
      for (let index = 0; index < 5; index += 1) {
        graphics.strokeLineShape(new Phaser.Geom.Line(x - 106 * s, groundY - (index * 9 + 2) * s, x + 112 * s, groundY - (index * 9 + 12) * s));
      }
    } else if (name.includes("salt flat")) {
      graphics.fillStyle(0xf5f1df, 0.86);
      graphics.fillEllipse(x, groundY + 4 * s, 260 * s, 48 * s);
      graphics.lineStyle(2 * s, 0xc8d2d0, 0.6);
      for (let index = 0; index < 5; index += 1) {
        graphics.strokeLineShape(new Phaser.Geom.Line(x - 110 * s + index * 44 * s, groundY - 14 * s, x - 80 * s + index * 44 * s, groundY + 18 * s));
      }
    } else if (name.includes("Moai")) {
      graphics.fillStyle(0x746c60, 0.94);
      for (let index = 0; index < 3; index += 1) {
        const headX = x - 58 * s + index * 58 * s;
        graphics.fillRoundedRect(headX - 17 * s, groundY - 78 * s, 34 * s, 78 * s, 12 * s);
        graphics.fillStyle(0x453f39, 0.82);
        graphics.fillRect(headX - 8 * s, groundY - 52 * s, 16 * s, 5 * s);
        graphics.fillStyle(0x746c60, 0.94);
      }
    } else if (name.includes("island archipelago")) {
      graphics.fillStyle(palette.water, 0.72);
      graphics.fillEllipse(x, groundY + 8 * s, 260 * s, 44 * s);
      graphics.fillStyle(0x4f9b57, 0.9);
      graphics.fillEllipse(x - 70 * s, groundY - 4 * s, 82 * s, 28 * s);
      graphics.fillEllipse(x + 36 * s, groundY - 8 * s, 94 * s, 32 * s);
      graphics.fillEllipse(x + 106 * s, groundY - 2 * s, 64 * s, 24 * s);
    } else if (name.includes("research domes")) {
      graphics.fillStyle(0xe9f3f5, 0.94);
      graphics.fillEllipse(x - 48 * s, groundY - 4 * s, 92 * s, 70 * s);
      graphics.fillEllipse(x + 42 * s, groundY - 2 * s, 86 * s, 62 * s);
      graphics.fillStyle(0x4b839d, 0.58);
      graphics.fillRect(x - 86 * s, groundY - 28 * s, 170 * s, 18 * s);
    } else if (name.includes("South Pole marker")) {
      graphics.fillStyle(0xe05243, 0.95);
      graphics.fillRect(x - 5 * s, groundY - 112 * s, 10 * s, 112 * s);
      graphics.fillStyle(0xffffff, 0.95);
      graphics.fillTriangle(x + 5 * s, groundY - 112 * s, x + 78 * s, groundY - 92 * s, x + 5 * s, groundY - 72 * s);
      graphics.fillStyle(0x2e6d9f, 0.62);
      graphics.fillEllipse(x, groundY + 4 * s, 130 * s, 18 * s);
    } else if (name.includes("ice shelf") || name.includes("sea ice")) {
      graphics.fillStyle(0xe8fbff, 0.95);
      graphics.fillRect(x - 130 * s, groundY - 38 * s, 260 * s, 42 * s);
      graphics.fillStyle(0xb6dce8, 0.72);
      graphics.fillTriangle(x - 72 * s, groundY + 4 * s, x - 34 * s, groundY - 38 * s, x + 6 * s, groundY + 4 * s);
    } else if (name.includes("baobab")) {
      graphics.fillStyle(0x765232, 1);
      graphics.fillRoundedRect(x - 18 * s, groundY - 76 * s, 36 * s, 78 * s, 14 * s);
      graphics.fillStyle(0x4b8d3a, 0.95);
      graphics.fillCircle(x - 34 * s, groundY - 82 * s, 30 * s);
      graphics.fillCircle(x + 2 * s, groundY - 101 * s, 35 * s);
      graphics.fillCircle(x + 42 * s, groundY - 82 * s, 28 * s);
    } else if (name.includes("Table Mountain")) {
      graphics.fillStyle(0x5f7166, 0.9);
      graphics.fillRect(x - 118 * s, groundY - 82 * s, 236 * s, 34 * s);
      graphics.fillTriangle(x - 150 * s, groundY, x - 118 * s, groundY - 82 * s, x - 24 * s, groundY);
      graphics.fillTriangle(x + 150 * s, groundY, x + 118 * s, groundY - 82 * s, x + 18 * s, groundY);
      graphics.fillStyle(0xffffff, 0.42);
      graphics.fillEllipse(x, groundY - 92 * s, 210 * s, 18 * s);
    } else if (name.includes("Sahara dunes")) {
      graphics.fillStyle(0xdcae55, 0.82);
      graphics.fillEllipse(x - 54 * s, groundY + 8 * s, 170 * s, 70 * s);
      graphics.fillStyle(0xc58e3f, 0.54);
      graphics.fillEllipse(x + 42 * s, groundY + 8 * s, 190 * s, 78 * s);
    } else if (name.includes("rainforest canopy")) {
      graphics.fillStyle(0x365f36, 0.9);
      for (let index = 0; index < 5; index += 1) {
        const treeX = x - 92 * s + index * 46 * s;
        graphics.fillStyle(0x704b2c, 0.92);
        graphics.fillRoundedRect(treeX - 7 * s, groundY - 76 * s, 14 * s, 80 * s, 6 * s);
        graphics.fillStyle(index % 2 === 0 ? 0x2f7c43 : 0x3f9050, 0.95);
        graphics.fillCircle(treeX, groundY - 92 * s, 38 * s);
      }
    } else if (name.includes("market tents")) {
      for (let index = 0; index < 3; index += 1) {
        const tentX = x - 72 * s + index * 58 * s;
        graphics.fillStyle(index % 2 === 0 ? 0xe05243 : 0xf2bb3c, 0.9);
        graphics.fillTriangle(tentX - 28 * s, groundY - 18 * s, tentX, groundY - 58 * s, tentX + 28 * s, groundY - 18 * s);
        graphics.fillStyle(0x6b4731, 0.86);
        graphics.fillRect(tentX - 24 * s, groundY - 18 * s, 48 * s, 22 * s);
      }
    } else if (name.includes("dune") || name.includes("desert")) {
      graphics.fillStyle(palette.sand, 0.9);
      graphics.fillEllipse(x - 54 * s, groundY + 8 * s, 180 * s, 64 * s);
      graphics.fillStyle(0xffffff, 0.14);
      graphics.fillEllipse(x + 48 * s, groundY + 6 * s, 196 * s, 70 * s);
    } else if (name.includes("rainforest") || name.includes("forest")) {
      for (let index = 0; index < 5; index += 1) {
        const treeX = x - 92 * s + index * 46 * s;
        graphics.fillStyle(0x6f4a2c, 0.92);
        graphics.fillRoundedRect(treeX - 7 * s, groundY - 70 * s, 14 * s, 74 * s, 6 * s);
        graphics.fillStyle(index % 2 === 0 ? 0x2f7c43 : 0x3f9050, 0.95);
        graphics.fillCircle(treeX, groundY - 84 * s, 34 * s);
      }
    } else if (name.includes("falls") || name.includes("waterfall")) {
      graphics.fillStyle(palette.mid, 0.82);
      graphics.fillRect(x - 74 * s, groundY - 122 * s, 148 * s, 122 * s);
      graphics.fillStyle(palette.water, 0.9);
      graphics.fillRoundedRect(x - 22 * s, groundY - 116 * s, 44 * s, 122 * s, 8 * s);
      graphics.fillStyle(0xffffff, 0.4);
      graphics.fillEllipse(x, groundY + 6 * s, 120 * s, 22 * s);
    } else if (
      name.includes("coral") || name.includes("atoll") || name.includes("lagoon") ||
      name.includes("island") || name.includes("isle") || name.includes("reef") ||
      name.includes("bay") || name.includes("coast")
    ) {
      graphics.fillStyle(palette.water, 0.7);
      graphics.fillEllipse(x, groundY + 8 * s, 250 * s, 40 * s);
      graphics.fillStyle(0x4f9b57, 0.9);
      graphics.fillEllipse(x - 40 * s, groundY - 4 * s, 120 * s, 34 * s);
      graphics.fillStyle(0x6f4a2c, 0.9);
      graphics.fillRect(x + 40 * s, groundY - 60 * s, 8 * s, 60 * s);
      graphics.fillStyle(0x3f9050, 0.92);
      graphics.fillCircle(x + 44 * s, groundY - 64 * s, 26 * s);
    } else if (name.includes("steppe") || name.includes("plain") || name.includes("grassland")) {
      graphics.fillStyle(0xc6aa5e, 0.72);
      for (let index = 0; index < 14; index += 1) {
        const gx = x - 120 * s + index * 18 * s;
        graphics.fillTriangle(gx, groundY, gx + 5 * s, groundY - (20 + (index % 3) * 8) * s, gx + 10 * s, groundY);
      }
    } else {
      graphics.fillStyle(palette.mid, 0.82);
      graphics.fillTriangle(x - 86 * s, groundY, x, groundY - 100 * s, x + 96 * s, groundY);
      graphics.fillStyle(0xffffff, 0.62);
      graphics.fillTriangle(x - 24 * s, groundY - 72 * s, x, groundY - 100 * s, x + 26 * s, groundY - 70 * s);
    }
  }

  private emitHud(message?: HudState["message"]) {
    this.game.events.emit("hud:update", {
      level: this.level,
      strokes: this.strokes,
      power: this.aimingPower,
      message,
    } satisfies HudState);
  }
}

const config: Phaser.Types.Core.GameConfig = {
  type: Phaser.AUTO,
  parent: "game-container",
  backgroundColor: "#75baff",
  scale: {
    mode: Phaser.Scale.RESIZE,
    parent: "game-container",
    width: 960,
    height: VIEW_HEIGHT,
  },
  render: {
    antialias: true,
    pixelArt: false,
  },
  scene: [GeographyGolfScene],
};

const game = new Phaser.Game(config);
(window as unknown as { __game: Phaser.Game }).__game = game;

const holeLabel = getElement<HTMLElement>("hole-label");
const parLabel = getElement<HTMLElement>("par-label");
const shotsLabel = getElement<HTMLElement>("shots-label");
const countryLabel = getElement<HTMLElement>("country-label");
const continentChip = getElement<HTMLElement>("continent-chip");
const landmarkLabel = getElement<HTMLElement>("landmark-label");
const environmentLabel = getElement<HTMLElement>("environment-label");
const factText = getElement<HTMLElement>("fact-text");
const factList = getElement<HTMLElement>("fact-list");
const placeImage = getElement<HTMLImageElement>("place-image");
const powerFill = getElement<HTMLElement>("power-fill");
const messageCard = getElement<HTMLElement>("message-card");
const messageTitle = getElement<HTMLElement>("message-title");
const messageBody = getElement<HTMLElement>("message-body");
const continentSelect = getElement<HTMLSelectElement>("continent-select");
const levelSelect = getElement<HTMLSelectElement>("level-select");
const restartButton = getElement<HTMLButtonElement>("restart-button");
const previousButton = getElement<HTMLButtonElement>("prev-button");
const nextButton = getElement<HTMLButtonElement>("next-button");
const splashScreen = getElement<HTMLElement>("splash-screen");
const startButton = getElement<HTMLButtonElement>("start-button");
const achievementsButton = getElement<HTMLButtonElement>("achievements-button");
const achievementsCloseButton = getElement<HTMLButtonElement>("achievements-close-button");
const achievementsPanel = getElement<HTMLElement>("achievements-panel");
const achievementsList = getElement<HTMLElement>("achievements-list");
const achievementsCount = getElement<HTMLElement>("achievements-count");
const achievementToast = getElement<HTMLElement>("achievement-toast");
const achievementToastIcon = getElement<HTMLElement>("achievement-toast-icon");
const achievementToastTitle = getElement<HTMLElement>("achievement-toast-title");
const achievementToastText = getElement<HTMLElement>("achievement-toast-text");

let suppressSelectEvents = false;
let messageTimer = window.setTimeout(() => undefined, 0);
let currentLevelIndex = 0;
let currentFactsKey = "";
let currentSpeechText = "";
// The same card text as individual sentences, so each can match its own
// recorded clip (empty → whole-text TTS, the pre-voiceover behavior).
let currentSpeechParts: string[] = [];
let hasStarted = false;
let achievementToastTimer = window.setTimeout(() => undefined, 0);
const FALLBACK_PLACE_IMAGE = "./place-images/world-tour.png";

CONTINENTS.forEach((continent) => {
  const option = document.createElement("option");
  option.value = continent.id;
  option.textContent = continent.name;
  continentSelect.appendChild(option);
});

for (let level = 1; level <= 20; level += 1) {
  const option = document.createElement("option");
  option.value = `${level}`;
  option.textContent = `${level}`;
  levelSelect.appendChild(option);
}

function isLevelUnlocked(index: number) {
  return clampLevelIndex(index) <= maxUnlockedIndex;
}

function refreshUnlockControls() {
  const selectedContinent = continentSelect.value as ContinentId;

  Array.from(continentSelect.options).forEach((option, index) => {
    const startIndex = index * 20;
    const isUnlocked = startIndex <= maxUnlockedIndex;
    option.disabled = !isUnlocked;
    option.textContent = `${CONTINENTS[index].name}${isUnlocked ? "" : " 🔒"}`;
  });

  Array.from(levelSelect.options).forEach((option) => {
    const holeNumber = Number(option.value);
    const levelIndex = levelIndexFor(selectedContinent, holeNumber);
    const isUnlocked = isLevelUnlocked(levelIndex);
    option.disabled = !isUnlocked;
    option.textContent = `${holeNumber}${isUnlocked ? "" : " 🔒"}`;
  });

  previousButton.disabled = currentLevelIndex <= 0;
  nextButton.disabled = currentLevelIndex >= maxUnlockedIndex;
}

function badgePositionStyles(index: number) {
  return `--badge-col: ${index % 6}; --badge-row: ${Math.floor(index / 6)};`;
}

function renderAchievements() {
  achievementsCount.textContent = `${earnedAchievements.size}/${ACHIEVEMENTS.length}`;
  achievementsList.replaceChildren(
    ...ACHIEVEMENTS.map((achievement) => {
      const isEarned = earnedAchievements.has(achievement.id);
      const item = document.createElement("article");
      item.className = `achievement-item${isEarned ? "" : " is-locked"}`;
      item.setAttribute("aria-label", `${achievement.title}: ${isEarned ? achievement.description : "Locked"}`);

      const icon = document.createElement("span");
      icon.className = "badge-icon";
      icon.setAttribute("aria-hidden", "true");
      icon.setAttribute("style", badgePositionStyles(achievement.badgeIndex));

      const text = document.createElement("div");
      const title = document.createElement("strong");
      title.textContent = achievement.title;
      const description = document.createElement("p");
      description.textContent = isEarned ? achievement.description : "Locked";
      text.append(title, description);
      item.append(icon, text);
      return item;
    }),
  );
}

function showAchievementToast(achievement: Achievement) {
  achievementToastIcon.setAttribute("style", badgePositionStyles(achievement.badgeIndex));
  achievementToastTitle.textContent = achievement.title;
  achievementToastText.textContent = achievement.description;
  achievementToast.classList.remove("is-hidden");
  window.clearTimeout(achievementToastTimer);
  achievementToastTimer = window.setTimeout(() => {
    achievementToast.classList.add("is-hidden");
  }, 3600);
}

function toggleAchievements(forceOpen?: boolean) {
  const shouldOpen = forceOpen ?? achievementsPanel.classList.contains("is-hidden");
  achievementsPanel.classList.toggle("is-hidden", !shouldOpen);
  achievementsButton.setAttribute("aria-expanded", `${shouldOpen}`);
  if (shouldOpen) {
    renderAchievements();
    achievementsCloseButton.focus();
  } else {
    achievementsButton.focus();
  }
}

function selectLevelFromControls() {
  if (suppressSelectEvents) {
    return;
  }

  const continent = continentSelect.value as ContinentId;
  const level = Number(levelSelect.value);
  const requestedIndex = levelIndexFor(continent, level);

  if (!isLevelUnlocked(requestedIndex)) {
    game.events.emit("ui:level", currentLevelIndex);
    return;
  }

  game.events.emit("ui:level", requestedIndex);
}

function selectContinentFromControls() {
  if (suppressSelectEvents) {
    return;
  }

  const continent = continentSelect.value as ContinentId;
  const firstIndex = levelIndexFor(continent, 1);
  if (!isLevelUnlocked(firstIndex)) {
    game.events.emit("ui:level", currentLevelIndex);
    return;
  }

  const maxHoleForContinent = Math.min(20, maxUnlockedIndex - firstIndex + 1);
  const requestedHole = Phaser.Math.Clamp(Number(levelSelect.value), 1, maxHoleForContinent);
  game.events.emit("ui:level", levelIndexFor(continent, requestedHole));
}

function placeImageSrc(level: CourseLevel) {
  return `./place-photos/${level.imageKey}.jpg`;
}

function placeIllustrationSrc(level: CourseLevel) {
  return `./place-images/${level.imageKey}.svg`;
}

function placeLandmarkSpriteSrc(level: CourseLevel) {
  return `./landmark-sprites/${level.imageKey}.png`;
}

function setPlaceImage(level: CourseLevel) {
  const nextSrc = placeImageSrc(level);
  placeImage.alt = `${level.country} ${level.landmark} illustration`;
  if (placeImage.dataset.currentSrc === nextSrc) {
    return;
  }

  placeImage.dataset.currentSrc = nextSrc;
  placeImage.dataset.fallbackStage = "photo";
  placeImage.dataset.illustrationSrc = placeIllustrationSrc(level);
  placeImage.dataset.landmarkSpriteSrc = placeLandmarkSpriteSrc(level);
  placeImage.classList.remove("is-landmark-fallback");
  placeImage.src = nextSrc;
}

function renderFactItems(facts: string[]) {
  const nextFactsKey = facts.join("\u001f");
  if (currentFactsKey === nextFactsKey) {
    return;
  }

  currentFactsKey = nextFactsKey;
  const items = facts.map((fact, index) => {
    const item = index === 0 ? factText : document.createElement("li");
    item.textContent = fact;
    return item;
  });
  factList.replaceChildren(...items);
}

function startGame() {
  if (hasStarted) {
    return;
  }

  hasStarted = true;
  splashScreen.classList.add("is-hidden");
  startButton.blur();
  evaluateAchievements();
}

// Mute toggle (clint-engine ctx.settings) — fresh players start muted (engine's
// built-in `muted: true` default; Q11), a tap flips it and the choice persists on
// this device. playTone() (source of every sfx.* call) checks ctx.settings directly,
// so this button and the engine settings blob are the only source of truth — no
// separate local mirror to drift out of sync.
const muteButton = getElement<HTMLButtonElement>("mute-button");

function syncMuteButton() {
  const muted = !!ctx.settings.get("muted");
  muteButton.textContent = muted ? "🔇" : "🔊";
  muteButton.setAttribute("aria-pressed", String(!muted));
}

muteButton.addEventListener("click", () => {
  ctx.settings.set("muted", !ctx.settings.get("muted"));
});
ctx.settings.onChange((key: string) => {
  if (key === "muted") {
    syncMuteButton();
  }
});
syncMuteButton();

const speakFactButton = getElement<HTMLButtonElement>("speak-fact-button");
const speechSupported = "speechSynthesis" in window && "SpeechSynthesisUtterance" in window;

// Pre-recorded narration (Kokoro af_heart) for the fixed fact sentences. A hit
// plays a real clip; anything not in the manifest (or a clip that fails to load)
// falls through to the browser voice below, so nothing ever goes silent.
// vo-manifest.json is the set of fact keys that have a clip; the key is the same
// h*31 hash build-voiceover.mjs used to name the files.
const voKeys = new Set<string>();
let voAudio: HTMLAudioElement | null = null;
function voKey(text: string): string {
  const s = text.replace(/\s+/g, " ").trim();
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return "f" + h.toString(36);
}
fetch("vo/vo-manifest.json")
  .then((r) => (r.ok ? r.json() : []))
  .then((keys: string[]) => { for (const k of keys) voKeys.add(k); })
  .catch(() => { /* no clips shipped — TTS-only, fine */ });

function stopSpeaking() {
  speakGeneration++; // abandon any in-flight clip/TTS part sequence
  if (speechSupported) {
    window.speechSynthesis.cancel();
  }
  if (voAudio) { voAudio.pause(); voAudio = null; }
  speakFactButton.classList.remove("is-speaking");
}

// Generation token: bumping it silently abandons any in-flight part sequence
// (Scoop Troop's cancel-token model — kids tap the button mid-read constantly).
let speakGeneration = 0;

function speakTextViaTts(text: string, onDone: () => void) {
  if (!speechSupported) { onDone(); return; }
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.rate = 0.92;
  utterance.onend = onDone;
  utterance.onerror = onDone;
  window.speechSynthesis.speak(utterance);
}

// Speak a list of sentences in order: a recorded clip when one exists for that
// exact sentence, the browser voice for any that don't (first playtest found
// the completed-hole card joins several facts into one string — keying the
// whole block matched nothing and everything fell back to TTS).
function speakParts(parts: string[]) {
  const generation = ++speakGeneration;
  let index = 0;
  const next = () => {
    if (generation !== speakGeneration) return; // stopped or restarted
    if (index >= parts.length) {
      voAudio = null;
      speakFactButton.classList.remove("is-speaking");
      return;
    }
    const part = parts[index++];
    const key = voKey(part);
    if (voKeys.has(key)) {
      voAudio = new Audio(`vo/${key}.wav`);
      voAudio.onended = next;
      voAudio.onerror = () => { voAudio = null; speakTextViaTts(part, next); };
      voAudio.play().catch(() => { voAudio = null; speakTextViaTts(part, next); });
    } else {
      speakTextViaTts(part, next);
    }
  };
  next();
}

function startSpeaking() {
  if (!speechSupported && voKeys.size === 0) return;
  speakFactButton.classList.add("is-speaking");
  // Split the card text into its sentences so each can match its own clip;
  // the joined-block key never matches (it's a composite, not a corpus line).
  const parts = currentSpeechParts.length > 0 ? currentSpeechParts : [currentSpeechText];
  speakParts(parts);
}

function toggleSpeaking() {
  if (!currentSpeechText) return;

  // Already reading (either a clip or the browser voice)? This tap stops it.
  if ((voAudio && !voAudio.paused) || (speechSupported && window.speechSynthesis.speaking)) {
    stopSpeaking();
    // Explicit "stop reading to me" gesture — persist it. (Automatic stops from
    // stopSpeaking()'s other call site, a level change, are bookkeeping, not a
    // preference change, so they deliberately do NOT touch ctx.settings.)
    ctx.settings.set("readAloud", false);
    return;
  }

  startSpeaking();
  // Explicit "read this to me" gesture — persist it (ctx.settings 'readAloud',
  // engine default true). Nothing reads this back to auto-narrate on load today
  // (SpeechSynthesis without a fresh user gesture is unreliable on iPad Safari
  // anyway) — this just stops the preference resetting to "unknown" every session.
  ctx.settings.set("readAloud", true);
}

// Auto-read the hole-complete card when read-aloud is already on. This is the
// one place auto-narration is safe: the hole-out happened inside the same
// gesture chain as the shot that sank it (a tap), same as a fresh button
// press, so it doesn't hit iPad Safari's no-gesture speech restriction.
function autoReadHoleComplete() {
  if (!currentSpeechText || !ctx.settings.get("readAloud")) return;
  stopSpeaking();
  startSpeaking();
}

// Attach regardless of SpeechSynthesis support — recorded clips work even where
// the browser voice doesn't. toggleSpeaking() no-ops if neither is available.
speakFactButton.addEventListener("click", toggleSpeaking);

continentSelect.addEventListener("change", selectContinentFromControls);
levelSelect.addEventListener("change", selectLevelFromControls);
restartButton.addEventListener("click", () => game.events.emit("ui:restart"));
previousButton.addEventListener("click", () => game.events.emit("ui:level", Math.max(0, currentLevelIndex - 1)));
nextButton.addEventListener("click", () => {
  if (currentLevelIndex < maxUnlockedIndex) {
    game.events.emit("ui:level", currentLevelIndex + 1);
  }
});
achievementsButton.addEventListener("click", () => toggleAchievements());
achievementsCloseButton.addEventListener("click", () => toggleAchievements(false));
startButton.addEventListener("click", startGame);
placeImage.addEventListener("error", () => {
  if (placeImage.dataset.fallbackStage === "photo" && placeImage.dataset.illustrationSrc) {
    placeImage.dataset.fallbackStage = "illustration";
    placeImage.src = placeImage.dataset.illustrationSrc;
    return;
  }

  if (placeImage.dataset.fallbackStage === "illustration" && placeImage.dataset.landmarkSpriteSrc) {
    placeImage.dataset.fallbackStage = "landmark";
    placeImage.classList.add("is-landmark-fallback");
    placeImage.src = placeImage.dataset.landmarkSpriteSrc;
    return;
  }

  if (placeImage.dataset.fallbackStage === "world") {
    return;
  }

  placeImage.dataset.fallbackStage = "world";
  placeImage.src = FALLBACK_PLACE_IMAGE;
});
window.addEventListener("keydown", (event) => {
  if (!hasStarted && (event.key === "Enter" || event.key === " ")) {
    event.preventDefault();
    startGame();
    return;
  }

  if (event.key === "Escape" && !achievementsPanel.classList.contains("is-hidden")) {
    toggleAchievements(false);
  }
});
startButton.focus();
renderAchievements();

game.events.on("progress:unlocked", (nextMaxUnlockedIndex: number) => {
  maxUnlockedIndex = clampLevelIndex(nextMaxUnlockedIndex);
  refreshUnlockControls();
});

window.addEventListener("achievement-earned", (event) => {
  const achievement = (event as CustomEvent<Achievement>).detail;
  renderAchievements();
  showAchievementToast(achievement);
});

game.events.on("hud:update", (state: HudState) => {
  suppressSelectEvents = true;
  if (currentLevelIndex !== state.level.globalIndex) {
    stopSpeaking();
  }
  currentLevelIndex = state.level.globalIndex;
  currentSpeechText = `${state.level.landmark}. ${state.level.country}. ${state.level.facts.join(" ")}`;
  // Clip playback reads the facts only — the card already shows the landmark
  // and country in large type, and skipping them avoids a jarring robotic-TTS
  // header before the recorded sentences.
  currentSpeechParts = state.level.facts.slice();
  holeLabel.textContent = `${state.level.holeInContinent}`;
  parLabel.textContent = `${state.level.par}`;
  shotsLabel.textContent = `${state.strokes}`;
  countryLabel.textContent = state.level.country;
  continentChip.textContent = state.level.continentName;
  landmarkLabel.textContent = state.level.landmark;
  environmentLabel.textContent = state.level.environment;
  renderFactItems(state.level.facts);
  setPlaceImage(state.level);
  continentSelect.value = state.level.continent;
  levelSelect.value = `${state.level.holeInContinent}`;
  powerFill.style.width = `${Math.round(state.power * 100)}%`;
  refreshUnlockControls();
  suppressSelectEvents = false;

  if (state.message) {
    window.clearTimeout(messageTimer);
    messageTitle.textContent = state.message.title;
    messageBody.textContent = state.message.body;
    messageCard.classList.remove("is-hidden");
    messageTimer = window.setTimeout(() => {
      messageCard.classList.add("is-hidden");
    }, state.message.durationMs ?? 2600);

    if (state.message.autoRead) {
      autoReadHoleComplete();
    }
  }
});

// The scene can boot (and emit its first HUD state) before this module reaches
// the listener registrations above. Ask it to reload the current level so the
// fact card and controls reflect the real level either way.
game.events.emit("ui:level", 0);
