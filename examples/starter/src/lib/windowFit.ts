/**
 * demo-b1 pure window-fit math (starter-local; no library changes).
 *
 * Model (Design B amended for MEGA-240 — state-sized window, single source of
 * truth for MascotView):
 * - The mascot window bounds follow the VISIBLE content per state. Collapsed
 *   (menu closed) the window fits the mascot plus any visible transient
 *   content (bubble/badge) — the icon-sized window can no longer overlap
 *   neighbouring apps even where K10 passthrough toggling misbehaves
 *   (Windows/WebView2 has no per-pixel alpha hit-test; see tauri#2090,
 *   wails#6088, tauri#15947). Menu open grows the window to the open-menu
 *   union (mascot + arc + pad) BEFORE the spawn wave plays; collapse shrinks
 *   AFTER the close wave has fully finished (the flying discs must not clip).
 * - The one-frame resize/move pair problem (why the original Design B froze
 *   the window: macOS composited NEW size at OLD origin between the two
 *   native calls, blinking the pinned mascot — removed in 342df70) cannot be
 *   fully eliminated with Tauri 2's separate setSize/setPosition: the final
 *   window barely exceeds the mascot, so screen-stability across a shrink is
 *   mathematically impossible. The view (MascotView `applyWindowFit`)
 *   therefore guarantees the achievable property — the mascot is FULLY
 *   INSIDE the native window at every native-call boundary — by ordering the
 *   calls per direction (grow: setSize → shift → setPosition; shrink:
 *   setPosition → shift → setSize) and landing the new clamp shift between
 *   them; the mascot repositions within the window during the resize frame
 *   instead of ever being clipped. This module stays pure math and
 *   per-state; the transition strategy lives in the view.
 * - The mascot is pinned bottom-centre inside the window by CSS
 *   (`.fit-shift` at left:50%/bottom:0), so its window-local position is a
 *   pure function of the window size — identical in both states.
 * - Each fit chooses the window rect so the mascot's SCREEN position is
 *   identical before and after it. Only a work-area clamp may move the
 *   window away from the ideal position; the clamp delta is compensated by a
 *   content translate (`shift`) — EXCEPT downward: the mascot is
 *   bottom-pinned at the window's bottom edge (padding grows above+sides
 *   only), so a positive y compensation would push it PAST that edge and
 *   clip it. The y compensation is therefore capped at the mascot's bottom
 *   edge; when the cap binds (window clamped up against the work-area
 *   bottom, e.g. by a taskbar), the mascot moves UP with the window — it
 *   yields to the work-area edge like any OS window, never cut.
 *
 * All coordinates are LOGICAL px. Angles/geometry follow K7 arc-anchor: the
 * arc centre sits `headGap` px above the mascot's top edge, centred.
 */

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Point {
  x: number;
  y: number;
}

export interface DemoFitInput {
  /** Current mascot-window rect, logical screen coords. */
  window: Rect;
  /** Work area of the mascot's monitor, logical screen coords. */
  workArea: Rect;
  /** Rendered mascot box in px (frame * scale), e.g. 96. */
  mascot: number;
  /** K7 arc-anchor head gap (px above the mascot's top edge). */
  headGap: number;
  /** Menu radius (disc-centre distance from the arc centre). */
  radius: number;
  /** Menu disc size. */
  itemSize: number;
  /** Transparent padding kept around the content union (above + sides). */
  menuPad: number;
  /**
   * Content state whose union the window must cover. `"open"` sizes to the
   * menu arc union (the largest state); `"collapsed"` sizes to the mascot
   * only. Default `"open"` (the pre-MEGA-240 fixed-window behaviour).
   */
  state?: "open" | "collapsed";
  /**
   * Additional VISIBLE content rects (speech bubble, badge) in CURRENT
   * window-local logical coords, already stripped of any `shift` translate
   * the caller applies. Included in the union for both states so transient
   * content is never clipped by the state-sized window.
   */
  extraRects?: readonly Rect[];
  /**
   * Content translate CURRENTLY applied by the caller (MascotView's
   * `contentShift`). The rendered mascot screen position is
   * window + pin + shift, so a follow-up fit must read it — computing from
   * the bare pin makes a clamped fit drift by the shift (review round 2,
   * blocking finding 2). Default {x:0,y:0}.
   */
  shift?: Point;
}

export interface DemoFitResult {
  /** Window rect (logical screen coords) covering the requested state union. */
  window: Rect;
  /** Content compensation translate (logical px); zero unless clamped. The
   * y component is capped so the bottom-pinned mascot never passes the
   * window's bottom edge (when the cap binds, the mascot moves with the
   * window instead of being clipped). */
  shift: Point;
  /** Mascot bounds in the fitted window coords (post-shift). */
  anchor: Rect;
  /** Mascot top-left in the fitted window (post-shift). */
  mascotLocal: Point;
}

/** Nudges `pos` so [pos, pos+size] lies inside [areaPos, areaPos+areaSize]. */
function clampRange(pos: number, size: number, areaPos: number, areaSize: number): number {
  if (size >= areaSize) return areaPos;
  if (pos < areaPos) return areaPos;
  if (pos + size > areaPos + areaSize) return areaPos + areaSize - size;
  return pos;
}

