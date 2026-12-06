/**
 * MEGA-245 C1/C2: reusable per-state mascot window fit model — the proven
 * MEGA-240 starter model (examples/starter/src/lib/windowFit.ts) published as
 * a library API, so host overlays do not re-derive it.
 *
 * Contract (the two invariants the Transcripter MEGA-248 integration broke):
 *  (a) the mascot's SCREEN rect is identical before and after a fit, unless a
 *      work-area clamp displaces the window (the mascot then yields to the
 *      edge like any OS window — drift equals the clamp delta, never a clip);
 *  (b) the state union of the VISIBLE content is fully contained in the
 *      fitted window (overflow <= 0 per side).
 *
 * How it holds them — and what hosts must mirror in CSS:
 *  - The mascot is pinned BOTTOM-CENTRE inside the window
 *    (`left: 50%; bottom: 0`), so its window-local position is a pure
 *    function of the window size. The model NEVER reads the DOM: the content
 *    union is computed deterministically from the config (mascot box, K7 arc
 *    anchor + radius + itemSize, declared transient rects). Measuring a
 *    centered DOM union and then resizing has no fixed point — the union
 *    moves with the resize it caused (see the anti-pattern regression test).
 *  - The K7 arc origin is anchored to the mascot via `resolveMenuOrigin`
 *    (`arcPosition`, default top: centred above the mascot, `headGap` above
 *    its top edge); discs are placed on K3 angles (0 = right, clockwise,
 *    screen y down) resolved from `arcPosition` + `arcSpan` exactly like
 *    `resolveMenuAngles` does for `"arc"` layouts.
 *  - Padding grows above + sides only: the window's bottom edge stays at the
 *    mascot's bottom line, which is what makes the pin exact. A state union
 *    that dips below that line cannot be shown by a bottom-pinned layout at
 *    all — the fit refuses it (`ok: false`, reason `union-dips-below-pin`)
 *    instead of returning a window that clips the arc.
 *
 * Coordinates: geometry is computed in logical px and returned both logical
 * and physical (K9/K11: config sizes are logical, window placement is
 * physical). Physical rects round OUTWARDS (min edges floored, max edges
 * ceiled), so containment survives fractional scales.
 *
 * Geometry source (Windows): feed the model and controller with CLIENT-area
 * geometry — Tauri `innerPosition()`/`innerSize()`, never
 * `outerPosition()`/`outerSize()`. On frameless windows with a shadow tao
 * offsets the outer frame (tao 0.38 `set_inner_size` → `window_size_offsets`);
 * the delta is ~0 on X11 but non-zero on Windows, and mixing the two origins
 * displaces every fit by exactly that offset.
 *
 * The module never imports `@tauri-apps/api`; the Tauri `Window` surface is
 * injected (same pattern as `RoamWindow`/`ParkWindow`).
 */

import { resolveMenuOrigin, type AnchorRect } from "./geometry.js";
import type { LogicalRect, PhysicalPoint, PhysicalRect } from "./windowFit.js";

/** Logical screen point. */
export interface LogicalPoint {
  x: number;
  y: number;
}

/** Content state whose union the window must cover. */
export type MascotFitState = "open" | "collapsed";

export interface MascotWindowFitInput {
  /** Current mascot window CLIENT rect, logical screen coords. */
  window: LogicalRect;
  /** Work area of the mascot's monitor, logical screen coords. */
  workArea: LogicalRect;
  /** Monitor scale factor (physical = logical * scale). */
  scale: number;
  /** Rendered mascot box, logical px (frame * scale). */
  mascot: number;
  /** Menu radius: disc-centre distance from the arc origin, logical px. */
  radius: number;
  /** Menu disc size, logical px. */
  itemSize: number;
  /** K7 gap between the mascot edge and the arc origin, logical px. */
  headGap: number;
  /** Transparent padding kept around the union (above + sides), logical px. */
  menuPad: number;
  /** Content state whose union the window must cover. */
  state: MascotFitState;
  /** K7 arc-anchor side; default `"top"` (arc centred above the mascot). */
  arcPosition?: AnchorRect["position"];
  /** Arc span in degrees, centred on the `arcPosition` side; default 180. */
  arcSpan?: number;
  /**
   * Additional VISIBLE content rects (speech bubble, badge) in CURRENT
   * window-local logical coords. Unioned into both states so transient
   * content is never clipped. Must not extend below the mascot's bottom
   * line — the bottom-centre pin cannot show it (the fit refuses such
   * input with `union-dips-below-pin`).
   */
  extraRects?: readonly LogicalRect[];
}

