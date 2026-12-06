/**
 * MEGA-245 C1/C2: reusable per-state mascot window fit model — the proven
 * MEGA-240 starter model (examples/starter/src/lib/windowFit.ts) published as
 * a library API, generalized to the four K7 arc-anchor sides.
 *
 * Contract (the invariants hosts need):
 *  (a) the mascot's SCREEN rect is identical before and after a fit, unless a
 *      work-area clamp displaces the window (the mascot then yields to the
 *      edge like any OS window — drift equals the clamp delta, never a clip;
 *      edge policy is a captain-level decision, see docs §5.2);
 *  (b) the state union of the VISIBLE content is fully contained in the
 *      fitted window (overflow <= 0 per side).
 *
 * How it holds them — and what hosts must mirror in CSS:
 *  - The mascot is PINNED inside the window so its window-local position is a
 *    pure function of the window size; the pin side follows the arc side so
 *    the window always grows AWAY from the mascot:
 *      arc `top`    → mascot pinned bottom-centre (`left:50%; bottom:0`)
 *      arc `bottom` → mascot pinned top-centre    (`left:50%; top:0`)
 *      arc `left`   → mascot pinned right-centre   (`right:0; top:50%`)
 *      arc `right`  → mascot pinned left-centre    (`left:0; top:50%`)
 *    (vertical/horizontal centring is the CSS `50%` axis; the model's
 *    `pinLocal` returns the exact position for the chosen mode.)
 *  - The model NEVER reads the DOM: the content union is computed
 *    deterministically from the config (mascot box, K7 arc anchor +
 *    radius + itemSize via `resolveMenuAngles`-equivalent span math,
 *    declared transient rects). Measuring a DOM union and then resizing has
 *    no fixed point — the union moves with the resize it caused (see the
 *    anti-pattern regression test).
 *  - Padding grows on the three non-pin edges only; the pin edge stays flush
 *    with the mascot. A state union that extends PAST the pin edge cannot be
 *    shown by the pinned layout at all — the fit refuses it
 *    (`union-extends-past-pin`) instead of returning a clipping window.
 *
 * Coordinates: geometry is computed in logical px and returned both logical
 * and physical (K9/K11: config sizes are logical, window placement is
 * physical). Physical rects round OUTWARDS (min edges floored, max edges
 * ceiled), so containment survives fractional scales.
 *
 * Geometry source (Windows): feed the model and controller with CLIENT-area
 * geometry — Tauri `innerPosition()`/`innerSize()`, never
 * `outerPosition()`/`outerSize()` as the client position. On frameless
 * windows with a shadow tao offsets the outer frame (tao 0.38
 * `set_inner_size` → `window_size_offsets`); the delta is ~0 on X11 but
 * non-zero on Windows, and the runtime `setPosition` writes the OUTER frame —
 * the controller therefore compensates `target_client − (inner − outer)`
 * explicitly (see `createMascotWindowFit`); hand-rolled callers must do the
 * same or use the ready `createTauriMascotFitWindow` adapter.
 *
 * The pure model never imports `@tauri-apps/api`; the Tauri `Window` surface
 * is injected (same pattern as `RoamWindow`/`ParkWindow`). The ready-made
 * Tauri adapter lives in `mascotWindowFitTauri.ts`.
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

/** K7 arc-anchor side; also selects the mascot pin (see module header). */
export type MascotArcPosition = NonNullable<AnchorRect["position"]>;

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
  /** Transparent padding on the three non-pin edges, logical px. */
  menuPad: number;
  /** Content state whose union the window must cover. */
  state: MascotFitState;
  /** K7 arc-anchor side; default `"top"` (arc centred above the mascot). */
  arcPosition?: MascotArcPosition;
  /** Arc span in degrees, centred on the `arcPosition` side; default 180. */
  arcSpan?: number;
  /**
   * Additional VISIBLE content rects (speech bubble, badge) in CURRENT
   * window-local logical coords. Unioned into both states so transient
   * content is never clipped. Must not extend past the pin edge — the pinned
   * layout cannot show it (the fit refuses such input).
   */
  extraRects?: readonly LogicalRect[];
}

