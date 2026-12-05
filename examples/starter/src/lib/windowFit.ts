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
 *   INSIDE the native window at every native-call boundary. Proving round 3
 *   additionally showed that a clamp-compensating content translate both
 *   clips the menu arc at screen edges (the shifted arc outgrows the window)
 *   and drifts re-fits on async window managers (torn position/size reads);
 *   there is NO content translate: the window is clamped into the work area
 *   and the mascot rides with it — the accepted OS-window edge behaviour.
 *   Reads that may still be propagating are stabilized by the caller
 *   (sample until two consecutive reads agree) so re-fits never compute from
 *   torn geometry. This module stays pure math and per-state; the transition
 *   strategy lives in the view.
 * - The mascot is pinned bottom-centre inside the window by CSS
 *   (`.fit-shift` at left:50%/bottom:0), so its window-local position is a
 *   pure function of the window size — identical in both states.
 * - Each fit chooses the window rect so the mascot's SCREEN position is
 *   identical before and after it; a work-area clamp may then move the
 *   window (the mascot rides along and yields to the edge like any OS
 *   window, never cut — the window bottom is the mascot's bottom by the
 *   pin construction).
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
   * window-local logical coords. Included in the union for both states so
   * transient content is never clipped by the state-sized window. Must not
   * extend below the mascot's bottom line (the CSS pin cannot show it).
   */
  extraRects?: readonly Rect[];
}

export interface DemoFitResult {
  /** Window rect (logical screen coords) covering the requested state union. */
  window: Rect;
  /** Mascot bounds in the fitted window coords — the CSS pin itself
   * ((width − mascot) / 2, height − mascot); kept for the RadialMenu anchor. */
  anchor: Rect;
  /** Mascot top-left in the fitted window (== the CSS pin). */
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
 * keeping the mascot's screen position identical to its rendered position
 * inside `input.window` (pin + rendered layout — the caller guarantees the
 * read is not torn; see MascotView's stabilization). Pure per-call: the
 * caller applies the result whenever the content state changes;
 * `anchor`/`mascotLocal` describe the RETURNED rect and are valid until the
 * next fit. A work-area clamp moves the window (and the mascot with it —
 * it yields to the edge like any OS window, never cut; the window bottom is
 * the mascot's bottom by the pin construction, so no clamp delta can clip).
 */
export function demoWindowFit(input: DemoFitInput): DemoFitResult {
  const m = input.mascot;
  // CSS pins the mascot bottom-centre: local position is pure in the size.
  const mascotLocalNow: Point = {
    x: (input.window.width - m) / 2,
    y: input.window.height - m,
  };
  // Mascot top-left in logical screen coords, right now (rendered position:
  // the caller keeps layout and window in sync — no content translate).
  const g: Point = {
    x: input.window.x + mascotLocalNow.x,
    y: input.window.y + mascotLocalNow.y,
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
  // Clamp into the work area (size preserved). There is NO content
  // translate: the mascot rides with the window and yields to the work-area
  // edge like any OS window. It can never be clipped by the clamp — the
  // window bottom is the mascot's bottom by the pin construction, and the
  // pin keeps it inside the window horizontally by containment.
  const cx = clampRange(ideal.x, width, input.workArea.x, input.workArea.width);
  const cy = clampRange(ideal.y, height, input.workArea.y, input.workArea.height);
  return {
    window: { x: cx, y: cy, width, height },
    anchor: { x: pinLocal.x, y: pinLocal.y, width: m, height: m },
    mascotLocal: { ...pinLocal },
  };
}
