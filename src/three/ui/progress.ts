/**
 * progress.ts — persistence for the Three.js HUD.
 *
 * Deliberately reads and writes the SAME four legacy localStorage keys and the
 * SAME engine settings blob as the shipping Phaser game
 * (CURRENT_GAME_CONTRACT.md §5), so a child who has been playing the 2D build
 * keeps every unlock, badge and best score when they open the remaster — and
 * vice versa. Changing a key name here silently resets a classroom.
 *
 * Why this file does not import `engine/core/settings.js`:
 * `src/engine.d.ts` types engine imports through a single wildcard
 * `declare module "../engine/*"`, which only matches specifiers written
 * exactly that way (see the long comment in that file — the exact-path form is
 * documented as NOT working). From `src/three/ui/` the specifier would be
 * `../../../engine/core/settings.js`, which the wildcard does not cover, and
 * `allowJs` is off. Rather than add a second ambient wildcard for a 30-line
 * helper, this mirrors the engine's storage contract exactly: same blob key,
 * same built-in defaults, same "never throw" behaviour. The engine remains the
 * source of truth for the shape; this is a reader/writer for it.
 *
 * Every read and write is wrapped, because managed school Chromebooks can block
 * storage entirely — and on those devices even *reading* window.localStorage
 * throws. Progress simply does not persist there; nothing else changes.
 */

const UNLOCK_KEY = "clints-geography-golf:max-unlocked";
const COMPLETED_KEY = "clints-geography-golf:completed-levels";
const ACHIEVEMENT_KEY = "clints-geography-golf:achievements";
const BEST_SCORE_KEY = "clints-geography-golf:best-scores";
/** engine/core/settings.js: `${gameId}.settings.v${SETTINGS_VERSION}` with gameId "clintsgolf". */
const SETTINGS_KEY = "clintsgolf.settings.v1";

/** engine/core/settings.js BUILTIN_DEFAULTS — a game may add keys, never override these. */
const SETTINGS_DEFAULTS: Record<string, unknown> = {
  muted: true,
  quietCelebrations: false,
  reducedMotion: null,
  readAloud: true,
};

function storageGet(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function storageSet(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Storage unavailable — this session simply does not persist.
  }
}

export interface ProgressStore {
  readonly totalLevels: number;
  maxUnlockedIndex: number;
  completed: Set<number>;
  earnedBadges: Set<string>;
  bestScores: Map<number, number>;
  clampIndex: (index: number) => number;
  isUnlocked: (index: number) => boolean;
  completedCount: () => number;
  /** Marks a hole finished and persists. Returns true if it was the first time. */
  markCompleted: (index: number) => boolean;
  /** Raises the unlock ceiling. Returns true if it actually moved. */
  unlockThrough: (index: number) => boolean;
  /** Records a better score. Returns the previous best (undefined if none). */
  recordScore: (index: number, strokes: number) => { previous?: number; isNewBest: boolean };
  earnBadge: (id: string) => boolean;
}

