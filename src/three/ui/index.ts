/**
 * index.ts — the HUD controller for the Three.js remaster.
 *
 * HOW THIS TALKS TO THE GAME, AND WHY IT NEVER TOUCHES main.ts
 * -----------------------------------------------------------
 * `src/three/main.ts` and the play/world/fx layers are owned by other
 * workstreams, so this module attaches from the outside using only surfaces
 * they already publish:
 *
 *   - `window` CustomEvents broadcast by `play/aim.ts`:
 *       golf:shot · golf:land · golf:bonk · golf:rough · golf:penalty ·
 *       golf:hole-complete
 *     These fire from inside the fixed-rate update, so they are correct under
 *     `__golf.step()` as well as under real time — which matters, because the
 *     review harness drives frames by hand.
 *   - `getPlay()` from `play/aim.ts` for live physics state and the CourseLevel.
 *   - `window.__golf.gotoHole()` for navigation.
 *
 * HOLE CHANGES: `main.ts` does not emit an event when the level changes, so
 * this WRAPS `window.__golf.gotoHole` rather than asking for a new hook. The
 * wrapper calls through first and then refreshes — it never blocks or rewrites
 * the request, because the capture harness jumps straight to hole 125 to shoot
 * Antarctica and a HUD that vetoed that would break automated review. Unlock
 * gating therefore lives on this module's OWN controls (see `requestLevel`),
 * exactly where the 2D game put it. The wrapper re-installs itself if Vite's
 * hot reload replaces the harness underneath it.
 *
 * DESIGN: see hud.css. The short version is that every panel is opaque, because
 * this is read on a school Chromebook in a bright room.
 */
import "./hud.css";
import { CONTINENTS, levelIndexFor, type ContinentId, type CourseLevel } from "../../levels";
import { getPlay } from "../play/aim";
import { buildHud, HOLES_PER_CONTINENT, type HudElements } from "./markup";
import { createProgress, createSettings, starsForScore } from "./progress";
import { BADGES, evaluateBadges, type Badge } from "./achievements";
import { createReadAloud } from "./voice";

const TOTAL_LEVELS = CONTINENTS.length * HOLES_PER_CONTINENT;
const FALLBACK_PLACE_IMAGE = "./place-images/world-tour.png";

