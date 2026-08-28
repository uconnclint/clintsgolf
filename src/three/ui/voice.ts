/**
 * voice.ts — read-aloud. The single most important accessibility feature in the
 * product: a large share of the K-4 audience cannot yet read the fact card.
 *
 * The game ships 231 pre-recorded Kokoro `af_heart` WAV clips in `public/vo/`,
 * one per fact sentence, plus `vo-manifest.json` listing which keys exist.
 * Playback is a two-tier progressive-enhancement chain, exactly as in the 2D
 * game (CURRENT_GAME_CONTRACT.md §3.5):
 *
 *   recorded WAV per sentence  ->  browser SpeechSynthesis per sentence  ->  silence
 *
 * Two things here are load-bearing and must not be "cleaned up":
 *
 * 1. `voKey()` is byte-for-byte the same hash as `main.ts:2391-2396` and
 *    `scripts/build-voiceover.mjs:12-18`, which is what NAMES the 231 files on
 *    disk. Diverge by one character and all 231 clips go silent, with no error
 *    anywhere — it just quietly falls through to robot TTS.
 *
 * 2. Speech is per SENTENCE, never per block. The corpus is keyed on individual
 *    fact sentences; hashing a joined paragraph matches nothing. The 2D game
 *    shipped that bug once and every clip fell back to TTS.
 */
import type { SettingsStore } from "./progress";

/** Same hash as build-voiceover.mjs. Do not touch. */
export function voKey(text: string): string {
  const s = text.replace(/\s+/g, " ").trim();
  let h = 0;
  for (let i = 0; i < s.length; i += 1) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return "f" + h.toString(36);
}

export interface ReadAloud {
  /** Sentences to read on the next start. Replacing them stops nothing by itself. */
  setParts: (parts: string[]) => void;
  /** True while a clip or utterance is in flight. */
  isSpeaking: () => boolean;
  start: () => void;
  /** Stop without touching the stored preference — used on level change. */
  stop: () => void;
  /** The speaker button: start/stop AND persist the child's choice. */
  toggle: () => void;
  /** Hole-out narration, only when read-aloud is already on. */
  autoRead: () => void;
  /** Fired whenever the speaking state changes, so the button can restyle. */
  onStateChange: (fn: (speaking: boolean) => void) => void;
  dispose: () => void;
}

export function createReadAloud(settings: SettingsStore): ReadAloud {
  const speechSupported = "speechSynthesis" in window && "SpeechSynthesisUtterance" in window;
  const voKeys = new Set<string>();
  let audio: HTMLAudioElement | null = null;
  let parts: string[] = [];
  /**
   * Cancel token. Bumping it abandons any in-flight sequence instantly —
   * children tap the speaker button mid-read constantly, and without this the
   * old sequence keeps queueing sentences behind the new one.
   */
  let generation = 0;
  let speaking = false;
  const listeners = new Set<(speaking: boolean) => void>();

  function setSpeaking(next: boolean) {
    if (speaking === next) return;
    speaking = next;
    for (const fn of listeners) {
      try {
        fn(next);
      } catch {
        // A bad listener must not break playback.
      }
    }
  }

  // A missing or unreadable manifest is not an error: the game degrades to
  // TTS-only, which still reads every fact aloud.
  fetch("./vo/vo-manifest.json")
    .then((r) => (r.ok ? r.json() : []))
    .then((keys: unknown) => {
      if (Array.isArray(keys)) for (const k of keys) if (typeof k === "string") voKeys.add(k);
    })
    .catch(() => {
      /* no clips shipped — TTS only, fine */
    });

  function speakViaTts(text: string, done: () => void) {
    if (!speechSupported) {
      done();
      return;
    }
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.rate = 0.92;
    utterance.onend = done;
    utterance.onerror = done;
    window.speechSynthesis.speak(utterance);
  }

  function speakParts(list: string[]) {
    const mine = ++generation;
    let index = 0;
    const next = () => {
      if (mine !== generation) return; // superseded or stopped
      if (index >= list.length) {
        audio = null;
        setSpeaking(false);
        return;
      }
      const part = list[index];
      index += 1;
      const key = voKey(part);
      if (voKeys.has(key)) {
        const clip = new Audio(`./vo/${key}.wav`);
        audio = clip;
        clip.onended = next;
        // Any clip failure falls through to the browser voice for that one
        // sentence rather than aborting the whole read.
        clip.onerror = () => {
          audio = null;
          speakViaTts(part, next);
        };
        clip.play().catch(() => {
          audio = null;
          speakViaTts(part, next);
        });
      } else {
        speakViaTts(part, next);
      }
    };
    next();
  }

  function stop() {
    generation += 1;
    if (speechSupported) window.speechSynthesis.cancel();
    if (audio) {
      audio.pause();
      audio = null;
    }
    setSpeaking(false);
  }

  function start() {
    if (!speechSupported && voKeys.size === 0) return;
    if (parts.length === 0) return;
    setSpeaking(true);
    speakParts(parts.slice());
  }

  return {
    setParts(next) {
      parts = next.slice();
    },
    isSpeaking: () => speaking || (speechSupported && window.speechSynthesis.speaking) || Boolean(audio && !audio.paused),
    start,
    stop,
    toggle() {
      if (parts.length === 0) return;
      if ((audio && !audio.paused) || (speechSupported && window.speechSynthesis.speaking)) {
        stop();
        // An explicit "stop reading to me" gesture is a preference. Automatic
        // stops (a level change) are bookkeeping and deliberately do NOT touch
        // the setting.
        settings.set("readAloud", false);
        return;
      }
      start();
      settings.set("readAloud", true);
    },
    autoRead() {
      if (!settings.get("readAloud")) return;
      // Safe here and only here: the hole-out happens inside the same gesture
      // chain as the shot that sank it, so iPad Safari's no-gesture speech
      // restriction does not bite.
      stop();
      start();
    },
    onStateChange(fn) {
      listeners.add(fn);
    },
    dispose() {
      stop();
      listeners.clear();
    },
  };
}