export interface MascotWindowFitSuccess {
  ok: true;
  state: MascotFitState;
  /** Window CLIENT rect, logical screen coords, covering the state union. */
  window: LogicalRect;
  /** `window` rounded outwards to physical px (K9). */
  windowPhysical: PhysicalRect;
  /** Mascot screen rect after the fit, logical screen coords. */
  mascotScreen: LogicalRect;
  /** `mascotScreen` rounded outwards to physical px. */
  mascotScreenPhysical: PhysicalRect;
  /** Mascot top-left inside `window` — the CSS bottom-centre pin itself. */
  pinLocal: LogicalPoint;
  /** Content union in the RETURNED window's local logical coords. */
  contentUnion: LogicalRect;
  /** Clipping per side, logical px: window minus union on left/top, union
   * minus window on right/bottom. <= 0 when contained (negative = margin). */
  overflow: { left: number; top: number; right: number; bottom: number };
  /** True when the work-area clamp displaced the window from the ideal. */
  clamped: boolean;
}

export interface MascotWindowFitViolation {
  ok: false;
  /** The state union extends below the mascot's bottom pin line. */
  reason: "union-dips-below-pin";
  /** How far below, logical px (> 0). */
  overflowBelowPin: number;
}

export type MascotWindowFitResult =
  | MascotWindowFitSuccess
  | MascotWindowFitViolation;

/** Tolerance for float angle math (logical px). */
const EPS = 1e-9;

/** Nudges `pos` so [pos, pos + size] lies inside [areaPos, areaPos + areaSize]. */
function clampRange(
  pos: number,
  size: number,
  areaPos: number,
  areaSize: number,
): number {
  if (size >= areaSize) return areaPos;
  if (pos < areaPos) return areaPos;
  if (pos + size > areaPos + areaSize) return areaPos + areaSize - size;
  return pos;
}

/** Rounds a logical rect OUTWARDS to physical px (K9: min floored, max ceiled). */
function physicalRect(rect: LogicalRect, scale: number): PhysicalRect {
  const x = Math.floor(rect.x * scale);
  const y = Math.floor(rect.y * scale);
  return {
    x,
    y,
    width: Math.ceil((rect.x + rect.width) * scale) - x,
    height: Math.ceil((rect.y + rect.height) * scale) - y,
  };
}

const CARDINALS = [0, 90, 180, 270];

/**
 * Extreme disc-centre offsets (cos/sin * radius) over the arc. Extremes of
 * cos/sin over a circular arc sit at the arc endpoints or at the cardinal
 * angles — checking those candidates is exact, no sampling.
 */
function arcExtremeOffsets(
  centre: number,
  span: number,
  radius: number,
): { minX: number; maxX: number; minY: number; maxY: number } {
  const start = ((centre - span / 2) % 360 + 360) % 360;
  const end = ((centre + span / 2) % 360 + 360) % 360;
  if (span >= 360) {
    return {
      minX: -radius,
      maxX: radius,
      minY: -radius,
      maxY: radius,
    };
  }
  const wraps = start > end; // arc crosses 0
  const inArc = (angle: number): boolean => {
    const a = ((angle % 360) + 360) % 360;
    return wraps ? a >= start || a <= end : a >= start && a <= end;
  };

  const candidates = CARDINALS.filter(inArc);
  if (!candidates.includes(((start % 360) + 360) % 360)) {
    candidates.push(((start % 360) + 360) % 360);
  }
  if (!candidates.includes(((end % 360) + 360) % 360)) {
    candidates.push(((end % 360) + 360) % 360);
  }

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const angle of candidates) {
    const rad = (angle * Math.PI) / 180;
    minX = Math.min(minX, radius * Math.cos(rad));
    maxX = Math.max(maxX, radius * Math.cos(rad));
    minY = Math.min(minY, radius * Math.sin(rad));
    maxY = Math.max(maxY, radius * Math.sin(rad));
  }
  return { minX, maxX, minY, maxY };
}

/**
 * Computes the window rect that fits the requested content-state union,
 * keeping the mascot's screen position identical to its rendered position
 * inside `input.window`. The caller must keep layout and window in sync (the
 * controller samples until two consecutive geometry reads agree). Pure
 * per-call; `pinLocal`/`contentUnion` describe the RETURNED rect and are
 * valid until the next fit.
 */
