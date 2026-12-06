/**
 * MEGA-245 C1/C2: reusable per-state mascot window fit model — the proven
 * MEGA-240 starter model (examples/starter/src/lib/windowFit.ts) published as
 * a library API, generalized to the four K7 arc-anchor sides.
 *
 * Coordinates: ALL PHYSICAL (device) px, integer-precision (K11: config
 * sizes are logical and are converted to device px once with outward
 * rounding; window geometry from Tauri `inner*` getters is already device
 * px). The model rounds the fitted window size so that every centred pin
 * lands on an exact device pixel:
 *   bottom/top pins:  `W ≡ M_r (mod 2)`  (W grows to keep the parity)
 *   left/right pins:  `H ≡ M_r (mod 2)`
 * (`M_r = round(mascot * scale)`). Thanks to the parity + integer math the
 * mascot's device anchor is preserved EXACTLY across state changes — the
 * first fit may snap the anchor by up to 0.5 device px when it normalizes a
 * window whose current pin is off-pixel (e.g. an odd-sized host window);
 * every later fit keeps the anchor bit-exact (regression-tested).
 *
 * Contract (the invariants hosts need):
 *  (a) the mascot's SCREEN rect is identical before and after a fit — with
 *      the union clamp the mascot does not move at work-area edges at all:
 *      transparent window margins may extend past the screen, and only when
 *      the VISIBLE content union itself would be cut does the position
 *      shift by that minimal overflow (`clamped: true`); the controller
 *      keeps the INTENT anchor in that case and the next fit restores the
 *      mascot to it (close returns the mascot to where it was opened);
 *  (b) the state union of the VISIBLE content is fully contained in the
 *      fitted window (overflow <= 0 per side).
 *
 * How it holds them — and what hosts must mirror in CSS:
 *  - The mascot is PINNED inside the window so its window-local position is
 *    a pure function of the window size; the pin side follows the arc side
 *    so the window always grows AWAY from the mascot:
 *      arc `top`    → mascot pinned bottom-centre (`left:50%; bottom:0`)
 *      arc `bottom` → mascot pinned top-centre    (`left:50%; top:0`)
 *      arc `left`   → mascot pinned right-centre   (`right:0; top:50%`)
 *      arc `right`  → mascot pinned left-centre    (`left:0; top:50%`)
 *  - The model NEVER reads the DOM: the content union is computed
 *    deterministically from the config (mascot box, K7 arc anchor +
 *    radius + itemSize, declared transient rects). Measuring a DOM union
 *    and then resizing has no fixed point — the union moves with the resize
 *    it caused (see the anti-pattern regression test).
 *  - Padding grows on the three non-pin edges only; the pin edge stays
 *    flush with the mascot. A state union that extends PAST the pin edge
 *    cannot be shown by the pinned layout at all — the fit refuses it
 *    (`union-extends-past-pin`) instead of returning a clipping window.
 *
 * Geometry source (Windows): window/work-area inputs are CLIENT-area device
 * px (Tauri `innerPosition()`/`innerSize()`), never the outer frame — on
 * frameless shadowed windows tao offsets the outer frame (tao 0.38
 * `set_inner_size` → `window_size_offsets`; Windows ≠ 0, X11 ≈ 0), while the
 * runtime `setPosition` writes the OUTER frame. The controller compensates
 * `outer = target_client − (inner − outer)` explicitly; hand-rolled callers
 * must do the same or use the ready `createTauriMascotFitWindow` adapter.
 *
 * The pure model never imports `@tauri-apps/api`; the Tauri `Window` surface
 * is injected (same pattern as `RoamWindow`/`ParkWindow`). The ready-made
 * Tauri adapter lives in `mascotWindowFitTauri.ts`.
 */

import { resolveMenuOrigin, type AnchorRect } from "./geometry.js";
import type { PhysicalPoint, PhysicalRect } from "./windowFit.js";

/** Content state whose union the window must cover. */
export type MascotFitState = "open" | "collapsed";