/**
 * Computes the window rect that fits the requested content-state union
 * (`"open"` menu arc, or `"collapsed"` mascot-only plus any `extraRects`),
 * keeping the mascot's screen position identical to its position inside
 * `input.window` (the CSS bottom-centre pin derives that from the current
 * window rect). Pure per-call: the caller applies the result whenever the
 * content state changes; `anchor`/`shift` describe the RETURNED rect and are
 * valid until the next fit. A work-area clamp is compensated by `shift` so
 * the mascot still stays put — except that the downward (y) compensation is
 * capped at the window's bottom edge: the bottom-pinned mascot is never
 * clipped; near work-area edges it moves up with the window.
 */
export function demoWindowFit(input: DemoFitInput): DemoFitResult {
  const m = input.mascot;
  // CSS pins the mascot bottom-centre: local position is pure in the size.
  const mascotLocalNow: Point = {
    x: (input.window.width - m) / 2,
    y: input.window.height - m,
  };
  // Mascot top-left in logical screen coords, right now — RENDERED
  // position: the pin plus the content translate the caller has applied.
  // A clamped previous fit compensates its window move with `shift`, so the
  // bare pin would misread the position and drift on every re-fit.
  const applied = input.shift ?? { x: 0, y: 0 };
  const g: Point = {
    x: input.window.x + mascotLocalNow.x + applied.x,
    y: input.window.y + mascotLocalNow.y + applied.y,
  };

  // Content union bounds relative to the mascot's CURRENT top-left. The
  // bottom is flush with the mascot's bottom line by the pin construction,
  // so only the left/top/right extents are tracked.
  let minX: number;
  let maxX: number;
  let minY: number;
  if ((input.state ?? "open") === "open") {
    // The arc spans angles -180..0 (upper half): discs sit at or above the
    // arc centre line. reach = disc-centre radius + half a disc → bound of
    // the outermost disc box. This is the LARGEST content state.
    const reach = input.radius + input.itemSize / 2;
    minX = m / 2 - reach;
    maxX = m / 2 + reach;
    minY = -(input.headGap + reach);
  } else {
    // Collapsed: the mascot box alone; visible transient content is unioned
    // below. Bottom flush keeps the CSS pin exact.
    minX = 0;
    maxX = m;
    minY = 0;
  }
  for (const r of input.extraRects ?? []) {
    minX = Math.min(minX, r.x - mascotLocalNow.x);
    minY = Math.min(minY, r.y - mascotLocalNow.y);
    maxX = Math.max(maxX, r.x + r.width - mascotLocalNow.x);
    // An extra rect cannot extend below the mascot's bottom line: the
    // bottom-centre CSS pin fixes the window bottom at the mascot's bottom,
    // so the DOM itself clips anything below it identically.
  }

  // Padding grows above + sides only — the bottom edge stays exactly at the
  // mascot's bottom so the CSS bottom-centre pin is exact (bottom padding
  // would displace the pinned mascot by menuPad).
  const minXp = minX - input.menuPad;
  const minYp = minY - input.menuPad;
  const maxXp = maxX + input.menuPad;

  // MEGA-240 review fix: the CSS layout is PIN-ANCHORED (the mascot always
  // sits at ((W-m)/2, H-m), never at the union's top-left), so the window
  // size is derived from the containment constraints instead of assuming the
  // union starts at (0,0):
  //   (W-m)/2 + minXp >= 0  →  W >= m - 2*minXp      (left edge covered)
  //   (W-m)/2 + maxXp <= W  →  W >= 2*maxXp - m      (right edge covered)
  //   (H-m)   + minYp >= 0  →  H >= m - minYp        (top edge covered)
  // For a symmetric union both width bounds agree (the old union-anchored
  // result); for an asymmetric extraRect (badge sticking out one side) the
  // larger bound wins and `mascotLocal` below IS the real CSS pin — anchor
  // and layout can no longer disagree.
  const width = Math.ceil(Math.max(m - 2 * minXp, 2 * maxXp - m));
  const height = Math.ceil(m - minYp);
  // The mascot's window-local position is the CSS pin by construction.
  const pinLocal: Point = { x: (width - m) / 2, y: height - m };

  // Ideal window position keeps the mascot's screen position exactly.
  const ideal: Point = { x: g.x - pinLocal.x, y: g.y - pinLocal.y };
  // Clamp into the work area (size preserved). The x clamp delta is
  // compensated by the content shift so the mascot still stays put. The y
  // compensation is capped at 0: the mascot's bottom sits exactly at the
  // window's bottom edge (pin-local slack is zero), so a positive y
  // compensation would clip the feet — when the cap binds (window clamped
  // up against the work-area bottom, e.g. by a taskbar), the mascot moves
  // UP with the window and yields to the edge like any OS window, never cut.
  const cx = clampRange(ideal.x, width, input.workArea.x, input.workArea.width);
  const cy = clampRange(ideal.y, height, input.workArea.y, input.workArea.height);
  const shift: Point = {
    x: ideal.x - cx,
    y: Math.min(ideal.y - cy, 0),
  };

  const mascotLocal: Point = { x: pinLocal.x + shift.x, y: pinLocal.y + shift.y };
  return {
    window: { x: cx, y: cy, width, height },
    shift,
    anchor: { x: mascotLocal.x, y: mascotLocal.y, width: m, height: m },
    mascotLocal,
  };
}
