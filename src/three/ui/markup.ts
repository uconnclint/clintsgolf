/**
 * markup.ts — builds the HUD DOM and hands back typed references.
 *
 * The markup is created from script rather than written into `three.html` for
 * one reason: `three.html` is shared scaffolding and `src/main.ts` (the shipping
 * Phaser game) binds the *same element ids* in `index.html`. Keeping the whole
 * tree in one owned module means the remaster's HUD can be added, changed or
 * removed without ever touching a file another workstream is editing.
 *
 * Every id here is from CURRENT_GAME_CONTRACT.md §4.1 and matches the shipping
 * game exactly, so the two builds stay describable by one document — and so the
 * teacher guide, which names these features, keeps being true.
 *
 * ACCESSIBILITY — this ships to classrooms; none of the following is optional:
 *   - the fact card is an aria-live="polite" region, so a screen reader
 *     announces the new place when the hole changes,
 *   - the message card and the badge toast are role="status" live regions,
 *   - the achievements panel is a real role="dialog" aria-modal="true" with
 *     focus moved in on open and restored on close, and Escape to dismiss,
 *   - every icon-only button carries an aria-label, mute carries aria-pressed,
 *     the achievements button carries aria-expanded,
 *   - both selects are labelled,
 *   - the decorative scorecard grid is a single role="img" with a text label,
 *     so a screen reader hears one sentence instead of twenty stray numbers.
 */

export interface HudElements {
  root: HTMLDivElement;
  holeLabel: HTMLElement;
  parLabel: HTMLElement;
  shotsLabel: HTMLElement;
  scorecardTitle: HTMLElement;
  scorecardGrid: HTMLDivElement;
  scorecardCells: HTMLDivElement[];
  continentSelect: HTMLSelectElement;
  levelSelect: HTMLSelectElement;
  prevButton: HTMLButtonElement;
  restartButton: HTMLButtonElement;
  nextButton: HTMLButtonElement;
  muteButton: HTMLButtonElement;
  achievementsButton: HTMLButtonElement;
  achievementsCount: HTMLElement;
  placeImage: HTMLImageElement;
  continentChip: HTMLElement;
  landmarkLabel: HTMLElement;
  countryLabel: HTMLElement;
  environmentLabel: HTMLElement;
  speakButton: HTMLButtonElement;
  factList: HTMLUListElement;
  factText: HTMLLIElement;
  starRow: HTMLElement;
  bestLabel: HTMLElement;
  powerFill: HTMLElement;
  messageCard: HTMLDivElement;
  messageTitle: HTMLElement;
  messageBody: HTMLElement;
  toast: HTMLDivElement;
  toastIcon: HTMLElement;
  toastTitle: HTMLElement;
  toastText: HTMLElement;
  panel: HTMLElement;
  panelList: HTMLDivElement;
  panelClose: HTMLButtonElement;
}

/** Holes per continent. The corpus is 7 continents x 20 holes (levels.ts). */
export const HOLES_PER_CONTINENT = 20;

type Attrs = Record<string, string>;

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Attrs = {},
  children: (Node | string)[] = [],
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (key === "class") node.className = value;
    else node.setAttribute(key, value);
  }
  for (const child of children) node.append(child);
  return node;
}

