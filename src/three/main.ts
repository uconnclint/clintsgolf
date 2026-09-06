/**
 * main.ts — Three.js remaster entry point and layer host.
 *
 * This is a PARALLEL entry point. The shipping Phaser game at src/main.ts is
 * untouched and still builds; this renders the same `createWorldLevels()` data,
 * so the 140 authored holes, the fairness audit and the geography curriculum
 * all carry over unchanged.
 *
 * Everything visual lives in a Layer (see core/layer.ts) and is registered in
 * LAYERS below. This file owns only orchestration: boot, hole load/unload, the
 * frame loop and the capture harness. Layer authors must not edit it.
 */
import * as THREE from "three";
import { createWorldLevels, type CourseLevel } from "../levels";
import { createRenderer } from "./core/renderer";
import { createLoop } from "./core/loop";
import { installHarness, type CameraPreset } from "./core/harness";
import { createPost } from "./core/post";
import type { Layer, LayerContext, LayerFactory } from "./core/layer";
import { buildTerrain, type TerrainMesh } from "./world/terrain";
import { buildSky, type SkyRig } from "./world/sky";
import { buildBackdrop } from "./world/backdrop";
import { buildProps } from "./world/props";
import { buildWater } from "./world/water";
import { buildParticles } from "./fx/particles";
import { buildAim, getPlay } from "./play/aim";
import { createBall, BALL_RADIUS_PX } from "./play/ball";
import { createCameraRig } from "./play/camera";
import { pxToWorldX, pxToWorldY, sampleTerrainPx, pxToWorldLength } from "./world/coords";

/**
 * Draw/update order. Backdrop first so it is behind everything; FX last so it
 * composites over the world.
 */
const LAYERS: { name: string; factory: LayerFactory }[] = [
  { name: "backdrop", factory: buildBackdrop },
  { name: "water", factory: buildWater },
  { name: "props", factory: buildProps },
  { name: "aim", factory: buildAim },
  { name: "particles", factory: buildParticles },
];

const LEVELS = createWorldLevels();

const host = document.getElementById("game-container");
if (!host) throw new Error("#game-container missing — check the host page markup");

const target = createRenderer(host);
const scene = new THREE.Scene();
const cameraRig = createCameraRig();
const post = createPost(target.renderer, scene, cameraRig.camera);
const ball = createBall();
scene.add(ball.group);

let level: CourseLevel = LEVELS[0];
let terrain: TerrainMesh | null = null;
let sky: SkyRig | null = null;
let active: { name: string; layer: Layer }[] = [];
let cameraPreset: CameraPreset = "tee";
let ballWorld = { x: 0, y: 0 };
/**
 * What the camera is framing. Normally the ball; pinned to a fixed point while a
 * capture preset is held.
 *
 * The camera rig is driven from the FIXED-RATE update below rather than from the
 * post chain's wall-clock tick, so cinematic moves advance under
 * `__golf.step()`. Without this a capture screenshots whatever the wall clock
 * happened to produce, which makes automated review non-reproducible.
 * `follow()` sets a flag that suppresses the post chain's own tick, so the rig
 * is still advanced exactly once per frame.
 */
let cameraSubject = { x: 0, y: 0 };
/** False while a harness capture preset is held, so the camera stays put. */
let followBall = true;

/** Surface height in WORLD units at a world-space x. Shared with every layer. */
function surfaceAt(worldX: number): number {
  return pxToWorldY(sampleTerrainPx(level.terrain, worldX / 0.02));
}

function restingPosition(px: number): { x: number; y: number } {
  return {
    x: pxToWorldX(px),
    y: pxToWorldY(sampleTerrainPx(level.terrain, px)) + pxToWorldLength(BALL_RADIUS_PX),
  };
}

function teardownLevel() {
  for (const { layer } of active) {
    if (layer.object) scene.remove(layer.object);
    layer.dispose?.();
  }
  active = [];
  if (terrain) {
    scene.remove(terrain.mesh);
    terrain.dispose();
    terrain = null;
  }
  if (sky) {
    scene.remove(sky.sky, sky.sun, sky.sun.target, sky.ambient);
    sky.dispose();
    sky = null;
  }
}