function boot() {
  const ui: HudElements = buildHud(CONTINENTS);
  document.body.append(ui.root);
  // Resolved here rather than in CSS so no bundler has to resolve a path into
  // public/ — the sheet is served from the site root in dev and in the build.
  ui.root.style.setProperty("--badge-sheet", 'url("./achievement-badges.png")');

  const progress = createProgress(TOTAL_LEVELS);
  const settings = createSettings();
  const voice = createReadAloud(settings);

  /* ---------------------------------------------------------------------- */
  /* State                                                                   */
  /* ---------------------------------------------------------------------- */

  let level: CourseLevel | null = getPlay()?.level ?? null;
  let levelIndex = level?.globalIndex ?? 0;
  let shownStrokes = -1;
  let factsKey = "";
  let messageTimer = 0;
  let toastTimer = 0;
  let suppressSelectEvents = false;
  /** Guards against re-running hole-complete bookkeeping on repeated events. */
  let scoredHole = -1;

  /**
   * Every window-level listener this module installs, so hot reload can drop
   * them all at once. Without it each Vite reload leaves another generation of
   * handlers bound to a detached HUD, all still reacting to `golf:shot`.
   */
  const listeners = new AbortController();
  const onWindow = (type: string, handler: (event: Event) => void, capture = false) =>
    window.addEventListener(type, handler, { signal: listeners.signal, capture });

  const currentLevel = () => getPlay()?.level ?? level;
  const strokes = () => getPlay()?.physics.strokes ?? 0;

  /* ---------------------------------------------------------------------- */
  /* Messages                                                                */
  /* ---------------------------------------------------------------------- */

  function showMessage(title: string, body: string, durationMs = 2600) {
    window.clearTimeout(messageTimer);
    ui.messageTitle.textContent = title;
    ui.messageBody.textContent = body;
    ui.messageCard.classList.remove("is-hidden");
    messageTimer = window.setTimeout(() => ui.messageCard.classList.add("is-hidden"), durationMs);
  }

  /* ---------------------------------------------------------------------- */
  /* Fact card                                                               */
  /* ---------------------------------------------------------------------- */

  function setPlaceImage(next: CourseLevel) {
    const src = `./place-photos/${next.imageKey}.jpg`;
    ui.placeImage.alt = `${next.country} ${next.landmark} illustration`;
    if (ui.placeImage.dataset.currentSrc === src) return;
    ui.placeImage.dataset.currentSrc = src;
    ui.placeImage.dataset.fallbackStage = "photo";
    ui.placeImage.dataset.illustrationSrc = `./place-images/${next.imageKey}.svg`;
    ui.placeImage.dataset.landmarkSpriteSrc = `./landmark-sprites/${next.imageKey}.png`;
    ui.placeImage.classList.remove("is-landmark-fallback");
    ui.placeImage.src = src;
  }

  // photo -> illustration -> landmark sprite -> world tour. 37 places have no
  // photo and 27 have no sprite, so this chain fires constantly; without it the
  // card would show a broken image on a third of the course.
  ui.placeImage.addEventListener("error", () => {
    const stage = ui.placeImage.dataset.fallbackStage;
    if (stage === "photo" && ui.placeImage.dataset.illustrationSrc) {
      ui.placeImage.dataset.fallbackStage = "illustration";
      ui.placeImage.src = ui.placeImage.dataset.illustrationSrc;
      return;
    }
    if (stage === "illustration" && ui.placeImage.dataset.landmarkSpriteSrc) {
      ui.placeImage.dataset.fallbackStage = "landmark";
      ui.placeImage.classList.add("is-landmark-fallback");
      ui.placeImage.src = ui.placeImage.dataset.landmarkSpriteSrc;
      return;
    }
    if (stage === "world") return;
    ui.placeImage.dataset.fallbackStage = "world";
    ui.placeImage.src = FALLBACK_PLACE_IMAGE;
  });

  function renderFacts(facts: string[]) {
    const key = facts.join("");
    if (key === factsKey) return;
    factsKey = key;
    ui.factList.replaceChildren(
      ...facts.map((fact, index) => {
        const item = index === 0 ? ui.factText : document.createElement("li");
        item.textContent = fact;
        return item;
      }),
    );
  }

  /* ---------------------------------------------------------------------- */
  /* Scorecard + unlock state                                                */
  /* ---------------------------------------------------------------------- */

  function refreshScorecard(next: CourseLevel) {
    const base = next.globalIndex - (next.holeInContinent - 1);
    let done = 0;
    for (let i = 0; i < HOLES_PER_CONTINENT; i += 1) {
      const cell = ui.scorecardCells[i];
      const index = base + i;
      const best = progress.bestScores.get(index);
      const isDone = progress.completed.has(index);
      const isCurrent = index === next.globalIndex;
      if (isDone) done += 1;
      cell.textContent = isDone && best !== undefined ? `${best}` : `${i + 1}`;
      cell.classList.toggle("is-done", isDone && !isCurrent);
      cell.classList.toggle("is-current", isCurrent);
      cell.classList.toggle("is-locked", !progress.isUnlocked(index));
    }
    ui.scorecardTitle.textContent = next.continentName;
    ui.scorecardGrid.setAttribute(
      "aria-label",
      `${next.continentName} scorecard: hole ${next.holeInContinent} of ${HOLES_PER_CONTINENT}, ${done} finished`,
    );
  }

  function refreshUnlockControls(next: CourseLevel) {
    Array.from(ui.continentSelect.options).forEach((option, index) => {
      const unlocked = index * HOLES_PER_CONTINENT <= progress.maxUnlockedIndex;
      option.disabled = !unlocked;
      option.textContent = `${CONTINENTS[index].name}${unlocked ? "" : " \u{1f512}"}`;
    });

    const continent = ui.continentSelect.value as ContinentId;
    Array.from(ui.levelSelect.options).forEach((option) => {
      const hole = Number(option.value);
      const unlocked = progress.isUnlocked(levelIndexFor(continent, hole));
      option.disabled = !unlocked;
      option.textContent = `${hole}${unlocked ? "" : " \u{1f512}"}`;
    });

    ui.prevButton.disabled = next.globalIndex <= 0;
    ui.nextButton.disabled = next.globalIndex >= progress.maxUnlockedIndex;
  }

  /* ---------------------------------------------------------------------- */
  /* The main refresh                                                        */
  /* ---------------------------------------------------------------------- */

  function refreshScore(next: CourseLevel) {
    const best = progress.bestScores.get(next.globalIndex);
    if (best === undefined) {
      ui.starRow.textContent = "☆☆☆";
      ui.bestLabel.textContent = "Not finished yet";
    } else {
      const stars = starsForScore(best, next.par);
      ui.starRow.textContent = "★".repeat(stars) + "☆".repeat(3 - stars);
      ui.bestLabel.textContent = `Best: ${best}`;
    }
  }

  /** Full HUD sync. Cheap enough to call on every hole change. */
  function refresh(next: CourseLevel) {
    const changed = next.globalIndex !== levelIndex || next !== level;
    level = next;
    levelIndex = next.globalIndex;

    ui.holeLabel.textContent = `${next.holeInContinent}`;
    ui.parLabel.textContent = `${next.par}`;
    ui.countryLabel.textContent = next.country;
    ui.continentChip.textContent = next.continentName;
    ui.landmarkLabel.textContent = next.landmark;
    ui.environmentLabel.textContent = next.environment;
    renderFacts(next.facts);
    setPlaceImage(next);
    refreshScore(next);

    suppressSelectEvents = true;
    ui.continentSelect.value = next.continent;
    ui.levelSelect.value = `${next.holeInContinent}`;
    refreshUnlockControls(next);
    suppressSelectEvents = false;

    refreshScorecard(next);
    syncStrokes(true);

    if (changed) {
      // Clip playback reads the FACTS only. A robotic TTS "landmark. country."
      // header in front of recorded sentences was jarring in playtests.
      voice.setParts(next.facts);
      // A level change stops speech but deliberately does NOT change the
      // read-aloud preference: it is bookkeeping, not the child's choice.
      voice.stop();
      scoredHole = -1;
      // Announced here rather than at the button, so a jump made by the capture
      // harness, by the N/P keys in play/input.ts, or by a select all produce
      // the same "where am I now" card the 2D game showed on every level load.
      showMessage(`${next.continentName}: Hole ${next.holeInContinent}`, `${next.country} - ${next.environment}`);
    }
  }

  function syncStrokes(force = false) {
    const value = strokes();
    // Strokes only ever fall when the hole was restarted — by this module's own
    // button, or by the R key, which play/input.ts handles without emitting
    // anything. Re-arm the hole-out bookkeeping so a replayed hole can still
    // set a new best score.
    if (value < shownStrokes) scoredHole = -1;
    if (!force && value === shownStrokes) return;
    shownStrokes = value;
    ui.shotsLabel.textContent = `${value}`;
  }

  /* ---------------------------------------------------------------------- */
  /* Navigation                                                              */
  /* ---------------------------------------------------------------------- */

  function gotoHole(index: number) {
    window.__golf?.gotoHole(index);
    const next = getPlay()?.level;
    if (next) refresh(next);
  }

  /** Player-initiated level change: gated on unlocks, exactly like the 2D game. */
  function requestLevel(index: number) {
    const clamped = progress.clampIndex(index);
    if (!progress.isUnlocked(clamped)) {
      const continentIndex = Math.floor(clamped / HOLES_PER_CONTINENT);
      const hole = (clamped % HOLES_PER_CONTINENT) + 1;
      showMessage(
        "Locked hole",
        `Finish the earlier holes to unlock ${CONTINENTS[continentIndex].name} Hole ${hole}.`,
      );
      const current = currentLevel();
      if (current) {
        suppressSelectEvents = true;
        ui.continentSelect.value = current.continent;
        ui.levelSelect.value = `${current.holeInContinent}`;
        suppressSelectEvents = false;
      }
      return;
    }
    gotoHole(clamped);
  }

  ui.prevButton.addEventListener("click", () => requestLevel(levelIndex - 1));
  ui.nextButton.addEventListener("click", () => requestLevel(levelIndex + 1));
  ui.restartButton.addEventListener("click", () => {
    window.__golfPlay?.restart();
    scoredHole = -1;
    syncStrokes(true);
    showMessage("Restarted", "Back to the tee.");
  });

  ui.continentSelect.addEventListener("change", () => {
    if (suppressSelectEvents) return;
    const continent = ui.continentSelect.value as ContinentId;
    const first = levelIndexFor(continent, 1);
    if (!progress.isUnlocked(first)) {
      requestLevel(first);
      return;
    }
    // Keep the hole number if that hole is unlocked in the new continent,
    // otherwise land on the furthest one that is.
    const maxHole = Math.min(HOLES_PER_CONTINENT, progress.maxUnlockedIndex - first + 1);
    const hole = Math.max(1, Math.min(Number(ui.levelSelect.value) || 1, maxHole));
    requestLevel(levelIndexFor(continent, hole));
  });

  ui.levelSelect.addEventListener("change", () => {
    if (suppressSelectEvents) return;
    requestLevel(levelIndexFor(ui.continentSelect.value as ContinentId, Number(ui.levelSelect.value)));
  });

  /* ---------------------------------------------------------------------- */
  /* Mute                                                                    */
  /* ---------------------------------------------------------------------- */

  function syncMuteButton() {
    const muted = Boolean(settings.get("muted"));
    ui.muteButton.textContent = muted ? "\u{1f507}" : "\u{1f50a}";
    // aria-pressed describes "sound on", which is what the child is toggling.
    ui.muteButton.setAttribute("aria-pressed", String(!muted));
    ui.muteButton.setAttribute("aria-label", muted ? "Turn sound on" : "Turn sound off");
  }

  ui.muteButton.addEventListener("click", () => {
    const muted = !settings.get("muted");
    settings.set("muted", muted);
    // Published so a future audio layer can react without importing this module.
    window.dispatchEvent(new CustomEvent("golf:mute", { detail: { muted } }));
  });
  settings.onChange((key) => {
    if (key === "muted") syncMuteButton();
  });
  syncMuteButton();

  /* ---------------------------------------------------------------------- */
  /* Read aloud                                                              */
  /* ---------------------------------------------------------------------- */

  ui.speakButton.addEventListener("click", () => voice.toggle());
  voice.onStateChange((speaking) => {
    ui.speakButton.classList.toggle("is-speaking", speaking);
    ui.speakButton.setAttribute("aria-label", speaking ? "Stop reading facts" : "Read facts aloud");
  });

  /* ---------------------------------------------------------------------- */
  /* Badges                                                                  */
  /* ---------------------------------------------------------------------- */

  function badgeStyle(index: number) {
    return `--badge-col: ${index % 6}; --badge-row: ${Math.floor(index / 6)};`;
  }

  function renderBadges() {
    ui.achievementsCount.textContent = `${progress.earnedBadges.size}/${BADGES.length}`;
    ui.panelList.replaceChildren(
      ...BADGES.map((badge) => {
        const earned = progress.earnedBadges.has(badge.id);
        const item = document.createElement("article");
        item.className = `achievement-item${earned ? "" : " is-locked"}`;
        item.setAttribute("aria-label", `${badge.title}: ${earned ? badge.description : "Locked"}`);
        const icon = document.createElement("span");
        icon.className = "badge-icon";
        icon.setAttribute("aria-hidden", "true");
        icon.setAttribute("style", badgeStyle(badge.badgeIndex));
        const text = document.createElement("div");
        const title = document.createElement("strong");
        title.textContent = badge.title;
        const description = document.createElement("p");
        description.textContent = earned ? badge.description : "Locked";
        text.append(title, description);
        item.append(icon, text);
        return item;
      }),
    );
  }

  function showToast(badge: Badge) {
    ui.toastIcon.setAttribute("style", badgeStyle(badge.badgeIndex));
    ui.toastTitle.textContent = badge.title;
    ui.toastText.textContent = badge.description;
    ui.toast.classList.remove("is-hidden");
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => ui.toast.classList.add("is-hidden"), 3600);
  }

  function togglePanel(forceOpen?: boolean) {
    const open = forceOpen ?? ui.panel.classList.contains("is-hidden");
    ui.panel.classList.toggle("is-hidden", !open);
    ui.achievementsButton.setAttribute("aria-expanded", `${open}`);
    if (open) {
      renderBadges();
      ui.panelClose.focus();
    } else {
      ui.achievementsButton.focus();
    }
  }

  ui.achievementsButton.addEventListener("click", () => togglePanel());
  ui.panelClose.addEventListener("click", () => togglePanel(false));
  onWindow("achievement-earned", (event) => {
    const badge = (event as CustomEvent<Badge>).detail;
    renderBadges();
    if (badge) showToast(badge);
  });

  /* ---------------------------------------------------------------------- */
  /* Keyboard                                                                */
  /* ---------------------------------------------------------------------- */

  // CAPTURE phase, deliberately.
  //
  // `play/input.ts` owns a window-level keydown listener for the documented
  // game keys (arrows pan/aim, Space/Enter shoot, R restart, N/P holes) and
  // calls preventDefault() on every one it handles. It already skips INPUT /
  // SELECT / TEXTAREA, but NOT buttons — so with a HUD button focused, Enter or
  // Space would arm a shot and the preventDefault() would stop the button from
  // ever activating. A keyboard-only child could see the mute button but never
  // press it.
  //
  // Registering here in the capture phase runs before that bubble-phase
  // listener, so stopping propagation for events aimed at our own controls
  // hands the keys back to them. Propagation stopping does NOT suppress a
  // browser default action, so Enter/Space still activate the button and the
  // selects keep their native arrow-key behaviour.
  onWindow(
    "keydown",
    (raw) => {
      const event = raw as KeyboardEvent;
      if (event.key === "Escape" && !ui.panel.classList.contains("is-hidden")) {
        togglePanel(false);
        event.stopPropagation();
        event.preventDefault();
        return;
      }
      const target = event.target as Node | null;
      // Escape with the panel closed belongs to the game (it cancels an aim),
      // so only keys aimed at a HUD control are intercepted.
      if (target && ui.root.contains(target)) event.stopPropagation();
    },
    true,
  );

  /* ---------------------------------------------------------------------- */
  /* Gameplay events                                                         */
  /* ---------------------------------------------------------------------- */

  // strokes is incremented BEFORE onShot fires (physics.ts:757), so the count
  // read here is already the post-shot value.
  onWindow("golf:shot", () => syncStrokes());

  onWindow("golf:penalty", () => {
    syncStrokes();
    showMessage("Penalty drop", "Water or out-of-bounds adds one shot.");
  });

  // Repeated bonks on the SAME obstacle get a named, specific tip rather than
  // silence, so struggle never reads as a dead end. Text matches the shape of
  // engine/core/feedback.js diagnose() — "Almost! <observed>. Try changing
  // <suggestion>." — which is what the 2D game showed.
  onWindow("golf:bonk", (event) => {
    const detail = (event as CustomEvent<{ name?: string; count?: number }>).detail;
    if (!detail?.count || detail.count % 3 !== 0) return;
    showMessage(
      "Tip!",
      `Almost! Your ball keeps bumping the ${detail.name ?? "obstacle"}. ` +
        "Try changing to a higher, gentler shot so it arcs over.",
      4200,
    );
  });

  onWindow("golf:hole-complete", (event) => {
    const detail = (event as CustomEvent<{ hole: number; strokes: number; par: number }>).detail;
    const finished = currentLevel();
    if (!finished || !detail) return;
    // The physics layer can re-fire while the ball settles in the cup; the
    // bookkeeping below (best score, unlock, badges) must happen exactly once.
    if (scoredHole === finished.globalIndex) return;
    scoredHole = finished.globalIndex;

    const shots = detail.strokes;
    syncStrokes(true);

    progress.markCompleted(finished.globalIndex);
    const didUnlock = progress.unlockThrough(Math.min(finished.globalIndex + 1, TOTAL_LEVELS - 1));
    const { previous, isNewBest } = progress.recordScore(finished.globalIndex, shots);
    evaluateBadges(progress, { level: finished, strokes: shots });

    const stars = starsForScore(shots, finished.par);
    const starText = "★".repeat(stars) + "☆".repeat(3 - stars);
    const recordText = isNewBest ? " New best!" : ` Best: ${previous}.`;
    const scoreWord = shots <= finished.par ? "Great geography golf" : "Hole complete";
    const progressText = didUnlock
      ? ` You unlocked ${continentNameFor(finished.globalIndex + 1)} Hole ${
          ((finished.globalIndex + 1) % HOLES_PER_CONTINENT) + 1
        }.`
      : "";
    // Reward the win with one more fact than the card showed before the shot;
    // more shots surfaces a different one.
    const bonusFact = finished.facts[1 + (shots % Math.max(1, finished.facts.length - 1))] ?? finished.facts[1];
    const bonusText = bonusFact ? ` Did you know? ${bonusFact}` : "";

    showMessage(
      `${starText}  ${scoreWord}!`,
      `You finished ${finished.country} in ${shots} shot${shots === 1 ? "" : "s"} (par ${finished.par}).` +
        `${recordText}${progressText}${bonusText}`,
      bonusFact ? 6500 : 2600,
    );

    refreshScore(finished);
    refreshScorecard(finished);
    refreshUnlockControls(finished);
    renderBadges();
    // The only auto-narration point in the game.
    voice.autoRead();
  });

  function continentNameFor(index: number) {
    return CONTINENTS[Math.floor(progress.clampIndex(index) / HOLES_PER_CONTINENT)].name;
  }

  /* ---------------------------------------------------------------------- */
  /* Harness interception + per-frame polish                                 */
  /* ---------------------------------------------------------------------- */

  let patchedGoto: ((index: number) => void) | null = null;

  function patchHarness() {
    const harness = window.__golf;
    if (!harness || harness.gotoHole === patchedGoto) return;
    const original = harness.gotoHole;
    const wrapper = (index: number) => {
      original(index);
      const next = getPlay()?.level;
      if (next) refresh(next);
    };
    patchedGoto = wrapper;
    harness.gotoHole = wrapper;
  }

  patchHarness();

  // The power bar and the stroke count are polled rather than pushed: there is
  // no "aim changed" event, and R (restart) is handled inside play/input.ts
  // where no event is emitted either. Everything that MUST be right under the
  // step()-driven capture harness is event-driven above; this loop is the
  // smoothing pass on top, and it only writes to the DOM when a value actually
  // changed.
  let shownPower = -1;
  let raf = 0;
  const tick = () => {
    raf = window.requestAnimationFrame(tick);
    patchHarness();
    const play = getPlay();
    if (!play) return;
    if (play.level !== level) refresh(play.level);
    syncStrokes();
    const power = play.isAiming() ? play.power() : 0;
    const percent = Math.round(power * 100);
    if (percent !== shownPower) {
      shownPower = percent;
      ui.powerFill.style.width = `${percent}%`;
    }
  };
  raf = window.requestAnimationFrame(tick);

  /* ---------------------------------------------------------------------- */
  /* First paint                                                             */
  /* ---------------------------------------------------------------------- */

  // The 2D game grants "First Tee" when the splash is dismissed. The remaster
  // has no splash, so the equivalent moment is the first frame of play.
  evaluateBadges(progress);
  renderBadges();

  const first = currentLevel();
  // `level` is seeded from the same session above, so force the "changed" path
  // to run once: this is the first paint, not a no-op re-render.
  level = null;
  if (first) refresh(first);

  if (import.meta.hot) {
    import.meta.hot.dispose(() => {
      listeners.abort();
      window.cancelAnimationFrame(raf);
      window.clearTimeout(messageTimer);
      window.clearTimeout(toastTimer);
      voice.dispose();
      ui.root.remove();
    });
  }
}

/**
 * `main.ts` installs `window.__golf` and builds hole 0 during its own module
 * evaluation, and module scripts run in document order, so by the time this
 * runs everything is normally already there. `waitForGame` exists for the
 * cases where it is not: an HMR reorder, or a layer that threw during build.
 */
function waitForGame(attempt = 0) {
  if (window.__golf && getPlay()) {
    boot();
    return;
  }
  if (attempt > 600) {
    console.warn("[golf-ui] game never became ready — HUD not installed");
    return;
  }
  window.requestAnimationFrame(() => waitForGame(attempt + 1));
}

waitForGame();