export function mascotWindowFit(
  input: MascotWindowFitInput,
): MascotWindowFitResult {
  const m = input.mascot;
  if (!Number.isFinite(input.scale) || input.scale <= 0) {
    throw new RangeError(`mascotWindowFit: invalid scale ${input.scale}`);
  }

  // CSS pins the mascot bottom-centre: local position is pure in the size.
  const mascotLocalNow: LogicalPoint = {
    x: (input.window.width - m) / 2,
    y: input.window.height - m,
  };
  // Mascot top-left in logical screen coords, right now (rendered position).
  const g: LogicalPoint = {
    x: input.window.x + mascotLocalNow.x,
    y: input.window.y + mascotLocalNow.y,
  };

  // Content union bounds relative to the mascot's CURRENT top-left.
  let minX = 0;
  let maxX = m;
  let minY = 0;
  let maxY = m;

  if (input.state === "open") {
    const arcPosition = input.arcPosition ?? "top";
    const arcSpan = input.arcSpan ?? 180;
    const centreByPosition: Record<string, number> = {
      top: -90,
      right: 0,
      bottom: 90,
      left: 180,
    };
    const centre = centreByPosition[arcPosition] ?? -90;
    // K7 arc origin, mascot-local (mascot anchor rect at (0,0,m,m)).
    const origin = resolveMenuOrigin(
      { x: 0, y: 0, width: m, height: m, position: arcPosition },
      input.headGap,
    );
    const half = input.itemSize / 2;
    const offsets = arcExtremeOffsets(centre, arcSpan, input.radius);
    minX = Math.min(minX, origin.x + offsets.minX - half);
    maxX = Math.max(maxX, origin.x + offsets.maxX + half);
    minY = Math.min(minY, origin.y + offsets.minY - half);
    maxY = Math.max(maxY, origin.y + offsets.maxY + half);
  }

  for (const r of input.extraRects ?? []) {
    minX = Math.min(minX, r.x - mascotLocalNow.x);
    minY = Math.min(minY, r.y - mascotLocalNow.y);
    maxX = Math.max(maxX, r.x + r.width - mascotLocalNow.x);
    // Below-the-pin content is checked after the union: the bottom-centre
    // CSS pin fixes the window bottom at the mascot's bottom line, so the
    // layout cannot show anything under it.
    maxY = Math.max(maxY, r.y + r.height - mascotLocalNow.y);
  }

  if (maxY > m + EPS) {
    return {
      ok: false,
      reason: "union-dips-below-pin",
      overflowBelowPin: maxY - m,
    };
  }

  // Padding grows above + sides only — the bottom edge stays exactly at the
  // mascot's bottom so the CSS bottom-centre pin is exact.
  const minXp = minX - input.menuPad;
  const minYp = minY - input.menuPad;
  const maxXp = maxX + input.menuPad;

  // Pin-anchored containment constraints (MEGA-240 review fix):
  //   (W-m)/2 + minXp >= 0  →  W >= m - 2*minXp      (left edge covered)
  //   (W-m)/2 + maxXp <= W  →  W >= 2*maxXp - m      (right edge covered)
  //   (H-m)   + minYp >= 0  →  H >= m - minYp        (top edge covered)
  const width = Math.ceil(Math.max(m - 2 * minXp, 2 * maxXp - m));
  const height = Math.ceil(m - minYp);
  // The mascot's window-local position is the CSS pin by construction.
  const pinLocal: LogicalPoint = { x: (width - m) / 2, y: height - m };

  // Ideal window position keeps the mascot's screen position exactly; a
  // work-area clamp moves the window (the mascot rides along and yields to
  // the edge like any OS window — never clipped: the window bottom is the
  // mascot's bottom by the pin construction).
  const idealX = g.x - pinLocal.x;
  const idealY = g.y - pinLocal.y;
  const cx = clampRange(
    idealX,
    width,
    input.workArea.x,
    input.workArea.width,
  );
  const cy = clampRange(
    idealY,
    height,
    input.workArea.y,
    input.workArea.height,
  );

  const window: LogicalRect = { x: cx, y: cy, width, height };
  const mascotScreen: LogicalRect = {
    x: cx + pinLocal.x,
    y: cy + pinLocal.y,
    width: m,
    height: m,
  };
  const contentUnion: LogicalRect = {
    x: cx + pinLocal.x + minX,
    y: cy + pinLocal.y + minY,
    width: maxX - minX,
    height: maxY - minY,
  };

  return {
    ok: true,
    state: input.state,
    window,
    windowPhysical: physicalRect(window, input.scale),
    mascotScreen,
    mascotScreenPhysical: physicalRect(mascotScreen, input.scale),
    pinLocal,
    contentUnion,
    overflow: {
      left: window.x - contentUnion.x,
      top: window.y - contentUnion.y,
      right: contentUnion.x + contentUnion.width - (window.x + width),
      bottom: contentUnion.y + contentUnion.height - (window.y + height),
    },
    clamped: cx !== idealX || cy !== idealY,
  };
}

