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
 *   native calls, blinking the pinned mascot — removed in 342df70) is solved
 *   by a compensating content translate applied between `setSize` and
 *   `setPosition` (see MascotView `applyWindowFit`): every intermediate frame
 *   keeps the content at its current screen position, so the size/origin
 *   swap is invisible. This module stays pure math and per-state; the
 *   transition ordering lives in the view.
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
  // Mascot top-left in logical screen coords, right now.
  const g: Point = {
    x: input.window.x + mascotLocalNow.x,
    y: input.window.y + mascotLocalNow.y,
  };

  // Content union bounds relative to the mascot's top-left.
  let minX: number;
  let maxX: number;
  let minY: number;
  let maxY: number;
  if ((input.state ?? "open") === "open") {
    // The arc spans angles -180..0 (upper half): discs sit at or above the
    // arc centre line. reach = disc-centre radius + half a disc → bound of
    // the outermost disc box. This is the LARGEST content state.
    const reach = input.radius + input.itemSize / 2;
    minX = m / 2 - reach;
    maxX = m / 2 + reach;
    minY = -(input.headGap + reach);
    maxY = Math.max(m, input.itemSize / 2 - input.headGap);
  } else {
    // Collapsed: the mascot box alone; visible transient content is unioned
    // below. Both keep the bottom flush (maxY >= m) for the CSS pin.
    minX = 0;
    maxX = m;
    minY = 0;
    maxY = m;
  }
  for (const r of input.extraRects ?? []) {
    minX = Math.min(minX, r.x - mascotLocalNow.x);
    minY = Math.min(minY, r.y - mascotLocalNow.y);
    maxX = Math.max(maxX, r.x + r.width - mascotLocalNow.x);
    maxY = Math.max(maxY, r.y + r.height - mascotLocalNow.y);
  }

  // Padding grows above + sides only — the bottom edge stays exactly at the
  // mascot's bottom so the CSS bottom-centre pin is exact (bottom padding
  // would displace the pinned mascot by menuPad).
  const minXp = minX - input.menuPad;
  const minYp = minY - input.menuPad;
  const maxXp = maxX + input.menuPad;
  const maxYp = maxY;

  const width = Math.ceil(maxXp - minXp);
  const height = Math.ceil(maxYp - minYp);
  // Where the mascot must sit inside the window so the content union starts
  // at (0,0): the CSS pin then places it exactly there.
  const gNew: Point = { x: -minXp, y: -minYp };

  // Ideal window position keeps the mascot's screen position exactly.
  const ideal: Point = { x: g.x - gNew.x, y: g.y - gNew.y };
  // Clamp into the work area (size preserved). The clamp delta C moves the
  // window by C; compensating the content by -C keeps the mascot fixed —
  // except downward: the mascot's bottom sits exactly at the window's bottom
  // edge (padding grows above+sides only), so a positive y compensation
  // would push it past that edge and CLIP it. Cap the y compensation at the
  // mascot's bottom edge; when the cap binds, the mascot rides up with the
  // window (yields to the work-area edge, e.g. the taskbar) — never cut.
  // (`height - m - gNew.y` is the padding slack below the mascot's bottom;
  // it is always >= 0 because maxYp >= m.)
  const cx = clampRange(ideal.x, width, input.workArea.x, input.workArea.width);
  const cy = clampRange(ideal.y, height, input.workArea.y, input.workArea.height);
  const shift: Point = {
    x: ideal.x - cx,
    y: Math.min(ideal.y - cy, height - m - gNew.y),
  };

  const mascotLocal: Point = { x: gNew.x + shift.x, y: gNew.y + shift.y };
  return {
    window: { x: cx, y: cy, width, height },
    shift,
    anchor: { x: mascotLocal.x, y: mascotLocal.y, width: m, height: m },
    mascotLocal,
  };
}
