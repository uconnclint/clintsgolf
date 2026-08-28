/**
 * Impact particles, ball trail, splash, celebration.
 *
 * OWNER: FX workstream.
 * Subscribe to game events rather than polling ball state where possible, so an
 * effect fires exactly once per impact.
 *
 * STATUS: STUB — renders nothing yet. Implement against the Layer contract in
 * core/layer.ts. Do not edit main.ts; this module is already registered there.
 */
import type { Layer, LayerContext } from "../core/layer";

export const buildParticles: (ctx: LayerContext) => Layer = () => ({});