/** K7 arc-anchor side; also selects the mascot pin (see module header). */
export type MascotArcPosition = NonNullable<AnchorRect["position"]>;

export interface MascotWindowFitInput {
  /** Current mascot window CLIENT rect, physical screen px. */
  window: PhysicalRect;
  /** Work area of the mascot's monitor, physical screen px. */
  workArea: PhysicalRect;
  /** Monitor scale factor (device px = logical px * scale). */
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
  /** Additional VISIBLE content rects (speech bubble, badge) in CURRENT
   * window-local DEVICE px. Unioned into both states so transient content
   * is never clipped. Must not extend past the pin edge — the pinned layout
   * cannot show it (the fit refuses such input).
   */
  extraRects?: readonly PhysicalRect[];
  /**
   * INTENT anchor: device screen px of the mascot's top-left the fit should
   * restore/hold. When present, the window is positioned so the mascot
   * lands exactly here (subject to the work-area clamp — a clamped fit
   * reports `clamped: true` and the controller keeps this intent for the
   * next fit). Omitted → the current rendered position is preserved.
   */
  anchor?: PhysicalPoint;
}

export interface MascotWindowFitSuccess {
  ok: true;
  state: MascotFitState;
  /** Mascot pin derived from `arcPosition`. */
  pin: MascotPin;
  /** Fitted window CLIENT rect, physical screen px. */
  window: PhysicalRect;
  /** Mascot screen rect after the fit, physical screen px. */
  mascotScreen: PhysicalRect;
  /** Mascot top-left inside `window` — the device-px CSS pin itself. */
  pinLocal: PhysicalPoint;
  /** Content union in the RETURNED window's local device px. */
  contentUnion: PhysicalRect;
  /** Clipping per side, device px: window minus union on left/top, union
   * minus window on right/bottom. <= 0 when contained (negative = margin). */
  overflow: { left: number; top: number; right: number; bottom: number };
  /** True when the VISIBLE content union did not fit the work area and the
   * window position was shifted minimally (the mascot moves only by the
   * visible overflow, never by transparent margins). */
  clamped: boolean;
  /** Round-trip sizes: logical window size the view should set in CSS. */
  windowLogical: { width: number; height: number };
}