/**
 * Structural subset of Tauri's `Window` the controller needs — the host
 * injects the real Tauri window. Geometry MUST come from the client-area
 * getters (`innerPosition`/`innerSize`): on frameless shadowed windows tao's
 * outer frame is offset by the shadow (Windows ≠ 0, X11 ≈ 0), and outer-based
 * fits displace the content by exactly that offset (MEGA-245 C4).
 */
export interface MascotFitWindowSurface {
  innerPosition(): Promise<PhysicalPoint>;
  innerSize(): Promise<{ width: number; height: number }>;
  scaleFactor(): Promise<number>;
  /** Work area of the mascot's monitor, physical screen coords (e.g. the
   * orbitkit plugin's `mascot_monitor`). */
  workArea(): Promise<PhysicalRect>;
  setSize(size: { width: number; height: number }): Promise<void>;
  setPosition(position: PhysicalPoint): Promise<void>;
}

export interface MascotWindowFitConfig {
  mascot: number;
  radius: number;
  itemSize: number;
  headGap: number;
  menuPad: number;
  arcPosition?: AnchorRect["position"];
  arcSpan?: number;
}

export interface CreateMascotWindowFitOptions {
  window: MascotFitWindowSurface;
  config: MascotWindowFitConfig;
  /** Budget for torn geometry reads before fitting anyway (default 3). */
  readAttempts?: number;
}

export interface MascotWindowFitController {
  /**
   * Fits the window to `state`'s content union (+ `extraRects`, window-local
   * logical coords in the CURRENT window). Applies the physical result via
   * `setSize` then `setPosition`; a violation result applies nothing.
   */
  fit(
    state: MascotFitState,
    extraRects?: readonly LogicalRect[],
  ): Promise<MascotWindowFitResult>;
}

/**
 * Builds the per-state fit controller over an injected window surface.
 * Reads are stabilized: geometry is sampled until two consecutive reads
 * agree (or the budget is spent), so a resize still propagating through the
 * window manager never feeds a torn rect into the model.
 */
export function createMascotWindowFit(
  options: CreateMascotWindowFitOptions,
): MascotWindowFitController {
  const attempts = options.readAttempts ?? 3;

  const readStable = async (): Promise<{
    pos: PhysicalPoint;
    size: { width: number; height: number };
    scale: number;
    work: PhysicalRect;
  }> => {
    let prev: string | null = null;
    let current = await readOnce();
    for (let i = 0; i < attempts; i++) {
      const key = JSON.stringify(current.pos) + JSON.stringify(current.size);
      if (key === prev) return current;
      prev = key;
      current = await readOnce();
    }
    return current;
  };

  const readOnce = async () => {
    const [pos, size, scale, work] = await Promise.all([
      options.window.innerPosition(),
      options.window.innerSize(),
      options.window.scaleFactor(),
      options.window.workArea(),
    ]);
    return { pos, size, scale, work };
  };

  return {
    async fit(state, extraRects) {
      const { pos, size, scale, work } = await readStable();
      const result = mascotWindowFit({
        window: {
          x: pos.x / scale,
          y: pos.y / scale,
          width: size.width / scale,
          height: size.height / scale,
        },
        workArea: {
          x: work.x / scale,
          y: work.y / scale,
          width: work.width / scale,
          height: work.height / scale,
        },
        scale,
        state,
        extraRects,
        ...options.config,
      });
      if (!result.ok) return result;
      await options.window.setSize({
        width: result.windowPhysical.width,
        height: result.windowPhysical.height,
      });
      await options.window.setPosition({
        x: result.windowPhysical.x,
        y: result.windowPhysical.y,
      });
      return result;
    },
  };
}
