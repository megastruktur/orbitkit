# Windows Platform Guide

This guide covers Windows-specific window management, transparency configuration, and Microsoft WebView2 considerations for OrbitKit applications.

---

## 1. Transparency & Frameless Windowing

On Windows (Windows 10 and Windows 11), OrbitKit creates the mascot overlay window using borderless transparency:

```rust
WebviewWindowBuilder::new(&app, "orbitkit-mascot", WebviewUrl::App("index.html?orbitkit=mascot".into()))
    .transparent(true)
    .decorations(false)
    .always_on_top(true)
    .skip_taskbar(true)
    .shadow(false)
```

### Key Behaviors
- **Transparency**: Windows supports alpha transparency through WebView2. Background pixels with `rgba(0, 0, 0, 0)` render fully transparent visually.
- **Frameless (`decorations: false`)**: Strips the standard Windows title bar, minimize/maximize boxes, and system window border.
- **Taskbar Isolation (`skip_taskbar: true`)**: The mascot overlay does not generate an independent icon in the Windows taskbar, leaving only the primary application window in taskbar management and Alt+Tab cycling.
- **Z-Order (`always_on_top: true`)**: Windows applies `HWND_TOPMOST` to the mascot window, keeping it pinned above standard application windows.

---

## 2. Microsoft Edge WebView2 Runtime

Tauri v2 on Windows relies on Microsoft Edge WebView2 (Chromium engine) for webview rendering:

- **Availability**: Pre-installed as an OS component on all versions of Windows 11 and updated installations of Windows 10.
- **Evergreen Distribution**: Tauri defaults to the Evergreen WebView2 distribution, which receives automatic updates alongside Microsoft Edge security releases.
- **Bundle Options**: If targeting air-gapped or legacy Windows environments, Tauri's `bundle.windows.webviewInstallMode` in `tauri.conf.json` can be configured to embed the standalone WebView2 installer or download it via bootstrapper.

---

## 3. High-DPI Display Scaling

Windows widely uses fractional scaling (such as 125%, 150%, or 175%) on high-resolution displays.

OrbitKit's window manager handles fractional DPI scaling automatically:
1. Queries `monitor.scale_factor()`.
2. Converts physical monitor boundaries (`monitor.position()` and `monitor.size()`) into logical pixel space.
3. Positions the mascot overlay window at:
   $$x = \text{monitorWidth} - \text{windowSize} - 24\text{ px}$$
   $$y = \text{monitorHeight} - \text{windowSize} - 24\text{ px}$$
This ensures the mascot remains properly anchored to the bottom-right corner without being shifted offscreen or cropped across different display scales.

---

## 4. Console Window in Debug Builds

<a id="console-window-in-debug-builds"></a>

When running or compiling debug binaries (`tauri build --debug` or `tauri dev`), Windows displays an attached console window alongside the application. This is expected behavior: it carries the application's stdout/stderr log output during development.

Production release builds (`pnpm tauri build`) do not display a console window because `examples/starter/src-tauri/src/main.rs` includes the Windows subsystem attribute:

```rust
// Prevents an additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
```

Applications built on OrbitKit should keep this attribute in their own `src-tauri/src/main.rs` to ensure the console window is suppressed in release builds while remaining available for debugging.

---

## 5. Dynamic Per-State Window Sizing (`fitContent`)

### 5.1 Why a collapsed mascot can own a window larger than itself

By default the mascot overlay window is sized **once**, for the fully expanded radial menu
(`crates/tauri-plugin-orbitkit/src/desktop.rs`, `calculate_overlay_size`):

```
overlaySize = max(mascotSize, 2 * (menuRadius + menuItemSize)) + 16
```