export interface MascotWindowFitSuccess {
  ok: true;
  state: MascotFitState;
  /** Mascot pin derived from `arcPosition`. */
  pin: MascotPin;
  /** Window CLIENT rect, logical screen coords, covering the state union. */
  window: LogicalRect;
  /** `window` rounded outwards to physical px (K9). */
  windowPhysical: PhysicalRect;
  /** Mascot screen rect after the fit, logical screen coords. */
  mascotScreen: LogicalRect;
  /** `mascotScreen` rounded outwards to physical px. */
  mascotScreenPhysical: PhysicalRect;
  /** Mascot top-left inside `window` — the CSS pin itself. */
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
  /** The state union extends past the pin edge; the pinned layout cannot
   * show it (grow the window away from the mascot instead — pick the
   * `arcPosition` whose pin side matches where the menu must open). */
  reason: "union-extends-past-pin";
  /** How far past the pin edge, logical px (> 0). */
  overflowPastPin: number;
}

/** Fit could not run on trustworthy geometry (deferred, nothing applied). */
export interface MascotWindowFitDeferred {
  ok: false;
  /** `geometry-unconfirmed` — a previously applied fit is not yet ACKed by
   * the window manager's reads; `geometry-unstable` — reads kept changing. */
  reason: "geometry-unconfirmed" | "geometry-unstable";
}

export type MascotWindowFitResult =
  | MascotWindowFitSuccess
  | MascotWindowFitViolation;

/** Which window edge the mascot sits flush with (from `arcPosition`). */
export type MascotPin = "bottom" | "top" | "right" | "left";

/** Tolerance for float angle math (logical px). */
const EPS = 1e-9;

const PIN_BY_ARC: Record<MascotArcPosition, MascotPin> = {
  top: "bottom",
  bottom: "top",
  left: "right",
  right: "left",
};

