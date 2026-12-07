/**
 * MEGA-245 C1/C2: reusable per-state mascot window fit model — the proven
 * MEGA-240 starter model (examples/starter/src/lib/windowFit.ts) published as
 * a library API, generalized to the four K7 arc-anchor sides with ADAPTIVE
 * side selection (captain decision 2026-12-07: original C2(a)+(b) hold
 * without exceptions).
 *
 * Contract (the invariants hosts need):
 *  (a) the mascot's SCREEN rect is identical before and after EVERY fit —
 *      including at screen edges and after drags. No clamp shift, no
 *      clipping exception: the window is placed at `anchor − pinLocal`
 *      unclamped, and its transparent margins may extend past the screen
 *      edge (nothing renders there). The first fit may snap the anchor by
 *      up to 0.5 device px when it normalizes an off-parity host window;
 *      every later fit keeps the anchor bit-exact.
 *  (b) the state union of the VISIBLE content is fully contained in the
 *      fitted window (overflow ≤ 0 per side).
 *
 * Menu placement at an immovable mascot (adaptive arc side): the model
 * evaluates the K7 arc sides in priority order — the configured side first,
 * then the remaining sides in a stable order — and picks the FIRST side
 * whose visible union fits entirely inside the monitor work area. The
 * chosen side is returned as `arcPosition`; the host mirrors the CSS pin
 * accordingly (pin side follows the arc side, see below). If no side fits
 * on-screen (mascot parked in a corner smaller than every arc), the
 * configured side is kept: the mascot still never moves and the union is
 * still fully inside the window (C2(b)); the menu itself may then be cut by
 * the SCREEN edge — the user chose that spot, and the contract is window
 * containment, not screen containment.
 *
 * Pin side follows the arc side:
 *   arc `top`    → mascot pinned bottom-centre (`left:50%; bottom:0`)
 *   arc `bottom` → mascot pinned top-centre    (`left:50%; top:0`)
 *   arc `left`   → mascot pinned right-centre   (`right:0; top:50%`)
 *   arc `right`  → mascot pinned left-centre    (`left:0; top:50%`)
 * The window always grows AWAY from the mascot. A union extending past the
 * pin edge cannot be shown by that pin's layout — such sides are skipped by
 * the adaptive search; if every side is refused the fit fails with
 * `union-extends-past-pin` (all-sides-refused is a config error).
 *
 * Coordinates: ALL PHYSICAL (device) px, integer-precision (K11: config
 * sizes are logical and convert once with outward rounding; window geometry
 * from Tauri `inner*` getters is already device px). The fitted window size
 * keeps device-px parity on the centred axis (`W ≡ M_r (mod 2)` for
 * bottom/top pins, `H ≡ M_r (mod 2)` for left/right pins), so every centred
 * pin lands on an exact device pixel and the anchor arithmetic stays
 * integral end to end — native `PhysicalSize`/`PhysicalPosition` writes are
 * always whole.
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
  /** Work area of the mascot's monitor, physical screen px. Used only to
   * score the adaptive arc candidates; the window itself is never clamped
   * into it (transparent margins may extend past the screen). */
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
  /** PREFERRED K7 arc-anchor side; default `"top"`. With adaptive side
   * selection (default on) the model picks the first side — preferred
   * side first — whose visible union fits the work area. */
  arcPosition?: MascotArcPosition;
  /** Arc span in degrees, centred on the candidate side; default 180. */
  arcSpan?: number;
  /** Disable adaptive side selection: only `arcPosition` is considered
   * (and a side refused by its pin layout fails the fit). */
  adaptiveArc?: false;
  /**
   * Additional VISIBLE content rects (speech bubble, badge) in CURRENT
   * window-local DEVICE px. Unioned into both states so transient content
   * is never clipped. Must not extend past the pin edge — the pinned layout
   * cannot show it (sides that cannot show it are skipped by the adaptive
   * search). Normalized against the CURRENT layout via `currentPin`.
   */
  extraRects?: readonly PhysicalRect[];
  /**
   * Pin of the CURRENT window layout — where the mascot actually sits in
   * the window the reads describe. After an adaptive flip the current
   * layout's pin differs from the configured side's pin, and window-local
   * extra rects must be normalized against the real layout, not the
   * preference. Omitted → the configured side's pin is assumed (windows
   * sized by the plugin's fixed-size path or a first fit).
   */
  currentPin?: MascotPin;
  /**
   * INTENT anchor: device screen px of the mascot's top-left the fit should
   * hold. Omitted → the current rendered position is preserved. The mascot
   * NEVER moves: this anchor is held exactly (first-fit normalization may
   * snap it by up to 0.5 device px on an off-parity host window).
   */
  anchor?: PhysicalPoint;
}