export function createProgress(totalLevels: number): ProgressStore {
  const clampIndex = (index: number) =>
    Math.max(0, Math.min(totalLevels - 1, Math.floor(Number.isFinite(index) ? index : 0)));

  const rawUnlock = storageGet(UNLOCK_KEY);
  const parsedUnlock = rawUnlock ? Number(rawUnlock) : 0;
  let maxUnlockedIndex = Number.isFinite(parsedUnlock) ? clampIndex(parsedUnlock) : 0;

  // Hardening lifted verbatim in behaviour from main.ts:297-311: if the newer
  // completed-levels key is missing or corrupt, derive it from the older
  // unlock-only key so a long-time player does not lose their badge history.
  const completed = (() => {
    const raw = storageGet(COMPLETED_KEY);
    if (raw) {
      try {
        const parsed: unknown = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          return new Set(parsed.filter((v): v is number => Number.isInteger(v)).map(clampIndex));
        }
      } catch {
        // fall through
      }
    }
    return new Set(Array.from({ length: maxUnlockedIndex }, (_, i) => i));
  })();

  const earnedBadges = (() => {
    const raw = storageGet(ACHIEVEMENT_KEY);
    if (!raw) return new Set<string>();
    try {
      const parsed: unknown = JSON.parse(raw);
      return new Set(Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === "string") : []);
    } catch {
      return new Set<string>();
    }
  })();

  const bestScores = (() => {
    const raw = storageGet(BEST_SCORE_KEY);
    if (raw) {
      try {
        const parsed: unknown = JSON.parse(raw);
        if (parsed && typeof parsed === "object") {
          const entries = Object.entries(parsed as Record<string, unknown>)
            .map(([k, v]) => [Number(k), Number(v)] as const)
            .filter(([k, v]) => Number.isInteger(k) && Number.isFinite(v) && v > 0);
          return new Map<number, number>(entries);
        }
      } catch {
        // Corrupt data — start fresh rather than crash the HUD.
      }
    }
    return new Map<number, number>();
  })();

  const store: ProgressStore = {
    totalLevels,
    get maxUnlockedIndex() {
      return maxUnlockedIndex;
    },
    set maxUnlockedIndex(value: number) {
      maxUnlockedIndex = clampIndex(value);
    },
    completed,
    earnedBadges,
    bestScores,
    clampIndex,
    isUnlocked: (index) => clampIndex(index) <= maxUnlockedIndex,
    completedCount: () => completed.size,

    markCompleted(index) {
      const clamped = clampIndex(index);
      if (completed.has(clamped)) return false;
      completed.add(clamped);
      storageSet(COMPLETED_KEY, JSON.stringify(Array.from(completed)));
      return true;
    },

    unlockThrough(index) {
      const next = clampIndex(index);
      if (next <= maxUnlockedIndex) return false;
      maxUnlockedIndex = next;
      storageSet(UNLOCK_KEY, `${maxUnlockedIndex}`);
      return true;
    },

    recordScore(index, strokes) {
      const clamped = clampIndex(index);
      const previous = bestScores.get(clamped);
      const isNewBest = previous === undefined || strokes < previous;
      if (isNewBest) {
        bestScores.set(clamped, strokes);
        storageSet(BEST_SCORE_KEY, JSON.stringify(Object.fromEntries(bestScores)));
      }
      return { previous, isNewBest };
    },

    earnBadge(id) {
      if (earnedBadges.has(id)) return false;
      earnedBadges.add(id);
      storageSet(ACHIEVEMENT_KEY, JSON.stringify(Array.from(earnedBadges)));
      return true;
    },
  };

  return store;
}

/** Stars are 3 / 2 / 1 and NEVER 0 — you cannot fail a hole (main.ts:365-373). */
export function starsForScore(strokes: number, par: number): number {
  if (strokes <= par) return 3;
  if (strokes <= par + 2) return 2;
  return 1;
}

/* -------------------------------------------------------------------------- */
/* Settings — the same blob engine/core/settings.js owns.                      */
/* -------------------------------------------------------------------------- */

export interface SettingsStore {
  get: (key: string) => unknown;
  set: (key: string, value: unknown) => void;
  onChange: (fn: (key: string, value: unknown) => void) => () => void;
  /** Explicit preference if set, else the live prefers-reduced-motion query. */
  reducedMotion: () => boolean;
}

export function createSettings(): SettingsStore {
  let state: Record<string, unknown> = { ...SETTINGS_DEFAULTS };
  const raw = storageGet(SETTINGS_KEY);
  if (raw) {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        // Anything the player already chose wins; defaults only fill gaps.
        state = { ...SETTINGS_DEFAULTS, ...(parsed as Record<string, unknown>) };
      }
    } catch {
      // Corrupt blob — fall back to defaults rather than crash.
    }
  } else {
    storageSet(SETTINGS_KEY, JSON.stringify(state));
  }

  const listeners = new Set<(key: string, value: unknown) => void>();

  return {
    get: (key) => state[key],
    set(key, value) {
      if (state[key] === value) return;
      state[key] = value;
      storageSet(SETTINGS_KEY, JSON.stringify(state));
      for (const fn of [...listeners]) {
        try {
          fn(key, value);
        } catch {
          // One bad listener must not break the others.
        }
      }
    },
    onChange(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    reducedMotion() {
      const explicit = state.reducedMotion;
      if (explicit !== null && explicit !== undefined) return Boolean(explicit);
      try {
        return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      } catch {
        return false;
      }
    },
  };
}