function loadLevel(globalIndex: number) {
  const next = LEVELS[Math.max(0, Math.min(LEVELS.length - 1, globalIndex))];
  if (!next) return;
  level = next;
  teardownLevel();

  terrain = buildTerrain(level);
  scene.add(terrain.mesh);

  sky = buildSky(level.palette);
  scene.add(sky.sky, sky.sun, sky.sun.target, sky.ambient);
  scene.fog = sky.fog;

  const ctx: LayerContext = {
    level,
    floorY: terrain.floorY,
    surfaceAt,
    renderer: target.renderer,
    scene,
    camera: cameraRig.camera,
  };

  for (const { name, factory } of LAYERS) {
    try {
      const layer = factory(ctx);
      if (layer.object) scene.add(layer.object);
      active.push({ name, layer });
    } catch (error) {
      // One broken layer must not black out the whole game — it should be
      // obvious in the console and absent from the frame, not fatal.
      console.error(`[golf] layer "${name}" failed to build`, error);
    }
  }

  cameraRig.bounds.minX = pxToWorldX(0);
  cameraRig.bounds.maxX = pxToWorldX(level.width);
  cameraRig.bounds.minY = terrain.floorY + 4;

  const rest = restingPosition(level.teeX);
  ballWorld = rest;
  cameraSubject = { ...rest };
  followBall = true;
  ball.setPosition(rest.x, rest.y);
  // Clear the ball's accumulated spin and trail.
  //
  // `roll()` integrates rotation from travel and nothing resets it, so a ball
  // carried its previous hole's orientation into the next one. Invisible in
  // play, but it made captures non-reproducible: two identical capture runs
  // differed by ~750 px inside the ball's own footprint, because the dimples
  // landed at a different angle. That silently invalidated the SHA-256
  // byte-identity check three workstreams used to prove they had not regressed
  // the other continents — those clean runs were the ones where it happened not
  // to fire.
  ball.mesh.rotation.set(0, 0, 0);
  ball.resetTrail(rest.x);
  freezeWatchdog.reset();
  cameraRig.jumpTo(rest.x, rest.y);
  post.setLevel(level);
}

function applyCameraPreset(preset: CameraPreset) {
  cameraPreset = preset;
  if (!terrain) return;
  if (preset === "follow") {
    // Hand the camera back to gameplay.
    followBall = true;
    return;
  }
  const px = preset === "green" ? level.holeX : preset === "wide" ? level.width * 0.5 : level.teeX;
  const rest = restingPosition(px);
  // Hold this framing: without the flag the next update would immediately ease
  // back toward the ball and every 'wide' or 'green' capture would drift.
  followBall = false;
  cameraSubject = { ...rest };
  cameraRig.jumpTo(rest.x, rest.y);
}

/**
 * Freeze watchdog.
 *
 * A player reported the game "freezing" on a hole, with nothing in the console
 * but an unrelated deprecation warning. That symptom class — the scene still
 * rendering while play stops dead — is what happens if the simulation is gated
 * off but the render loop keeps running (physics.advance() returns early while
 * an aim is active, for instance, and banks no time).
 *
 * I could not reproduce it, so this does not attempt a fix. It detects the
 * condition and prints one diagnostic snapshot, so the next occurrence arrives
 * with evidence attached instead of being a mystery. It logs at most once per
 * hole and costs two number comparisons a frame.
 */