export interface MascotWindowFitViolation {
  ok: false;
  /** The state union extends past the pin edge; the pinned layout cannot
   * show it (grow the window away from the mascot instead — pick the
   * `arcPosition` whose pin side matches where the menu must open). */
  reason: "union-extends-past-pin";
  /** How far past the pin edge, device px (> 0). */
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

/** Tolerance for float angle math (device px after conversion). */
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

const CARDINALS = [0, 90, 180, 270];

/**
 * Extreme disc-centre offsets (cos/sin * radius) over the arc, LOGICAL px.
 * Extremes of cos/sin over a circular arc sit at the arc endpoints or at the
 * cardinal angles — checking those candidates is exact, no sampling.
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
 * inside `input.window` (integer device math + size parity — see module
 * header). The caller must keep layout and window in sync (the controller
 * samples reads, ACKs its own writes and refits from APPLIED geometry — see
 * `createMascotWindowFit`). Pure per-call; `pinLocal`/`contentUnion`
 * describe the RETURNED rect and are valid until the next fit.
 */
export function mascotWindowFit(
  input: MascotWindowFitInput,
): MascotWindowFitResult {
  const scale = input.scale;
  if (!Number.isFinite(scale) || scale <= 0) {
    throw new RangeError(`mascotWindowFit: invalid scale ${scale}`);
  }
  const arcPosition = input.arcPosition ?? "top";
  const pin = PIN_BY_ARC[arcPosition];
  // Rendered mascot box in device px, rounded once — every derived quantity
  // stays an integer.
  const M = Math.round(input.mascot * scale);
  const half = Math.round((input.itemSize * scale) / 2);
  const padDevice = Math.ceil(input.menuPad * scale);
  const headGapDevice = Math.ceil(input.headGap * scale);

  // Current mascot pin (device px) — exact for on-parity windows, fractional
  // for a host window the model will normalize with its first write.
  const mascotLocalNow: PhysicalPoint = {
    x:
      pin === "left"
        ? 0
        : pin === "right"
          ? input.window.width - M
          : (input.window.width - M) / 2,
    y:
      pin === "top"
        ? 0
        : pin === "bottom"
          ? input.window.height - M
          : (input.window.height - M) / 2,
  };
  // Mascot top-left in device screen coords, right now.
  const g: PhysicalPoint = {
    x: input.window.x + mascotLocalNow.x,
    y: input.window.y + mascotLocalNow.y,
  };

  // Content union bounds relative to the mascot's CURRENT top-left, device
  // px (logical extents converted outwards so containment survives the
  // conversion).
  let minX = 0;
  let maxX = M;
  let minY = 0;
  let maxY = M;

  if (input.state === "open") {
    const arcSpan = input.arcSpan ?? 180;
    const centre = CENTRE_BY_ARC[arcPosition];
    // K7 arc origin, mascot-local (mascot anchor rect at (0,0,M,M)).
    const origin = resolveMenuOrigin(
      { x: 0, y: 0, width: M, height: M, position: arcPosition },
      headGapDevice,
    );
    const offsets = arcExtremeOffsets(centre, arcSpan, input.radius);
    const offXMin = Math.floor(offsets.minX * scale) - half;
    const offXMax = Math.ceil(offsets.maxX * scale) + half;
    const offYMin = Math.floor(offsets.minY * scale) - half;
    const offYMax = Math.ceil(offsets.maxY * scale) + half;
    minX = Math.min(minX, origin.x + offXMin);
    maxX = Math.max(maxX, origin.x + offXMax);
    minY = Math.min(minY, origin.y + offYMin);
    maxY = Math.max(maxY, origin.y + offYMax);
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
      ? maxY - M
      : pin === "top"
        ? -minY
        : pin === "right"
          ? maxX - M
          : -minX;
  if (pastPin > EPS) {
    return {
      ok: false,
      reason: "union-extends-past-pin",
      overflowPastPin: pastPin,
    };
  }

  // Padding grows on the three non-pin edges (pin edge stays flush).
  const padLeft = pin === "left" ? 0 : padDevice;
  const padRight = pin === "right" ? 0 : padDevice;
  const padTop = pin === "top" ? 0 : padDevice;
  const padBottom = pin === "bottom" ? 0 : padDevice;
  const minXp = minX - padLeft;
  const maxXp = maxX + padRight;
  const minYp = minY - padTop;
  const maxYp = maxY + padBottom;

  // Pin-anchored containment constraints (MEGA-240 review fix, per pin):
  //   bottom pin: (W-M)/2 + minXp >= 0 → W >= M - 2*minXp  (left covered)
  //               (W-M)/2 + maxXp <= W → W >= 2*maxXp - M   (right covered)
  //               (H-M)   + minYp >= 0 → H >= M - minYp     (top covered)
  //   top pin:    same W constraints; (M) + maxYp <= H → H >= M + maxYp.
  //   right pin:  (W-M)   + minXp >= 0 → W >= M - minXp     (left covered)
  //               (H-M)/2 + minYp >= 0 → H >= M - 2*minYp   (top covered)
  //               (H-M)/2 + maxYp <= H → H >= 2*maxYp - M   (bottom covered)
  //   left pin:   mirrored W; same H constraints as right pin.
  let width: number;
  let height: number;
  if (pin === "bottom") {
    width = Math.ceil(Math.max(M - 2 * minXp, 2 * maxXp - M));
    height = Math.ceil(M - minYp);
  } else if (pin === "top") {
    width = Math.ceil(Math.max(M - 2 * minXp, 2 * maxXp - M));
    height = Math.ceil(M + maxYp);
  } else if (pin === "right") {
    width = Math.ceil(M - minXp);
    height = Math.ceil(Math.max(M - 2 * minYp, 2 * maxYp - M));
  } else {
    width = Math.ceil(M + maxXp);
    height = Math.ceil(Math.max(M - 2 * minYp, 2 * maxYp - M));
  }
  // Device-pixel parity: a centred pin must land on an exact device pixel,
  // so (size − M) must be even on the centred axis; grow by 1 px (never
  // shrink — containment is preserved) to fix the parity.
  if (pin === "bottom" || pin === "top") {
    if ((width - M) % 2 !== 0) width += 1;
  } else {
    if ((height - M) % 2 !== 0) height += 1;
  }
  // The mascot's window-local position is the CSS pin by construction.
  const pinLocal: PhysicalPoint =
    pin === "bottom"
      ? { x: (width - M) / 2, y: height - M }
      : pin === "top"
        ? { x: (width - M) / 2, y: 0 }
        : pin === "right"
          ? { x: width - M, y: (height - M) / 2 }
          : { x: 0, y: (height - M) / 2 };

  // Ideal window position keeps the mascot's screen position exactly. With
  // an explicit `anchor` the fit aims at the INTENT position (restoration
  // after a content clamp); without one it keeps the CURRENT rendered
  // position. The first fit may round the write by <= 0.5 device px when it
  // normalizes an off-parity host window.
  //
  // Work-area clamp applies to the VISIBLE CONTENT UNION, not to the whole
  // window rect: transparent padding may extend past the screen edge (the OS
  // allows it, nothing is rendered there), so the mascot never moves merely
  // because the window grew. Only when the union itself would be cut does
  // the position shift minimally — reported via `clamped: true`.
  const aim: PhysicalPoint = input.anchor ?? g;
  const idealX = aim.x - pinLocal.x;
  const idealY = aim.y - pinLocal.y;
  // Round the ideal position once (first-fit normalization of an
  // off-parity/fractional host window, <= 0.5 device px), then clamp the
  // VISIBLE content union (unpadded extents — transparent padding may
  // extend past the screen) from the ROUNDED base so containment of what
  // the user actually sees stays exact.
  const baseX = Math.round(idealX);
  const baseY = Math.round(idealY);
  const visW = maxX - minX;
  const visH = maxY - minY;
  const visX = baseX + pinLocal.x + minX;
  const visY = baseY + pinLocal.y + minY;
  // Integer-safe containment shift: fractional union extents (odd mascot
  // sizes at fractional scales put fractional edges on odd pin geometry)
  // must still produce an INTEGER native position, so the shift rounds in
  // the containment direction (left/top overflow ceils up, right/bottom
  // overflow floors down — the visible content ends up fully inside).
  const workRight = input.workArea.x + input.workArea.width;
  const workBottom = input.workArea.y + input.workArea.height;
  let sx = 0;
  if (visX < input.workArea.x) {
    sx = Math.ceil(input.workArea.x - visX);
  } else if (visX + visW > workRight) {
    sx = Math.floor(workRight - (visX + visW));
  }
  let sy = 0;
  if (visY < input.workArea.y) {
    sy = Math.ceil(input.workArea.y - visY);
  } else if (visY + visH > workBottom) {
    sy = Math.floor(workBottom - (visY + visH));
  }
  const cx = baseX + sx;
  const cy = baseY + sy;
  const clamped = sx !== 0 || sy !== 0;

  const window: PhysicalRect = { x: cx, y: cy, width, height };
  const mascotScreen: PhysicalRect = {
    x: cx + pinLocal.x,
    y: cy + pinLocal.y,
    width: M,
    height: M,
  };
  const contentUnion: PhysicalRect = {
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
    mascotScreen,
    pinLocal,
    contentUnion,
    overflow: {
      left: window.x - contentUnion.x,
      top: window.y - contentUnion.y,
      right: contentUnion.x + contentUnion.width - (window.x + width),
      bottom: contentUnion.y + contentUnion.height - (window.y + height),
    },
    clamped,
    windowLogical: {
      width: width / scale,
      height: height / scale,
    },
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
  /** Work area of the mascot's monitor, physical screen px (e.g. the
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
  /** Budget for confirming a write before deferring (default 5; the window
   * manager acknowledges resizes asynchronously). */
  confirmAttempts?: number;
}

/** The client-area pair this controller expects to see once its write is
 * ACKed (device px), plus the anchor bookkeeping the operation must
 * complete on ACK — identical for immediate and delayed ACKs. */
interface PendingWrite {
  pos: PhysicalPoint;
  size: { width: number; height: number };
  intentAfter: PhysicalPoint;
  expectedAfter: PhysicalPoint;
}

export interface MascotWindowFitApplied {
  /** Client origin + size as WRITTEN and ACKed by the reads (device px). */
  position: PhysicalPoint;
  size: { width: number; height: number };
}

export type MascotWindowFitControllerResult =
  | (MascotWindowFitSuccess & { applied: MascotWindowFitApplied })
  | MascotWindowFitViolation
  | MascotWindowFitDeferred;

export interface MascotWindowFitController {
  /**
   * Fits the window to `state`'s content union (+ `extraRects`, window-local
   * device px in the CURRENT window). Defers (no success, bounded writes)
   * while a previous write is unconfirmed or reads are unstable; accepts
   * external drag/DPI changes by refitting from the observed base.
   */
  fit(
    state: MascotFitState,
    extraRects?: readonly PhysicalRect[],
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
 * Write lifecycle (bounded, honest):
 *  1. If a previous write is still unconfirmed, the reads must show it
 *     (ACK); otherwise the fit DEFERS and the expected target STAYS pending
 *     — the original target is kept until it is confirmed, so a delayed
 *     move/size application is picked up by the next fit (no rebase on
 *     repeated non-ACK reads: a repeated stale/torn pair is not an
 *     application proof and never invents a shadow offset).
 *  2. Geometry reads must agree twice in a row; otherwise DEFER
 *     (`geometry-unstable`).
 *  3. Anchor memory with external-change detection: the controller keeps
 *     `intent` (restoration target) and `expected` (where the mascot should
 *     be per the last accepted fit). Current reality != `expected` → an
 *     external drag/DPI event moved the window between fits → both are
 *     rebased to reality BEFORE fitting (drags are never rolled back).
 *  4. Fit → ONE write pair (`setSize` then `setPosition`, client→outer
 *     shadow offset compensated) → verify: the reads must reach the
 *     requested pair within the budget. ACK → success (applied == requested,
 *     verified). Anything else → DEFER (`geometry-unconfirmed`); a success
 *     is only ever returned for a VERIFIED write.
 *  5. Anchor restoration: when the fit's VISIBLE content union did not fit
 *     the work area (`clamped: true`), the intent stays at the pre-clamp
 *     anchor and the next fit restores the mascot to it — close returns the
 *     mascot to where it was opened even in that rare case (captain
 *     checklist item 2). With the union-clamp policy the mascot itself no
 *     longer moves at work-area edges: transparent margins may extend past
 *     the screen, only the visible content is kept inside.
 */
export function createMascotWindowFit(
  options: CreateMascotWindowFitOptions,
): MascotWindowFitController {
  const readAttempts = options.readAttempts ?? 3;
  const confirmAttempts = options.confirmAttempts ?? 5;
  let pending: PendingWrite | null = null;
  // Anchor memory: `intent` = restoration target; `expected` = where the
  // mascot should be per the last accepted fit (reality). Both device px.
  let intent: PhysicalPoint | null = null;
  let expected: PhysicalPoint | null = null;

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
      // 1. Confirm our own previous write, if it is still pending. The
      // original target stays pending until the reads show it — a delayed
      // move/size application is picked up here (never rebased away).
      if (pending) {
        let confirmed = false;
        for (let i = 0; i < confirmAttempts; i++) {
          const r = await readOnce();
          if (samePoint(r.pos, pending.pos) && sameSize(r.size, pending.size)) {
            confirmed = true;
            break;
          }
        }
        if (!confirmed) {
          return { ok: false, reason: "geometry-unconfirmed" };
        }
        // Delayed ACK: complete the SAME operation's bookkeeping as an
        // immediate ACK would — otherwise the clamped transition lands in
        // the external-change check below and clobbers the intent.
        intent = { ...pending.intentAfter };
        expected = { ...pending.expectedAfter };
        pending = null; // ACKed: the operation is complete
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

      // 3. External-change detection BEFORE writing: if reality moved away
      // from what we last accepted, a drag/DPI event happened between fits.
      // Rebase the anchor to reality — user drags are never rolled back.
      const config = options.config;
      const arcPosition = config.arcPosition ?? "top";
      const pin: MascotPin = PIN_BY_ARC[arcPosition];
      const M = Math.round(config.mascot * read.scale);
      const current: PhysicalPoint = {
        x:
          pin === "left"
            ? read.pos.x
            : pin === "right"
              ? read.pos.x + read.size.width - M
              : read.pos.x + (read.size.width - M) / 2,
        y:
          pin === "top"
            ? read.pos.y
            : pin === "bottom"
              ? read.pos.y + read.size.height - M
              : read.pos.y + (read.size.height - M) / 2,
      };
      if (expected === null || intent === null) {
        // First fit adopts the current position (initial normalization).
        intent = { ...current };
        expected = { ...current };
      } else if (!samePoint(current, expected)) {
        intent = { ...current };
        expected = { ...current };
      }

      // 4. Fit (physical-native, aiming at the intent anchor) → ONE write
      // pair → verify.
      const result = mascotWindowFit({
        window: { x: read.pos.x, y: read.pos.y, width: read.size.width, height: read.size.height },
        workArea: read.work,
        scale: read.scale,
        state,
        extraRects,
        anchor: { ...intent },
        ...config,
      });
      if (!result.ok) return result;

      const target = result.window;
      const offset = { x: read.pos.x - read.outer.x, y: read.pos.y - read.outer.y };
      await options.window.setSize({
        width: target.width,
        height: target.height,
      });
      await options.window.setPosition({
        x: target.x - offset.x,
        y: target.y - offset.y,
      });
      // Pending tracks the expected CLIENT pair (the reads are client
      // area); the OUTER write is target − shadow offset. It also carries
      // the operation's anchor bookkeeping so a DELAYED ACK completes the
      // same operation as an immediate one (review finding: the delayed
      // path used to skip the expected/intent update and misread the
      // clamped transition as an external drag).
      const intentAfter = result.clamped
        ? { x: intent.x, y: intent.y } // yielded: keep the restoration target
        : { x: result.mascotScreen.x, y: result.mascotScreen.y };
      const operation: PendingWrite = {
        pos: { x: target.x, y: target.y },
        size: target,
        intentAfter,
        expectedAfter: { x: result.mascotScreen.x, y: result.mascotScreen.y },
      };
      pending = operation;

      // 5. Verify: reads must reach the requested pair within the budget.
      // Anything else defers — a success is only returned for a VERIFIED
      // write, and the unconfirmed target (with its bookkeeping) stays
      // pending for the next fit.
      let acked = false;
      for (let i = 0; i < confirmAttempts; i++) {
        const r = await readOnce();
        if (samePoint(r.pos, pending.pos) && sameSize(r.size, pending.size)) {
          acked = true;
          break;
        }
      }
      if (!acked) {
        return { ok: false, reason: "geometry-unconfirmed" };
      }
      // ACK (immediate or delayed): complete THIS operation's bookkeeping.
      pending = null;
      intent = { ...operation.intentAfter };
      expected = { ...operation.expectedAfter };
      return {
        ...result,
        applied: {
          position: { x: target.x, y: target.y },
          size: { width: target.width, height: target.height },
        },
      };
    },
  };
}