/** Centre angle (K3: 0 = right, clockwise, screen y down) per arc side. */
const CENTRE_BY_ARC: Record<MascotArcPosition, number> = {
  top: -90,
  right: 0,
  bottom: 90,
  left: 180,
};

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
export function physicalRectOf(rect: LogicalRect, scale: number): PhysicalRect {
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
  if (span >= 360) {
    return { minX: -radius, maxX: radius, minY: -radius, maxY: radius };
  }
  const start = (((centre - span / 2) % 360) + 360) % 360;
  const end = (((centre + span / 2) % 360) + 360) % 360;
  const wraps = start > end; // arc crosses 0
  const inArc = (angle: number): boolean => {
    const a = ((angle % 360) + 360) % 360;
    return wraps ? a >= start || a <= end : a >= start && a <= end;
  };

  const candidates = CARDINALS.filter(inArc);
  for (const endpoint of [start, end]) {
    if (!candidates.includes(endpoint)) candidates.push(endpoint);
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
 * controller samples reads and refits from APPLIED geometry — see
 * `createMascotWindowFit`). Pure per-call; `pinLocal`/`contentUnion` describe
 * the RETURNED rect and are valid until the next fit.
 */
export function mascotWindowFit(
  input: MascotWindowFitInput,
): MascotWindowFitResult {
  const m = input.mascot;
  if (!Number.isFinite(input.scale) || input.scale <= 0) {
    throw new RangeError(`mascotWindowFit: invalid scale ${input.scale}`);
  }
  const arcPosition = input.arcPosition ?? "top";
  const pin = PIN_BY_ARC[arcPosition];

  // CSS pins the mascot: window-local position is pure in the window size.
  const mascotLocalNow: LogicalPoint =
    pin === "bottom"
      ? { x: (input.window.width - m) / 2, y: input.window.height - m }
      : pin === "top"
        ? { x: (input.window.width - m) / 2, y: 0 }
        : pin === "right"
          ? { x: input.window.width - m, y: (input.window.height - m) / 2 }
          : { x: 0, y: (input.window.height - m) / 2 };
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
    const arcSpan = input.arcSpan ?? 180;
    const centre = CENTRE_BY_ARC[arcPosition];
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
    maxY = Math.max(maxY, r.y + r.height - mascotLocalNow.y);
  }

  // A union extending past the pin edge cannot be shown by the pinned
  // layout: the window grows away from the mascot, never through it.
  const pastPin =
    pin === "bottom"
      ? maxY - m
      : pin === "top"
        ? -minY
        : pin === "right"
          ? maxX - m
          : -minX;
  if (pastPin > EPS) {
    return {
      ok: false,
      reason: "union-extends-past-pin",
      overflowPastPin: pastPin,
    };
  }

  // Padding grows on the three non-pin edges (pin edge stays flush).
  const padLeft = pin === "left" ? 0 : input.menuPad;
  const padRight = pin === "right" ? 0 : input.menuPad;
  const padTop = pin === "top" ? 0 : input.menuPad;
  const padBottom = pin === "bottom" ? 0 : input.menuPad;
  const minXp = minX - padLeft;
  const maxXp = maxX + padRight;
  const minYp = minY - padTop;
  const maxYp = maxY + padBottom;

  // Pin-anchored containment constraints (MEGA-240 review fix, per pin):
  //   bottom pin: (W-m)/2 + minXp >= 0 → W >= m - 2*minXp (left covered)
  //               (W-m)/2 + maxXp <= W → W >= 2*maxXp - m   (right covered)
  //               (H-m)   + minYp >= 0 → H >= m - minYp     (top covered)
  //   top pin:    same W constraints; (m) + maxYp <= H → H >= m + maxYp.
  //   right pin:  (W-m)   + minXp >= 0 → W >= m - minXp     (left covered)
  //               (H-m)/2 + minYp >= 0 → H >= m - 2*minYp   (top covered)
  //               (H-m)/2 + maxYp <= H → H >= 2*maxYp - m   (bottom covered)
  //   left pin:   mirrored W; same H constraints as right pin.
  let width: number;
  let height: number;
  if (pin === "bottom") {
    width = Math.ceil(Math.max(m - 2 * minXp, 2 * maxXp - m));
    height = Math.ceil(m - minYp);
  } else if (pin === "top") {
    width = Math.ceil(Math.max(m - 2 * minXp, 2 * maxXp - m));
    height = Math.ceil(m + maxYp);
  } else if (pin === "right") {
    width = Math.ceil(m - minXp);
    height = Math.ceil(Math.max(m - 2 * minYp, 2 * maxYp - m));
  } else {
    width = Math.ceil(m + maxXp);
    height = Math.ceil(Math.max(m - 2 * minYp, 2 * maxYp - m));
  }
  // The mascot's window-local position is the CSS pin by construction.
  const pinLocal: LogicalPoint =
    pin === "bottom"
      ? { x: (width - m) / 2, y: height - m }
      : pin === "top"
        ? { x: (width - m) / 2, y: 0 }
        : pin === "right"
          ? { x: width - m, y: (height - m) / 2 }
          : { x: 0, y: (height - m) / 2 };

  // Ideal window position keeps the mascot's screen position exactly; a
  // work-area clamp moves the window (the mascot rides along and yields to
  // the edge like any OS window — never clipped: the pin edge is the
  // mascot's edge by construction).
  const idealX = g.x - pinLocal.x;
  const idealY = g.y - pinLocal.y;
  const cx = clampRange(idealX, width, input.workArea.x, input.workArea.width);
  const cy = clampRange(idealY, height, input.workArea.y, input.workArea.height);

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
    pin,
    window,
    windowPhysical: physicalRectOf(window, input.scale),
    mascotScreen,
    mascotScreenPhysical: physicalRectOf(mascotScreen, input.scale),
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
 * injects the real Tauri window (ready-made: `createTauriMascotFitWindow`).
 * Geometry MUST come from the client-area getters (`innerPosition`/
 * `innerSize`); `outerPosition` is read only to compensate the shadow offset
 * when writing the position (the runtime `setPosition` moves the OUTER
 * frame). On frameless shadowed windows the inner−outer delta is non-zero on
 * Windows and ~0 on X11 (tao `window_size_offsets`).
 */
export interface MascotFitWindowSurface {
  innerPosition(): Promise<PhysicalPoint>;
  outerPosition(): Promise<PhysicalPoint>;
  innerSize(): Promise<{ width: number; height: number }>;
  scaleFactor(): Promise<number>;
  /** Work area of the mascot's monitor, physical screen coords (e.g. the
   * orbitkit plugin's `mascot_monitor` → `workArea`). */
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
  arcPosition?: MascotArcPosition;
  arcSpan?: number;
}

export interface CreateMascotWindowFitOptions {
  window: MascotFitWindowSurface;
  config: MascotWindowFitConfig;
  /** Budget for unstable geometry reads before deferring (default 3). */
  readAttempts?: number;
  /** Budget for confirming a previously applied fit before deferring
   * (default 5; the window manager acknowledges resizes asynchronously). */
  confirmAttempts?: number;
}

export interface MascotWindowFitApplied {
  /** Client origin + size as READ BACK after the apply (physical px). */
  position: PhysicalPoint;
  size: { width: number; height: number };
  /** True when the window manager adjusted the request and the controller
   * re-fit from the applied geometry (convergence pass). */
  refit: boolean;
}

export type MascotWindowFitControllerResult =
  | (MascotWindowFitSuccess & { applied: MascotWindowFitApplied })
  | MascotWindowFitViolation
  | MascotWindowFitDeferred;

export interface MascotWindowFitController {
  /**
   * Fits the window to `state`'s content union (+ `extraRects`, window-local
   * logical coords in the CURRENT window). Defers (no setters called) while
   * a previous fit is unconfirmed or reads are unstable.
   */
  fit(
    state: MascotFitState,
    extraRects?: readonly LogicalRect[],
  ): Promise<MascotWindowFitControllerResult>;
}

const samePoint = (a: PhysicalPoint, b: PhysicalPoint) =>
  a.x === b.x && a.y === b.y;
const sameSize = (
  a: { width: number; height: number },
  b: { width: number; height: number },
) => a.width === b.width && a.height === b.height;

/**
 * Builds the per-state fit controller over an injected window surface.
 *
 * Ordering guarantees:
 *  1. A previously applied fit must be ACKed by the reads before a new fit
 *     computes from them; otherwise the fit DEFERS (`geometry-unconfirmed`)
 *     — an anchor is never computed from an unconfirmed pair.
 *  2. Geometry reads must agree twice in a row; otherwise the fit DEFERS
 *     (`geometry-unstable`) instead of applying a torn rect.
 *  3. The computed position is written as
 *     `target_client − (inner − outer)` — the runtime `setPosition` moves
 *     the OUTER frame, so the shadow offset must be compensated explicitly.
 *  4. After applying, the controller reads back the applied client geometry;
 *     if the window manager adjusted it, the fit recomputes FROM the applied
 *     rect (convergence pass) — the physical anchor stays self-consistent.
 */
export function createMascotWindowFit(
  options: CreateMascotWindowFitOptions,
): MascotWindowFitController {
  const readAttempts = options.readAttempts ?? 3;
  const confirmAttempts = options.confirmAttempts ?? 5;
  let pending: { pos: PhysicalPoint; size: { width: number; height: number } } | null =
    null;

  const readOnce = async () => {
    const [pos, outer, size, scale, work] = await Promise.all([
      options.window.innerPosition(),
      options.window.outerPosition(),
      options.window.innerSize(),
      options.window.scaleFactor(),
      options.window.workArea(),
    ]);
    return { pos, outer, size, scale, work };
  };

  return {
    async fit(state, extraRects) {
      // 1. Confirm the previously applied fit.
      if (pending) {
        let confirmed = false;
        for (let i = 0; i < confirmAttempts; i++) {
          const r = await readOnce();
          if (
            samePoint(r.pos, pending.pos) &&
            sameSize(r.size, pending.size)
          ) {
            confirmed = true;
            break;
          }
        }
        if (!confirmed) {
          return { ok: false, reason: "geometry-unconfirmed" };
        }
        pending = null;
      }

      // 2. Stable reads.
      let read = await readOnce();
      let stable = false;
      for (let i = 0; i < readAttempts; i++) {
        const next = await readOnce();
        if (samePoint(next.pos, read.pos) && sameSize(next.size, read.size)) {
          stable = true;
          break;
        }
        read = next;
      }
      if (!stable) {
        return { ok: false, reason: "geometry-unstable" };
      }

      // 3. Fit, apply with outer compensation, verify, converge.
      const clientOffset = (): PhysicalPoint => ({
        x: read.pos.x - read.outer.x,
        y: read.pos.y - read.outer.y,
      });
      const buildInput = (
        pos: PhysicalPoint,
        size: { width: number; height: number },
      ) => ({
        window: {
          x: pos.x / read.scale,
          y: pos.y / read.scale,
          width: size.width / read.scale,
          height: size.height / read.scale,
        },
        workArea: {
          x: read.work.x / read.scale,
          y: read.work.y / read.scale,
          width: read.work.width / read.scale,
          height: read.work.height / read.scale,
        },
        scale: read.scale,
        state,
        extraRects,
        ...options.config,
      });

      let result = mascotWindowFit(buildInput(read.pos, read.size));
      if (!result.ok) return result;

      let applied: MascotWindowFitApplied | null = null;
      let refit = false;
      for (let pass = 0; pass < 2; pass++) {
        const target = result.windowPhysical;
        const offset = clientOffset();
        const writePos = {
          x: target.x - offset.x,
          y: target.y - offset.y,
        };
        await options.window.setSize({
          width: target.width,
          height: target.height,
        });
        await options.window.setPosition(writePos);

        // Verify: read until the request is ACKed (client area == target),
        // a STABLE adjusted value appears (window manager clamped/rounded —
        // re-fit from that reality), or the budget burns out with reads
        // still changing (defer; never anchor on an unconfirmed pair).
        const requested = { pos: { x: target.x, y: target.y }, size: target };
        let observed = await readOnce();
        let acked =
          samePoint(observed.pos, requested.pos) &&
          sameSize(observed.size, requested.size);
        let adjusted: { pos: PhysicalPoint; size: { width: number; height: number } } | null =
          null;
        if (!acked) {
          for (let i = 1; i < confirmAttempts; i++) {
            const r = await readOnce();
            if (
              samePoint(r.pos, requested.pos) &&
              sameSize(r.size, requested.size)
            ) {
              observed = r;
              acked = true;
              break;
            }
            if (samePoint(r.pos, observed.pos) && sameSize(r.size, observed.size)) {
              observed = r; // stable non-requested: real adjustment
              adjusted = r;
              break;
            }
            observed = r; // still changing
          }
          if (!acked && !adjusted) {
            // Reads kept changing across the whole budget: no trustworthy
            // geometry — defer, nothing is anchored.
            pending = { pos: observed.pos, size: observed.size };
            return { ok: false, reason: "geometry-unconfirmed" };
          }
        }
        applied = { position: observed.pos, size: observed.size, refit };
        pending = { pos: observed.pos, size: observed.size };
        if (acked) break;
        // Window manager adjusted the request: re-fit FROM the applied
        // geometry so the physical anchor stays self-consistent.
        read = observed;
        result = mascotWindowFit(buildInput(observed.pos, observed.size));
        if (!result.ok) return result;
        refit = true;
      }
      if (!applied) {
        // Unreachable (loop always applies at least once); kept for type
        // soundness.
        return { ok: false, reason: "geometry-unstable" };
      }
      return { ...result, applied };
    },
  };
}