function createFreezeWatchdog() {
  const STUCK_SECONDS = 2.5;
  let lastX = NaN;
  let lastY = NaN;
  let stuckFor = 0;
  let reported = false;

  return {
    reset() {
      lastX = NaN;
      lastY = NaN;
      stuckFor = 0;
      reported = false;
    },
    tick(dt: number) {
      const play = getPlay();
      if (!play || reported) return;
      const b = play.physics.ball;
      // Only interesting while the ball is meant to be moving: carrying real
      // velocity but not actually going anywhere.
      const speed = Math.hypot(b.vx, b.vy);
      const moved = Math.abs(b.x - lastX) > 1e-6 || Math.abs(b.y - lastY) > 1e-6;
      lastX = b.x;
      lastY = b.y;
      if (speed < 1 || moved) {
        stuckFor = 0;
        return;
      }
      stuckFor += dt;
      if (stuckFor < STUCK_SECONDS) return;
      reported = true;
      console.warn(
        "[golf] FREEZE DETECTED — the ball has velocity but has not moved for " +
          `${STUCK_SECONDS}s of simulated time. Diagnostic snapshot:`,
        {
          hole: level.globalIndex,
          holeId: level.id,
          ball: { x: b.x, y: b.y, vx: b.vx, vy: b.vy, speed },
          holeComplete: play.physics.holeComplete,
          aiming: play.isAiming(),
          followBall,
          cameraPreset,
          layers: active.map((a) => a.name),
        },
      );
    },
  };
}

const freezeWatchdog = createFreezeWatchdog();

loadLevel(0);


const loop = createLoop({
  update: (dt) => {
    // Track the LIVE ball, not its position at hole load.
    //
    // This was previously assigned only in loadLevel(), so the camera spent the
    // whole hole easing toward the tee. With the shot system also driving the
    // director, the subject settled at the tee/ball midpoint and the ball sat at
    // the frame edge. Physics is authored in pixel space; convert here.
    const live = getPlay()?.physics.ball;
    if (live) {
      ballWorld = {
        x: pxToWorldX(live.x),
        y: pxToWorldY(live.y),
      };
    }
    freezeWatchdog.tick(dt);
    if (followBall) cameraSubject = { ...ballWorld };
    // Drives the rig at the fixed rate AND suppresses the post chain's
    // wall-clock tick for this frame — see the note on cameraSubject.
    cameraRig.follow(cameraSubject.x, cameraSubject.y, dt);

    const frame = {
      dt,
      time: loop.elapsed,
      camera: cameraRig.camera,
      ballX: ballWorld.x,
      ballY: ballWorld.y,
    };
    for (const { name, layer } of active) {
      try {
        layer.update?.(frame);
      } catch (error) {
        console.error(`[golf] layer "${name}" threw during update`, error);
      }
    }
  },
  render: () => {
    if (sky) {
      // Keep the dome centred on the camera so it never clips or parallaxes.
      sky.sky.position.copy(cameraRig.camera.position);
      // Aim the sun's shadow frustum at what is actually on screen, so all
      // 2048x2048 of shadow map covers the visible slice rather than the whole
      // 33-unit hole.
      //
      // Only the AIM POINT is decided here. The sun's elevation is a
      // per-continent art decision and belongs to sky.ts, which derives it from
      // the palette — this file previously hard-coded one offset for all 140
      // holes, which made per-continent time of day impossible.
      sky.aimSun(cameraRig.camera.position.x, cameraRig.camera.position.y, 0);
    }
    if (target.resize()) {
      cameraRig.setAspect(target.size.width / target.size.height);
      post.setSize(target.size.width, target.size.height);
    }
    // Goes through the post chain rather than renderer.render() so an effect
    // composer can be dropped in without touching this file.
    post.present();
    const harness = window.__golf;
    if (harness && !harness.ready) harness.ready = true;
  },
});

cameraRig.setAspect(target.size.width / target.size.height);
loop.start();