export function buildHud(continents: { id: string; name: string }[]): HudElements {
  /* ------------------------------ score zone ----------------------------- */
  const holeLabel = el("strong", { id: "hole-label" }, ["1"]);
  const parLabel = el("strong", { id: "par-label" }, ["3"]);
  const shotsLabel = el("strong", { id: "shots-label" }, ["0"]);

  const scores = el("div", { class: "hud-scores" }, [
    el("div", { class: "score-tile" }, [el("span", {}, ["Hole"]), holeLabel]),
    el("div", { class: "par-tab" }, [el("span", {}, ["Par"]), parLabel]),
    el("div", { class: "score-tile score-tile--shots" }, [el("span", {}, ["Shots"]), shotsLabel]),
  ]);

  /* ------------------------------ scorecard ------------------------------ */
  // 20 cells, 10 columns x 2 rows: the reference's 9x2 scorecard grid, resized
  // to our continent length. Completed holes show their best score; the current
  // hole is highlighted; locked holes are dimmed.
  const scorecardCells: HTMLDivElement[] = [];
  const scorecardGrid = el("div", {
    class: "scorecard-grid",
    role: "img",
    "aria-label": "Scorecard",
  }) as HTMLDivElement;
  for (let i = 0; i < HOLES_PER_CONTINENT; i += 1) {
    const cell = el("div", { class: "scorecard-cell" }, [`${i + 1}`]) as HTMLDivElement;
    scorecardCells.push(cell);
    scorecardGrid.append(cell);
  }
  const scorecardTitle = el("span", { class: "scorecard-title" }, ["Africa"]);
  const scorecard = el("div", { class: "scorecard" }, [scorecardTitle, scorecardGrid]);

  /* -------------------------------- nav ---------------------------------- */
  const continentSelect = el("select", {
    id: "continent-select",
    "aria-label": "Choose continent",
  }) as HTMLSelectElement;
  for (const continent of continents) {
    continentSelect.append(el("option", { value: continent.id }, [continent.name]));
  }

  const levelSelect = el("select", { id: "level-select", "aria-label": "Choose level" }) as HTMLSelectElement;
  for (let hole = 1; hole <= HOLES_PER_CONTINENT; hole += 1) {
    levelSelect.append(el("option", { value: `${hole}` }, [`${hole}`]));
  }

  const prevButton = el("button", {
    id: "prev-button",
    type: "button",
    "aria-label": "Previous level",
  }, ["‹"]) as HTMLButtonElement;
  const restartButton = el("button", {
    id: "restart-button",
    type: "button",
    "aria-label": "Restart level",
  }, ["↻"]) as HTMLButtonElement;
  const nextButton = el("button", {
    id: "next-button",
    type: "button",
    "aria-label": "Next level",
  }, ["›"]) as HTMLButtonElement;
  const muteButton = el("button", {
    id: "mute-button",
    type: "button",
    "aria-label": "Mute or unmute sound",
    "aria-pressed": "false",
  }, ["\u{1f507}"]) as HTMLButtonElement;

  const achievementsCount = el("strong", { id: "achievements-count" }, ["0/22"]);
  const achievementsButton = el("button", {
    id: "achievements-button",
    class: "achievements-button",
    type: "button",
    "aria-label": "Open achievements",
    "aria-expanded": "false",
  }, [el("span", { "aria-hidden": "true" }, ["★"]), achievementsCount]) as HTMLButtonElement;

  const nav = el("div", { class: "hud-nav" }, [
    el("div", { class: "level-strip" }, [
      el("label", { for: "continent-select" }, ["Continent"]),
      continentSelect,
    ]),
    el("div", { class: "level-strip level-strip--compact" }, [
      el("label", { for: "level-select" }, ["Hole"]),
      levelSelect,
    ]),
    el("div", { class: "hud-actions" }, [prevButton, restartButton, nextButton, muteButton]),
    achievementsButton,
  ]);

  const strip = el("div", { class: "hud-strip" }, [scores, scorecard, nav]);

  /* ------------------------------ fact card ------------------------------ */
  const placeImage = el("img", {
    id: "place-image",
    class: "place-image",
    src: "./place-images/world-tour.png",
    alt: "Illustrated geography scene",
    decoding: "async",
  }) as HTMLImageElement;

  const continentChip = el("span", { id: "continent-chip", class: "continent-chip" }, ["Africa"]);
  const landmarkLabel = el("strong", { id: "landmark-label" }, ["Pyramids"]);
  const countryLabel = el("span", { id: "country-label" }, ["Egypt"]);
  const environmentLabel = el("small", { id: "environment-label" }, ["Nile desert"]);
  const speakButton = el("button", {
    id: "speak-fact-button",
    class: "speak-fact-button",
    type: "button",
    "aria-label": "Read facts aloud",
  }, ["\u{1f50a}"]) as HTMLButtonElement;

  const factText = el("li", { id: "fact-text" }, [
    "Drag away from the ball to aim, then let go.",
  ]) as HTMLLIElement;
  const factList = el("ul", { id: "fact-list", class: "fact-list" }, [factText]) as HTMLUListElement;

  const starRow = el("span", { class: "star-row", "aria-hidden": "true" }, ["☆☆☆"]);
  const bestLabel = el("span", { class: "best-label" }, ["Not finished yet"]);

  const factCard = el("aside", { class: "fact-card", "aria-live": "polite" }, [
    placeImage,
    el("div", { class: "fact-content" }, [
      el("div", { class: "fact-kicker" }, [
        continentChip,
        el("span", { class: "fact-score" }, [starRow, bestLabel]),
      ]),
      el("div", { class: "fact-heading" }, [
        el("div", { class: "fact-heading-text" }, [landmarkLabel, countryLabel, environmentLabel]),
        speakButton,
      ]),
      factList,
    ]),
  ]);

  /* ------------------------------ power bar ------------------------------ */
  const powerFill = el("i", { id: "power-fill" });
  const powerCard = el("div", { class: "power-card", "aria-hidden": "true" }, [
    el("span", {}, ["Power"]),
    el("div", { class: "power-bar" }, [powerFill]),
  ]);

  /* ----------------------------- message card ---------------------------- */
  const messageTitle = el("strong", { id: "message-title" }, ["Nice shot"]);
  const messageBody = el("span", { id: "message-body" }, ["Keep going."]);
  const messageCard = el("div", {
    id: "message-card",
    class: "message-card is-hidden",
    role: "status",
    "aria-live": "polite",
  }, [messageTitle, messageBody]) as HTMLDivElement;

  /* -------------------------------- toast -------------------------------- */
  const toastIcon = el("span", { id: "achievement-toast-icon", class: "badge-icon", "aria-hidden": "true" });
  const toastTitle = el("strong", { id: "achievement-toast-title" }, ["Award unlocked"]);
  const toastText = el("p", { id: "achievement-toast-text" }, ["New badge collected."]);
  const toast = el("div", {
    id: "achievement-toast",
    class: "achievement-toast is-hidden",
    role: "status",
    "aria-live": "polite",
  }, [toastIcon, el("div", {}, [toastTitle, toastText])]) as HTMLDivElement;

  /* ---------------------------- badge panel ------------------------------ */
  const panelClose = el("button", {
    id: "achievements-close-button",
    type: "button",
    "aria-label": "Close achievements",
  }, ["×"]) as HTMLButtonElement;
  const panelList = el("div", { id: "achievements-list", class: "achievements-list" }) as HTMLDivElement;
  const panel = el("section", {
    id: "achievements-panel",
    class: "achievements-panel is-hidden",
    "aria-labelledby": "achievements-title",
    "aria-modal": "true",
    role: "dialog",
  }, [
    el("header", {}, [
      el("div", {}, [el("span", {}, ["Awards"]), el("strong", { id: "achievements-title" }, ["Badge Collection"])]),
      panelClose,
    ]),
    panelList,
    el("footer", {}, [
      el("a", {
        class: "teacher-guide-link",
        href: "./teacher-guide.html",
        target: "_blank",
        rel: "noopener",
      }, ["\u{1f34e} Grown-Ups' Corner (Teacher Guide & Standards)"]),
    ]),
  ]);

  /* -------------------------------- root --------------------------------- */
  const root = el("div", { id: "golf-ui", class: "hud-layer" }, [
    strip,
    factCard,
    powerCard,
    messageCard,
    toast,
    panel,
  ]) as HTMLDivElement;

  return {
    root,
    holeLabel,
    parLabel,
    shotsLabel,
    scorecardTitle,
    scorecardGrid,
    scorecardCells,
    continentSelect,
    levelSelect,
    prevButton,
    restartButton,
    nextButton,
    muteButton,
    achievementsButton,
    achievementsCount,
    placeImage,
    continentChip,
    landmarkLabel,
    countryLabel,
    environmentLabel,
    speakButton,
    factList,
    factText,
    starRow,
    bestLabel,
    powerFill,
    messageCard,
    messageTitle,
    messageBody,
    toast,
    toastIcon,
    toastTitle,
    toastText,
    panel,
    panelList,
    panelClose,
  };
}
