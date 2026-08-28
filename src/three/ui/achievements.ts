/**
 * achievements.ts — the 22 badges, ported one-for-one from the shipping game.
 *
 * CURRENT_GAME_CONTRACT.md §4.2 is the spec. Titles, descriptions, unlock
 * conditions and — critically — `badgeIndex` are all reproduced exactly,
 * because `badgeIndex` is a cell in `public/achievement-badges.png` (a 6x4
 * sheet). Renumbering them would hand children the wrong picture for a badge
 * they have already earned. Indices 14 and 15 are unused in the sheet; that is
 * existing, deliberate behaviour, not a bug to tidy up.
 *
 * `twenty-holes` is described as "Complete all Africa holes" but only checks
 * index 19 (Africa hole 20). Kept as-is: the contract flags it as existing
 * behaviour to preserve or change deliberately, and silently tightening it
 * would revoke a badge some children already hold.
 */
import type { CourseLevel } from "../../levels";
import type { ProgressStore } from "./progress";

export interface BadgeContext {
  level?: CourseLevel;
  strokes?: number;
}

export interface Badge {
  id: string;
  title: string;
  description: string;
  /** Cell index into the 6x4 achievement-badges.png sheet. */
  badgeIndex: number;
  isUnlocked: (progress: ProgressStore, context?: BadgeContext) => boolean;
}

export const BADGES: Badge[] = [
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
    isUnlocked: (p) => p.completedCount() >= 1,
  },
  {
    id: "par-pal",
    title: "Par Pal",
    description: "Finish a hole at par or better.",
    badgeIndex: 2,
    isUnlocked: (_p, c) => Boolean(c?.level && c.strokes !== undefined && c.strokes <= c.level.par),
  },
  {
    id: "hole-in-one",
    title: "Ace Explorer",
    description: "Sink a hole in one shot.",
    badgeIndex: 3,
    isUnlocked: (_p, c) => c?.strokes === 1,
  },
  {
    id: "three-holes",
    title: "Map Rookie",
    description: "Complete 3 holes.",
    badgeIndex: 4,
    isUnlocked: (p) => p.completedCount() >= 3,
  },
  {
    id: "five-holes",
    title: "Fairway Finder",
    description: "Complete 5 holes.",
    badgeIndex: 5,
    isUnlocked: (p) => p.completedCount() >= 5,
  },
  {
    id: "ten-holes",
    title: "Globe Trekker",
    description: "Complete 10 holes.",
    badgeIndex: 6,
    isUnlocked: (p) => p.completedCount() >= 10,
  },
  {
    id: "twenty-holes",
    title: "Africa Adventurer",
    description: "Complete all Africa holes.",
    badgeIndex: 7,
    isUnlocked: (p) => p.completed.has(19),
  },
  {
    id: "asia-starter",
    title: "Asia Starter",
    description: "Complete an Asia hole.",
    badgeIndex: 8,
    isUnlocked: (p) => p.completed.has(20),
  },
  {
    id: "europe-starter",
    title: "Europe Starter",
    description: "Complete a Europe hole.",
    badgeIndex: 9,
    isUnlocked: (p) => p.completed.has(40),
  },
  {
    id: "north-america-starter",
    title: "North America Starter",
    description: "Complete a North America hole.",
    badgeIndex: 10,
    isUnlocked: (p) => p.completed.has(60),
  },
  {
    id: "south-america-starter",
    title: "South America Starter",
    description: "Complete a South America hole.",
    badgeIndex: 11,
    isUnlocked: (p) => p.completed.has(80),
  },
  {
    id: "oceania-starter",
    title: "Oceania Starter",
    description: "Complete an Oceania hole.",
    badgeIndex: 12,
    isUnlocked: (p) => p.completed.has(100),
  },
  {
    id: "antarctica-starter",
    title: "Antarctica Starter",
    description: "Complete an Antarctica hole.",
    badgeIndex: 13,
    isUnlocked: (p) => p.completed.has(120),
  },
  {
    id: "sand-saver",
    title: "Sand Saver",
    description: "Complete a desert or sand hole.",
    badgeIndex: 16,
    isUnlocked: (_p, c) =>
      Boolean(c?.level?.environment.includes("desert") || c?.level?.hazards.some((h) => h.kind === "sand")),
  },
  {
    id: "water-watcher",
    title: "Water Watcher",
    description: "Complete a hole with water nearby.",
    badgeIndex: 17,
    isUnlocked: (_p, c) => Boolean(c?.level?.hazards.some((h) => h.kind === "water")),
  },
  {
    id: "mountain-climber",
    title: "Mountain Climber",
    description: "Complete a mountain or highland hole.",
    badgeIndex: 18,
    isUnlocked: (_p, c) => Boolean(c?.level && /mountain|highland|alpine|andes|rocky/i.test(c.level.environment)),
  },
  {
    id: "landmark-looker",
    title: "Landmark Looker",
    description: "Complete a hole with a landmark.",
    badgeIndex: 19,
    isUnlocked: (_p, c) => Boolean(c?.level?.landmark),
  },
  {
    id: "under-par",
    title: "Under Par Star",
    description: "Finish a hole under par.",
    badgeIndex: 20,
    isUnlocked: (_p, c) => Boolean(c?.level && c.strokes !== undefined && c.strokes < c.level.par),
  },
  {
    id: "fifty-holes",
    title: "World Walker",
    description: "Complete 50 holes.",
    badgeIndex: 21,
    isUnlocked: (p) => p.completedCount() >= 50,
  },
  {
    id: "hundred-holes",
    title: "Atlas Master",
    description: "Complete 100 holes.",
    badgeIndex: 22,
    isUnlocked: (p) => p.completedCount() >= 100,
  },
  {
    id: "world-champion",
    title: "World Champion",
    description: "Complete the world tour.",
    badgeIndex: 23,
    isUnlocked: (p) => p.completed.size >= p.totalLevels,
  },
];

/**
 * Grant every badge whose condition now holds. Newly earned badges are returned
 * AND broadcast as the same `achievement-earned` window CustomEvent the 2D game
 * fires (main.ts:539), so anything else listening keeps working unchanged.
 */
export function evaluateBadges(progress: ProgressStore, context?: BadgeContext): Badge[] {
  const earned: Badge[] = [];
  for (const badge of BADGES) {
    if (progress.earnedBadges.has(badge.id)) continue;
    if (!badge.isUnlocked(progress, context)) continue;
    if (progress.earnBadge(badge.id)) {
      earned.push(badge);
      window.dispatchEvent(new CustomEvent("achievement-earned", { detail: badge }));
    }
  }
  return earned;
}