installHarness({
  gotoHole: (index) => loadLevel(index),
  pause: () => loop.stop(),
  resume: () => loop.start(),
  step: (seconds) => loop.step(seconds),
  setTime: (seconds) => loop.setTime(seconds),
  setLayerVisible: (name, visible) => {
    const entry = active.find((a) => a.name === name);
    if (entry?.layer.object) entry.layer.object.visible = visible;
    else console.warn(`[golf] no layer named "${name}" with an object`);
  },
  camera: (preset) => applyCameraPreset(preset),
  hideHud: (hidden) => document.body.classList.toggle("capture-clean", hidden),
  capture: async (name: string) => {
    // Snap the camera exactly onto its target first.
    //
    // The rig eases exponentially, so it approaches its target asymptotically
    // and never quite arrives. That leaves every frame microscopically different
    // from the last, which is invisible to a viewer but makes byte-identical
    // capture comparison impossible — and comparing rounds is the whole point of
    // the review harness. Only done while a capture preset is held; during play
    // the live, mid-ease camera IS the thing under review.
    // ORDER MATTERS. The subject must be set BEFORE settling.
    //
    // settle() snaps the camera onto the DIRECTOR's current subject, and the
    // shot system sets that subject to the ball every frame. Settling first
    // therefore snapped the camera back to the ball and silently discarded the
    // requested preset — every 'green' capture was actually rendered at the tee,
    // which is why the pin appeared to be missing from the game entirely when it
    // was really just off-frame in every screenshot.
    //
    // follow() sets the subject and arms the external-drive flag; settle() then
    // snaps to that subject.
    cameraRig.follow(cameraSubject.x, cameraSubject.y, 0);
    if (!followBall) cameraRig.settle();
    // Re-arm after settling: settle() does not set the flag itself.
    //
    // post.present() ticks the camera itself, off the WALL CLOCK, whenever the
    // rig was not driven externally that frame. capture() presents a second time
    // outside the fixed-rate loop, so without this the camera receives a random
    // real-time nudge in the instant before read-back and the capture is not
    // reproducible. A dt of 0 moves nothing and sets the flag that makes
    // present()'s own tick a no-op.
    cameraRig.follow(cameraSubject.x, cameraSubject.y, 0);

    // Render immediately before read-back: with preserveDrawingBuffer the frame
    // survives compositing, but capturing a stale one would silently produce
    // reviews of the wrong image.
    post.present();
    const blob = await new Promise<Blob | null>((resolve) => target.canvas.toBlob(resolve, "image/png"));
    if (!blob) throw new Error("canvas.toBlob returned null — is ?capture=1 set?");
    const response = await fetch("/__capture", {
      method: "POST",
      headers: { "x-capture-name": name },
      body: blob,
    });
    if (!response.ok) throw new Error(`capture sink refused: ${response.status}`);
    return response.text();
  },
  stats: () => ({
    hole: level.globalIndex,
    holeId: level.id,
    country: level.country,
    landmark: level.landmark,
    par: level.par,
    cameraPreset,
    // Exposed so automated review can assert the camera actually held a preset
    // rather than easing back toward the ball mid-capture.
    camera: {
      x: +cameraRig.camera.position.x.toFixed(4),
      y: +cameraRig.camera.position.y.toFixed(4),
      z: +cameraRig.camera.position.z.toFixed(4),
      fov: cameraRig.camera.fov,
      mode: cameraRig.mode?.() ?? "n/a",
    },
    followBall,
    // World-space ball position, so a reviewer can confirm whether the ball is
    // actually inside the frame rather than inferring it from a screenshot.
    ball: { x: +ballWorld.x.toFixed(3), y: +ballWorld.y.toFixed(3) },
    holeWorldX: +pxToWorldX(level.holeX).toFixed(3),
    teeWorldX: +pxToWorldX(level.teeX).toFixed(3),
    layers: active.map((a) => a.name),
    size: { ...target.size },
    drawCalls: target.renderer.info.render.calls,
    triangles: target.renderer.info.render.triangles,
    programs: target.renderer.info.programs?.length ?? 0,
  }),
});

/**
 * Hot-reload teardown.
 *
 * Without this, Vite re-executes this module on every edit WITHOUT disposing the
 * previous instance. The old render loop keeps running and keeps drawing into
 * the same canvas, so two or more scene graphs composite on top of each other
 * and screenshots go stale or show a blend of old and new geometry. That is
 * invisible while developing but silently corrupts the automated visual review,
 * which is the one thing this project cannot afford to have lying to it.
 *
 * Reported by the props workstream after losing captures to it.
 */
if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    loop.stop();
    teardownLevel();
    post.dispose();
    ball.dispose();
    target.dispose();
    delete window.__golf;
  });
}