export interface MascotWindowFitSuccess {
  ok: true;
  state: MascotFitState;
  /** The arc side chosen for this fit (adaptive selection may differ from
   * the configured preference near screen edges). */
  arcPosition: MascotArcPosition;
  /** Mascot pin derived from the chosen arc side. */
  pin: MascotPin;
  /** Fitted window CLIENT rect, physical screen px. May extend past the
   * work area where only transparent padding sits off-screen. */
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
  /** Round-trip sizes: logical window size the view should set in CSS. */
  windowLogical: { width: number; height: number };
}

export interface MascotWindowFitViolation {
  ok: false;
  /** Every candidate arc side's pin layout refuses the union (it extends
   * past that pin edge). This is a config error: the requested menu cannot
   * be shown by any pinned layout. */
  reason: "union-extends-past-pin";
  /** How far past the pin edge, device px (> 0), for the preferred side. */
  overflowPastPin: number;
}

/** No arc side shows the visible menu uncut on-screen at this anchor, and
 * the contract forbids both mascot movement and clipping — the placement
 * is impossible. Nothing was written; the host decides what to do. */
export interface MascotWindowFitPlacementImpossible {
  ok: false;
  reason: "placement-impossible";
  /** The arc side the fallback kept. */
  arcPosition: MascotArcPosition;
  /** Visible-union overflow past the work area per side, device px
   * (> 0 where the menu would be cut by the screen edge). */
  visibleOffScreen: { left: number; top: number; right: number; bottom: number };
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
  | MascotWindowFitViolation
  | MascotWindowFitPlacementImpossible;

/** Which window edge the mascot sits flush with (from the arc side). */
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

const ALL_SIDES: MascotArcPosition[] = ["top", "bottom", "left", "right"];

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

interface SideLayout {
  side: MascotArcPosition;
  pin: MascotPin;
  /** Union extents relative to the mascot's CURRENT top-left, device px. */
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  width: number;
  height: number;
  pinLocal: PhysicalPoint;
  refused: boolean;
  overflowPastPin: number;
  /** True when the visible union fits inside the work area. */
  visFits: boolean;
}

/**
 * Computes the window rect that fits the requested content-state union,
 * holding the mascot's screen position exactly (adaptive arc side per the
 * module header). The caller must keep layout and window in sync (the
 * controller samples reads and ACKs its own writes — see
 * `createMascotWindowFit`). Pure per-call; `pinLocal`/`contentUnion`/
 * `arcPosition` describe the RETURNED rect and are valid until the next fit.
 */
export function mascotWindowFit(
  input: MascotWindowFitInput,
): MascotWindowFitResult {
  const scale = input.scale;
  if (!Number.isFinite(scale) || scale <= 0) {
    throw new RangeError(`mascotWindowFit: invalid scale ${scale}`);
  }
  const configured = input.arcPosition ?? "top";
  // Pin of the CURRENT layout (see `currentPin`): the window the reads
  // describe may have been laid out by an adaptive flip, not by the
  // configured preference.
  const currentLayoutPin: MascotPin = input.currentPin ?? PIN_BY_ARC[configured];
  // Rendered mascot box in device px, rounded once — every derived quantity
  // stays an integer.
  const M = Math.round(input.mascot * scale);
  const half = Math.round((input.itemSize * scale) / 2);
  const padDevice = Math.ceil(input.menuPad * scale);
  const headGapDevice = Math.ceil(input.headGap * scale);

  // Current mascot position in the window (device px), per the CURRENT
  // layout's pin — exact for on-parity windows, fractional for a host
  // window the model will normalize with its first write.
  const mascotLocalNow: PhysicalPoint = {
    x:
      currentLayoutPin === "left"
        ? 0
        : currentLayoutPin === "right"
          ? input.window.width - M
          : (input.window.width - M) / 2,
    y:
      currentLayoutPin === "top"
        ? 0
        : currentLayoutPin === "bottom"
          ? input.window.height - M
          : (input.window.height - M) / 2,
  };
  // Mascot top-left in device screen coords, right now.
  const g: PhysicalPoint = {
    x: input.window.x + mascotLocalNow.x,
    y: input.window.y + mascotLocalNow.y,
  };
  const aim: PhysicalPoint = input.anchor ?? g;

  // Candidate sides, preferred first, stable order, no duplicates.
  const adaptive = input.adaptiveArc !== false;
  const sides: MascotArcPosition[] = adaptive
    ? [configured, ...ALL_SIDES.filter((s) => s !== configured)]
    : [configured];

  const work = input.workArea;
  const workRight = work.x + work.width;
  const workBottom = work.y + work.height;

  // Candidate evaluation: the preferred side is tried first; the first
  // non-refused side is kept as the fallback, and the first side whose
  // visible union fits the work area wins immediately.
  let chosen: SideLayout | null = null;
  let configuredLayout: SideLayout | null = null;

  for (const side of sides) {
    const sidePin = PIN_BY_ARC[side];
    // Union extents relative to the mascot's CURRENT top-left, device px
    // (logical extents converted outwards so containment survives).
    let minX = 0;
    let maxX = M;
    let minY = 0;
    let maxY = M;
    let refused = false;
    let overflowPastPin = 0;

    if (input.state === "open") {
      const arcSpan = input.arcSpan ?? 180;
      const centre = CENTRE_BY_ARC[side];
      // K7 arc origin, mascot-local (mascot anchor rect at (0,0,M,M)).
      const origin = resolveMenuOrigin(
        { x: 0, y: 0, width: M, height: M, position: side },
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

    // A union extending past the pin edge cannot be shown by this side's
    // pinned layout: the window grows away from the mascot, never through
    // it. The adaptive search simply skips such sides.
    const pastPin =
      sidePin === "bottom"
        ? maxY - M
        : sidePin === "top"
          ? -minY
          : sidePin === "right"
            ? maxX - M
            : -minX;
    if (pastPin > EPS) {
      refused = true;
      overflowPastPin = pastPin;
    }

    // Padding grows on the three non-pin edges (pin edge stays flush).
    const padLeft = sidePin === "left" ? 0 : padDevice;
    const padRight = sidePin === "right" ? 0 : padDevice;
    const padTop = sidePin === "top" ? 0 : padDevice;
    const padBottom = sidePin === "bottom" ? 0 : padDevice;
    const minXp = minX - padLeft;
    const maxXp = maxX + padRight;
    const minYp = minY - padTop;
    const maxYp = maxY + padBottom;

    // Pin-anchored containment constraints (MEGA-240 review fix, per pin):
    //   bottom pin: W >= M - 2*minXp; W >= 2*maxXp - M; H >= M - minYp
    //   top pin:    same W constraints;              H >= M + maxYp
    //   right pin:  W >= M - minXp; H >= M - 2*minYp; H >= 2*maxYp - M
    //   left pin:   W >= M + maxXp; same H constraints as right pin.
    let width: number;
    let height: number;
    if (sidePin === "bottom") {
      width = Math.ceil(Math.max(M - 2 * minXp, 2 * maxXp - M));
      height = Math.ceil(M - minYp);
    } else if (sidePin === "top") {
      width = Math.ceil(Math.max(M - 2 * minXp, 2 * maxXp - M));
      height = Math.ceil(M + maxYp);
    } else if (sidePin === "right") {
      width = Math.ceil(M - minXp);
      height = Math.ceil(Math.max(M - 2 * minYp, 2 * maxYp - M));
    } else {
      width = Math.ceil(M + maxXp);
      height = Math.ceil(Math.max(M - 2 * minYp, 2 * maxYp - M));
    }
    // Device-pixel parity: a centred pin must land on an exact device
    // pixel, so (size − M) must be even on the centred axis; grow by 1 px
    // (never shrink — containment is preserved) to fix the parity.
    if (sidePin === "bottom" || sidePin === "top") {
      if ((width - M) % 2 !== 0) width += 1;
    } else {
      if ((height - M) % 2 !== 0) height += 1;
    }
    // The mascot's window-local position is the CSS pin by construction.
    const pinLocal: PhysicalPoint =
      sidePin === "bottom"
        ? { x: (width - M) / 2, y: height - M }
        : sidePin === "top"
          ? { x: (width - M) / 2, y: 0 }
          : sidePin === "right"
            ? { x: width - M, y: (height - M) / 2 }
            : { x: 0, y: (height - M) / 2 };

    // The window sits at aim − pinLocal, UNCLAMPED: the mascot holds its
    // anchor exactly, and transparent margins may extend past the screen.
    const idealX = aim.x - pinLocal.x;
    const idealY = aim.y - pinLocal.y;
    const cx = Math.round(idealX);
    const cy = Math.round(idealY);

    // Adaptive scoring: does the VISIBLE union fit inside the work area?
    const visX = cx + pinLocal.x + minX;
    const visY = cy + pinLocal.y + minY;
    const visW = maxX - minX;
    const visH = maxY - minY;
    const visFits =
      visX >= work.x &&
      visY >= work.y &&
      visX + visW <= workRight &&
      visY + visH <= workBottom;

    const layout: SideLayout = {
      side,
      pin: sidePin,
      minX,
      maxX,
      minY,
      maxY,
      width,
      height,
      pinLocal,
      refused,
      overflowPastPin,
      visFits,
    };

    if (side === configured) configuredLayout = layout;
    if (layout.refused) continue;
    if (!chosen) chosen = layout; // first non-refused side = fallback
    if (layout.visFits) {
      chosen = layout;
      break; // first fitting side wins (preferred order preserved)
    }
  }

  if (chosen === null) {
    // Every side refused the union: a config error, reported for the
    // preferred side.
    return {
      ok: false,
      reason: "union-extends-past-pin",
      overflowPastPin: configuredLayout ? configuredLayout.overflowPastPin : 0,
    };
  }

  if (!chosen.visFits) {
    // The kept side's VISIBLE union extends past the work area: no arc
    // side shows the menu uncut at this anchor, and the contract forbids
    // both mascot movement and clipping. Escalate explicitly — the host
    // decides (keep the menu closed, react, reconfigure); nothing is
    // written and the anchor stays untouched.
    const visX = Math.round(aim.x - chosen.pinLocal.x) + chosen.pinLocal.x + chosen.minX;
    const visY = Math.round(aim.y - chosen.pinLocal.y) + chosen.pinLocal.y + chosen.minY;
    const visW = chosen.maxX - chosen.minX;
    const visH = chosen.maxY - chosen.minY;
    return {
      ok: false,
      reason: "placement-impossible",
      arcPosition: chosen.side,
      visibleOffScreen: {
        left: Math.max(0, work.x - visX),
        top: Math.max(0, work.y - visY),
        right: Math.max(0, visX + visW - workRight),
        bottom: Math.max(0, visY + visH - workBottom),
      },
    };
  }

  const cx = Math.round(aim.x - chosen.pinLocal.x);
  const cy = Math.round(aim.y - chosen.pinLocal.y);
  const window: PhysicalRect = {
    x: cx,
    y: cy,
    width: chosen.width,
    height: chosen.height,
  };
  const mascotScreen: PhysicalRect = {
    x: cx + chosen.pinLocal.x,
    y: cy + chosen.pinLocal.y,
    width: M,
    height: M,
  };
  const contentUnion: PhysicalRect = {
    x: cx + chosen.pinLocal.x + chosen.minX,
    y: cy + chosen.pinLocal.y + chosen.minY,
    width: chosen.maxX - chosen.minX,
    height: chosen.maxY - chosen.minY,
  };

  return {
    ok: true,
    state: input.state,
    arcPosition: chosen.side,
    pin: chosen.pin,
    window,
    mascotScreen,
    pinLocal: { ...chosen.pinLocal },
    contentUnion,
    overflow: {
      left: window.x - contentUnion.x,
      top: window.y - contentUnion.y,
      right: contentUnion.x + contentUnion.width - (window.x + chosen.width),
      bottom: contentUnion.y + contentUnion.height - (window.y + chosen.height),
    },
    windowLogical: {
      width: chosen.width / scale,
      height: chosen.height / scale,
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
  /** Preferred K7 arc side; the adaptive search tries it first. */
  arcPosition?: MascotArcPosition;
  arcSpan?: number;
  /** Disable adaptive side selection (configured side only). */
  adaptiveArc?: false;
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
 * ACKed (device px), plus the FULL layout-context bookkeeping the operation
 * must complete on ACK — identical for immediate and delayed ACKs (the
 * chosen pin included: a delayed ACK of an adaptive side flip must not be
 * misread as an external drag). */
interface PendingWrite {
  pos: PhysicalPoint;
  size: { width: number; height: number };
  intentAfter: PhysicalPoint;
  expectedAfter: PhysicalPoint;
  pinAfter: MascotPin;
}

export interface MascotWindowFitApplied {
  /** Client origin + size as WRITTEN and ACKed by the reads (device px). */
  position: PhysicalPoint;
  size: { width: number; height: number };
}

export type MascotWindowFitControllerResult =
  | (MascotWindowFitSuccess & { applied: MascotWindowFitApplied })
  | MascotWindowFitViolation
  | MascotWindowFitPlacementImpossible
  | MascotWindowFitDeferred;

export interface MascotWindowFitController {
  /**
   * Fits the window to `state`'s content union (+ `extraRects`, window-local
   * device px in the CURRENT window). Defers (no success, one write pair)
   * while a previous write is unconfirmed or reads are unstable; external
   * drags detected before writing rebase the anchor to reality.
   *
   * Overlapping calls are SERIALIZED: each fit runs its full
   * confirm → read → write → verify transaction before the next one
   * starts, so queueing fits from concurrent lifecycle events is safe and
   * every result describes an operation that really owned the window.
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
 *     move/size application is picked up by the next fit (never rebased
 *     away).
 *  2. Geometry reads must agree twice in a row; otherwise DEFER
 *     (`geometry-unstable`).
 *  3. External-change detection BEFORE writing: reality != the remembered
 *     expected position → a drag/DPI event moved the window between fits →
 *     the anchor rebases to reality (drags are never rolled back).
 *  4. Fit → ONE write pair (`setSize` then `setPosition`, client→outer
 *     shadow offset compensated) → verify: the reads must reach the
 *     requested pair within the budget. ACK → success (applied == requested,
 *     verified). Anything else → DEFER (`geometry-unconfirmed`); a success
 *     is only ever returned for a VERIFIED write.
 *  5. The mascot NEVER moves (C2(a), captain decision 2026-12-07): no
 *     clamp, no exceptions. The ADAPTIVE arc side places the menu where it
 *     fits the work area; the result's `arcPosition`/`pin` tells the host
 *     which CSS pin to mirror.
 */
export function createMascotWindowFit(
  options: CreateMascotWindowFitOptions,
): MascotWindowFitController {
  const readAttempts = options.readAttempts ?? 3;
  const confirmAttempts = options.confirmAttempts ?? 5;
  let pending: PendingWrite | null = null;
  // Anchor memory: `intent` = fixed anchor (the mascot never moves);
  // `expected` = where the mascot should be per the last accepted fit
  // (reality). Both device px.
  let intent: PhysicalPoint | null = null;
  let expected: PhysicalPoint | null = null;
  // Pin of the CURRENT layout (the last result's arc side) — used to derive
  // the mascot's current anchor from reality.
  let lastPin: MascotPin = PIN_BY_ARC[options.config.arcPosition ?? "top"];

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

  /** Completes an ACKed operation: anchor bookkeeping AND the chosen pin —
   * the single finalizer for immediate and delayed ACKs alike (skipping
   * `pinAfter` on the delayed path made the controller read the flipped
   * layout with the OLD pin, i.e. its own flip looked like a drag). */
  const completeAck = (op: PendingWrite) => {
    pending = null;
    intent = { ...op.intentAfter };
    expected = { ...op.expectedAfter };
    lastPin = op.pinAfter;
  };

  const runFit = async (
    state: MascotFitState,
    extraRects?: readonly PhysicalRect[],
  ): Promise<MascotWindowFitControllerResult> => {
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
        // immediate ACK would — pin included, or a side flip lands in the
        // external-change check below and clobbers the anchor.
        completeAck(pending);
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
      const M = Math.round(options.config.mascot * read.scale);
      const current: PhysicalPoint = {
        x:
          lastPin === "left"
            ? read.pos.x
            : lastPin === "right"
              ? read.pos.x + read.size.width - M
              : read.pos.x + (read.size.width - M) / 2,
        y:
          lastPin === "top"
            ? read.pos.y
            : lastPin === "bottom"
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

      // 4. Fit (physical-native, adaptive arc side, aiming at the intent
      // anchor) → ONE write pair → verify.
      const result = mascotWindowFit({
        window: {
          x: read.pos.x,
          y: read.pos.y,
          width: read.size.width,
          height: read.size.height,
        },
        workArea: read.work,
        scale: read.scale,
        state,
        extraRects,
        anchor: { ...intent },
        currentPin: lastPin,
        ...options.config,
      });
      if (!result.ok) return result;

      const target = result.window;
      const offset = {
        x: read.pos.x - read.outer.x,
        y: read.pos.y - read.outer.y,
      };
      // Pending tracks the expected CLIENT pair (the reads are client
      // area); the OUTER write is target − shadow offset. It also carries
      // the operation's full layout context (chosen pin included) so a
      // DELAYED ACK completes the same operation as an immediate one.
      const operation: PendingWrite = {
        pos: { x: target.x, y: target.y },
        size: target,
        intentAfter: { x: result.mascotScreen.x, y: result.mascotScreen.y },
        expectedAfter: { x: result.mascotScreen.x, y: result.mascotScreen.y },
        pinAfter: result.pin,
      };
      // Recorded BEFORE the first side effect: a write pair can fail
      // midway (one setter applied, the next rejected) and the controller
      // state must never forget what was just written.
      pending = operation;

      try {
        await options.window.setSize({
          width: target.width,
          height: target.height,
        });
      } catch (error) {
        // The FIRST setter failed: nothing was applied, the surface is
        // exactly as the last verified fit left it.
        pending = null;
        throw error;
      }
      try {
        await options.window.setPosition({
          x: target.x - offset.x,
          y: target.y - offset.y,
        });
      } catch (error) {
        // Partial write: the size applied while the position was
        // rejected. Roll the surface back to the last VERIFIED geometry —
        // as its own CONFIRMABLE operation: the setter resolving is not
        // an ACK (the window manager may apply the size late), so the
        // rollback stays pending until the reads show the restored pair.
        // Until then every further fit honestly defers; completing the
        // ACK keeps intent/expected/pin exactly as the last verified fit
        // left them (never a drag rebase over our own torn write, never
        // a success with a new anchor).
        pending = {
          pos: { x: read.pos.x, y: read.pos.y },
          size: { width: read.size.width, height: read.size.height },
          intentAfter: { ...intent },
          expectedAfter: { ...expected },
          pinAfter: lastPin,
        };
        try {
          await options.window.setSize({
            width: read.size.width,
            height: read.size.height,
          });
        } catch {
          // Rollback rejected outright: pending stays — honest stuck,
          // confirm will defer until the surface recovers.
        }
        throw error;
      }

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
      // ACK (immediate): complete THIS operation's bookkeeping.
      completeAck(operation);
      return {
        ...result,
        applied: {
          position: { x: target.x, y: target.y },
          size: { width: target.width, height: target.height },
        },
      };
  };

  // ONE transaction at a time: `pending`, `intent`, `expected` and
  // `lastPin` are shared mutable state owned across the whole
  // confirm → read → write → verify cycle. Overlapping calls used to
  // interleave (both passing the pending check, one's ACK clearing the
  // other's pending mid-verify) and crash on a null pending while the
  // other reported geometry the surface had already replaced (review
  // probe r12). Strict serialization makes queued fits genuinely safe;
  // every caller keeps its own result.
  let queue: Promise<unknown> = Promise.resolve();
  return {
    fit(state, extraRects) {
      const next = queue.then(
        () => runFit(state, extraRects),
        () => runFit(state, extraRects),
      );
      queue = next.catch(() => undefined);
      return next;
    },
  };
}
