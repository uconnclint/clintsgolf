# Visual verification harness — READ THIS BEFORE SCREENSHOTTING

Hard-won environment facts. Ignoring these produces a black canvas and a false "it's broken" report.

## 1. ALWAYS size the viewport with explicit numbers

```
mcp__Claude_Browser__resize_window { width: 1280, height: 800, tabId: "<tab>" }
```

**Do NOT use `preset: "desktop"`.** The preset path leaves `window.innerWidth === 0`
inside the page. Any canvas sized from `100vw` / `innerWidth` then boots at 0px wide and
WebGL throws `Framebuffer status: Incomplete Attachment`. The context never recovers —
you get a permanently black canvas and will wrongly conclude the renderer is broken.

Order matters: **resize first, then navigate/reload.** A context that booted at 0 width
cannot be repaired by resizing afterwards.

## 2. Starting the dev server

```
mcp__Claude_Browser__preview_start { name: "golf-dev" }     # http://localhost:5173
```
Config lives in `/Users/clintonmcleod/AI/clintsgolf/.claude/launch.json`.
If it is already running, `preview_start` reuses it — that is fine.

## 3. Canonical capture sequence

1. `resize_window { width: 1280, height: 800 }`
2. `navigate { url: "http://localhost:5173", force: true }`
3. dismiss splash + wait for the renderer's ready flag (see §4)
4. `computer { action: "screenshot" }`

## 4. Deterministic state via the debug API

The remaster exposes `window.__golf` so captures are reproducible instead of
"whatever frame I happened to catch":

- `__golf.ready` — `true` once the first frame has rendered
- `__golf.gotoHole(globalIndex)` — jump to any hole
- `__golf.pause()` / `__golf.resume()`
- `__golf.setTime(t)` — advance the animation clock deterministically
- `__golf.camera(preset)` — `'tee' | 'green' | 'wide' | 'orbit'`
- `__golf.hideHud(bool)` — capture pure render with no DOM chrome

Poll readiness before capturing (never screenshot a half-loaded frame):
```js
(function(){ return JSON.stringify({ready: !!(window.__golf && window.__golf.ready)}); })()
```

## 5. javascript_tool gotcha

Top-level `await` is rejected. Wrap everything in an IIFE and return a JSON string:
```js
(function(){ /* ... */ return JSON.stringify(result); })()
```

## 6. Always check the console before judging visuals

```
mcp__Claude_Browser__read_console_messages { onlyErrors: true }
```
A shader compile failure shows up as a blank or untextured surface, which is easy to
misread as an art problem. Rule out errors first.

## 7. Writing frames to disk (for review)

A browser cannot write files, so the dev server exposes a sink and the page
POSTs its frame to it. Load the page with **`?capture=1`** (this turns on
`preserveDrawingBuffer`, without which read-back returns an empty image):

```
http://localhost:5173/three.html?capture=1&cb=<n>
```

Then, from `javascript_tool`:
```js
(function(){
  window.__golf.gotoHole(12);
  window.__golf.camera('wide');
  window.__golf.step(0.016);
  return window.__golf.capture('mine-hole12').then(p => 'WROTE ' + p);
})()
```

The PNG lands in `reference/captures/<name>.png` at full device resolution
(2560x1600 on a 2x display). `reference/captures/` is gitignored.

Do NOT try to return a data URL through `javascript_tool` — a full-resolution
frame is megabytes of base64 and will blow up the caller's context.