`show_overlay` applies this size whether the window is created or re-shown, and regardless
of any config flag — the Rust plugin does not consume `fit_content` for window sizing
(`MascotWindowConfig.fit_content` is parsed and stored, but only the frontend reads it).
The collapsed mascot therefore sits inside a transparent native rect that reserves space
for the menu. On Windows this is more than cosmetic: WebView2 has no per-pixel alpha
hit-testing, so the invisible margin intercepts clicks aimed at windows underneath, and the
K10 `WS_EX_TRANSPARENT | WS_EX_LAYERED` passthrough toggle is unreliable there — it
glitches composition and still does not give per-pixel hit-testing (tauri#2090, wails#6088,
tauri#15947). A permanently oversized transparent window is therefore the wrong shape for
Windows, not just an aesthetic detail.

### 5.2 Tauri v2 supports runtime resizing — the starter demonstrates it per state

Windows can be resized and moved at runtime in Tauri v2, including transparent, undecorated,
`always_on_top`, `skip_taskbar` overlays (the mascot window attribute set from
[section 1](#1-transparency--frameless-windowing)). Both directions are used in OrbitKit today:

- Rust: `show_overlay` re-applies `set_size` / `set_position` (`LogicalSize` /
  `LogicalPosition`) on an existing window — `desktop.rs`.
- JS guest code: `getCurrentWindow().setSize(new LogicalSize(w, h))` /
  `setPosition(...)` — this is what the starter's mascot view does per state
  (`examples/starter/src/views/MascotView.svelte`, `applyWindowFit`).

**Where the per-state mechanism actually lives.** The MEGA-240 model (release 0.4.0) is a
starter-side implementation, not a library service:

- `examples/starter/src/lib/windowFit.ts` — the pure per-state math (`demoWindowFit`).
  The published `packages/orbitkit/src/windowFit.ts` helpers (`fitWindow`,
  `clampToWorkArea`) are lower-level primitives — physical union+pad math that pads on
  all sides and knows nothing about states, the menu arc or the bottom-centre pin — so
  they are **not** a drop-in replacement: for the same 96 px mascot with pad 8,
  `fitWindow` yields 112×112 while the starter's collapsed fit is 112×104.
- `examples/starter/src/views/MascotView.svelte` (`applyWindowFit`, gated by
  `mascotWindowCfg?.fitContent === true`) — the state-driven controller that actually
  calls `setSize`/`setPosition`: it grows the window to the open-menu union **before** the
  spawn animation plays and shrinks it **after** the close animation finishes, re-fits on
  drag settle and monitor changes, and clamps into the monitor work area.
- The plugin only carries the flag in config (`windows.mascotWindow.fitContent`,
  default `false`) and emits state; it does not perform the per-state `fitContent`
  resize itself (its `show_overlay` still calls `set_size` on window creation and
  re-show, sized for the open menu).

**Library API (MEGA-245).** The per-state fit is published as a trio in
`@orbitkit/ui` (Unreleased — not in any published version yet):

- `mascotWindowFit` — the pure model: device-px (physical) INTEGER math;
  bottom/top/left/right pin derived from the K7 arc side; arc union computed
  from the config (no DOM measurement). Every config conversion (mascot,
  headGap, pad, arc extents) is rounded outwards once and the fitted size is
  integral — the written `PhysicalSize` is always native-whole. The fitted
  size keeps device-px parity on the centred axis (`W ≡ M_r (mod 2)`), so
  every centred pin lands on an exact device pixel: the first fit may
  normalize an off-parity host window by up to 0.5 device px, and every
  later fit preserves the mascot's device anchor bit-exact.
- `createMascotWindowFit` — the controller over an injected window surface.
  Write lifecycle, per the review contract: an unconfirmed write must be
  ACKed by the reads before anything else runs, and the ORIGINAL target
  stays pending until then — repeated stale/torn reads are never treated as
  an application proof and never rebased away (a delayed move/size
  application is picked up by the next fit); two agreeing reads are
  required; the fit then issues ONE write pair (`setSize` then
  `setPosition`, client→outer shadow offset compensated:
  `outer = target_client − (inner − outer)`) and verifies it by reading
  back. Only an ACK completes the call — otherwise it DEFERS
  (`{ok:false, reason:"geometry-unconfirmed" | "geometry-unstable"}`); a
  success is only ever returned for a VERIFIED write, never describing an
  unverified rect. External changes are detected BEFORE writing: reality
  different from the remembered expected position means a drag/DPI event
  happened between fits, and the anchor is rebased to reality (drags are
  never rolled back).
- `createTauriMascotFitWindow` — the ready Tauri adapter: wraps the real
  `Window` in explicit `PhysicalSize`/`PhysicalPosition` writes (plain
  objects serialize to garbage through the runtime) and supplies the outer
  frame for the compensation.

Both model and controller hold the two invariants hosts need: the mascot's
applied device anchor is stable across state changes — including at screen
edges and after drags (captain decision 2026-12-07: original C2(a)+(b) hold
without exceptions) — and the visible content union is fully contained in
the applied window. **Menu placement at the immovable mascot:** the model
adaptively picks the K7 arc side — the configured side first, then the
remaining sides in a stable order — choosing the first side whose visible
union fits entirely inside the monitor work area; the chosen side is
returned as `arcPosition` and the host mirrors the CSS pin accordingly
(pin side follows the arc side) and keeps the menu's `arc.position` in
sync — `<RadialMenu layout="arc-anchor">` renders the arc on the
configured side (it defaults to `"top"`), so an adaptive flip only shows
the menu on the right side if the host feeds `arcPosition` back into the
menu config. If no side fits on-screen — the mascot is
parked in a spot smaller than every arc — the fit **fails honestly** with
`{ ok: false, reason: "placement-impossible", arcPosition,
visibleOffScreen }`: nothing is written, the mascot never moves, and the
host must keep the menu closed (retry when the anchor changes — a drag may
re-open placement space). This is an explicitly stated limitation, not a
silent degradation: the mascot still never moves and the union is still
fully inside the window (C2(b)), but the library will not open a menu it
knows would be cut by the SCREEN edge. Window-local `extraRects` (speech
bubbles, badges) are normalized against the CURRENT layout via
`currentPin` — after an adaptive flip the current pin differs from the
configured side's, and the controller passes its remembered pin
automatically; omit `currentPin` only when the window was laid out by the
configured side or by the plugin's fixed-size path. The window itself is
never clamped into the work area: its transparent margins may extend past
the screen edge (nothing renders there). A union extending past every pin
edge is refused (`union-extends-past-pin`) instead of fitted with a
clipping window.

**Prerequisite for host apps:** `fitContent: true` alone changes nothing natively. The
host must integrate the controller side — `createMascotWindowFit` +
`createTauriMascotFitWindow` (section 5.3 below): the per-state fit calls, the CSS pin
mirroring the chosen arc side, menu open/close lifecycle hooks that queue the fits,
and the window permissions from
[section 5.4](#54-disabling-user-edge-resize).

**Anti-pattern (observed in the wild, MEGA-245).** Centering the mascot and the arc
origin in the window (`left: 50% / top: 50%`) and fitting the window to the DOM-measured
content union has no fixed point: the resize re-centres the content, so the measured
union is stale the moment it is applied. Iterating collapse → pre-grow → refine drifts
the mascot across the screen — a numeric reproduction with real config values moved it
88 → 60 → 31 px and never returned it — and leaves the arc clipped (25 px past the
window edge). The bottom-centre pin plus the deterministic union is what removes both
failure modes; `packages/orbitkit/src/mascotWindowFit.test.ts` pins this as a
regression test.

**Geometry source (Windows).** The fit computes CLIENT coordinates — reads
must come from Tauri `innerPosition()` / `innerSize()`. The runtime
`setPosition` writes the OUTER frame, and on frameless windows with a shadow
tao offsets that frame (the delta is ≈ 0 on X11 but non-zero on Windows), so
the controller reads `outerPosition()` too and compensates every write
(`outer = target_client − (inner − outer)`). Hand-rolled callers that skip
this compensation drift by the shadow offset on every state change; use
`createTauriMascotFitWindow` instead.

**What the model guarantees — and what it does not.** The collapsed window fits the
mascot plus the model's `menuPad` (8 px in the starter) above and on both sides; the bottom
edge stays exactly at the mascot's bottom. A 96 px mascot therefore gets a **112×104**
window in the collapsed state (with no visible transient content), not a strictly 96×96
one — `demoWindowFit({ mascot: 96,
menuPad: 8, state: "collapsed", ... })` returns exactly that (window 112×104, mascot
anchor 96×96 at offset (8,8)). So the starter already removes the large open-menu-sized
transparent rect, but a small `menuPad`-sized transparent margin remains. Shrinking
`menuPad` does not by itself make the window mascot-only either: visible transient
content (bubble, badge) enters the fit as extra rects and grows the union regardless.

On the resize/move pair: Tauri 2's separate `setSize`/`setPosition` calls cannot be made
atomic, and for a bottom-pinned mascot screen-stability across a shrink is mathematically
impossible (see the model history in `windowFit.ts`). The verifiable guarantee of the
design is containment — the mascot is fully inside the native window at every native-call
boundary (the CSS pin makes its window-local position a pure function of the window
size). It is not atomicity: an intermediate frame can show the content at a shifted
screen position until the second native call lands. This research makes no claim that the
blink artifact is eliminated on any platform; that is a per-platform runtime question
(Windows/Solarburn was not exercised here).

### 5.3 Recipe for host applications (e.g. Transcripter)

The Transcripter application itself is not in this repository, so its concrete cause
remains a hypothesis: either it drives the mascot through the plugin's fixed-size
`show_overlay` path without a starter-style per-state controller, and/or it bundles an
OrbitKit older than 0.4.0. The required setup, in order:

1. Use OrbitKit with the fit API — it is **Unreleased** as of this document
   (merged on the MEGA-245 branch; not in any published `0.4.x` package).
   Enable the flag in the OrbitKit config:

```json
{
  "windows": {
    "mascotWindow": {
      "transparent": true,
      "passthrough": true,
      "fitContent": true
    }
  }
}
```

2. Drive the window with the library's per-state fit controller —
   `createMascotWindowFit` over `createTauriMascotFitWindow` (MEGA-245; see
   [section 5.2](#52-tauri-v2-supports-runtime-resizing--the-starter-demonstrates-it-per-state)).
   Hand-rolling a fit from DOM measurement instead reproduces the drift/clip
   failures documented in section 5.2. Queue `fit(...)` on the menu
   open/close hooks.

```ts
import { getCurrentWindow } from "@tauri-apps/api/window";
import { invoke } from "@tauri-apps/api/core";
import {
  createMascotWindowFit,
  createTauriMascotFitWindow,
} from "@orbitkit/ui";

const fit = createMascotWindowFit({
  window: createTauriMascotFitWindow(
    getCurrentWindow(), // the `orbitkit-mascot` window
    async () => {
      // orbitkit plugin `mascot_monitor`: physical work area of the
      // monitor hosting the mascot (camelCase `PhysRect`).
      const m = await invoke<{ workArea: { x: number; y: number; width: number; height: number } }>(
        "plugin:orbitkit|mascot_monitor",
      );
      return m.workArea;
    },
  ),
  config: { mascot: 96, radius: 96, itemSize: 44, headGap: 12, menuPad: 8 },
});

// Result-driven menu lifecycle. The controller SERIALIZES overlapping
// fits internally (each runs its full confirm → write → verify
// transaction before the next starts), so firing fits from concurrent
// lifecycle events cannot interleave on the controller state — but a
// deferred fit MUST still be retried through the SAME handler: the chosen
// side/pin can differ from the configured one on ANY success — the first
// open, a retry, a close, a refit — and the host must re-mirror the CSS
// pin each time or the rendered mascot drifts off the anchor.
async function settleFit(
  state: "open" | "collapsed",
  extraRects?: { x: number; y: number; width: number; height: number }[],
): Promise<boolean> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const r = await fit.fit(state, extraRects);
    if (r.ok) {
      // Apply the CHOSEN layout on EVERY success, then the menu state:
      // the CSS pin mirrors the side AND the menu config follows it, so
      // <RadialMenu layout="arc-anchor"> renders the arc on the chosen
      // side (it reads menu.arc.position; MEGA-245).
      setMascotCssPin(r.arcPosition); // e.g. bottom arc -> left:50%; top:0
      setMenuArcSide(r.arcPosition); // menu.arc.position = same side
      if (state === "open") showMenu();
      else hideMenu();
      return true;
    }
    if (
      r.reason === "placement-impossible" ||
      r.reason === "union-extends-past-pin"
    ) {
      // TERMINAL: nothing was written, the mascot is untouched. No side
      // fits on-screen here (or the union cannot be shown by any pinned
      // layout) — keep the menu closed; retry on the next anchor change.
      return false;
    }
    // "geometry-unconfirmed" | "geometry-unstable": the reads did not
    // settle — bounded retry through this same handler.
  }
  return false;
}

// Route ALL lifecycle events (fits AND their animations) through one
// serial queue so ordering is explicit: a close event animates first,
// then collapses — never back-to-back open → collapse. A failed event
// must NEVER stall the queue: its error is reported, the drain always
// releases, and the next event still runs.
const lifecycle: (() => Promise<void>)[] = [];
let draining = false;
function enqueue(step: () => Promise<void>): void {
  lifecycle.push(step);
  if (!draining) {
    draining = true;
    void (async () => {
      try {
        while (lifecycle.length) {
          const step = lifecycle.shift()!;
          try {
            await step();
          } catch (error) {
            // Continuation policy: report the failed event and keep
            // draining. A rejected fit left the controller consistent
            // (deferred or rolled back), and queued animations must not
            // starve behind one rejection.
            console.error("mascot lifecycle event failed", error);
          }
        }
      } finally {
        draining = false;
      }
    })();
  }
}

// A menu-open event, then (later, however fast) a menu-close event:
enqueue(async () => {
  await settleFit("open");
});
enqueue(async () => {
  await playMenuCloseAnimation();
  await settleFit("collapsed");
});
```

Keep the mascot's CSS pin matching the CHOSEN arc side (arc `top` →
`left:50%; bottom:0`; arc `left` → `right:0; top:50%`; etc.), feed it
CLIENT-area geometry (the adapter does), and grant the permissions from
section 5.4. Note on the starter: `examples/starter` predates the adaptive
library API and still drives its own `windowFit` module — it is the
reference for the TAURI wiring (permissions, CSS pin, menu lifecycle
hooks), while `createMascotWindowFit` + `createTauriMascotFitWindow` are
the reference implementation of the adaptive per-state fit itself.

With that integration the collapsed window shrinks to mascot + `menuPad` (112×104 for a
96 px mascot with no visible bubble/badge) and grows by the menu size only while the
radial menu is open.

### 5.4 Disabling user edge-resize

The mascot window is created without an explicit `resizable` flag, so tao's default
(`resizable: true`) applies: on Windows an undecorated window exposes invisible edge zones
that drag-resize it (`WM_NCHITTEST` border handling in tao). Programmatic resizing is
unaffected by this flag — `set_inner_size` never consults it — so the overlay can be locked
against user resizes without losing `fitContent`. Two ways, both verified against the
locked tauri 2.13.0 / tao 0.38.0 sources:

- **JS guest code** (`getCurrentWindow().setResizable(false)`): requires the capability
  permission `core:window:allow-set-resizable` for the mascot window. Note that
  `core:default` does **not** include it, and the starter's capability
  (`examples/starter/src-tauri/capabilities/default.json`) currently grants only
  `core:window:allow-set-size`, `allow-set-position` and
  `allow-set-ignore-cursor-events` — a host following this recipe must add the
  `set-resizable` permission to its capability file.
- **Rust host code** (no capability change): call
  `set_resizable(false)` on the `WebviewWindow`
  for the `orbitkit-mascot` label once after window creation, e.g. in the Tauri `setup`
  hook.

Plugin gap: `MascotWindowConfig` has no `resizable` field yet, so the flag cannot be set
declaratively in config; a follow-up may add `windows.mascotWindow.resizable` (builder
`.resizable(...)`) with a default of `false` for the mascot overlay.
