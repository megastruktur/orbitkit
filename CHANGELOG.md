# Changelog

All notable changes to the OrbitKit workspace are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

---

## [Unreleased]

### Fixed

- **`<RadialMenu layout="arc-anchor">` follows the configured arc side**
  (MEGA-245 proving finding): the K7 menu hardcoded a top arc —
  `resolveMenuAngles` and the container origin pinned `position: "top"`
  and `withDefaults` dropped `arc.position`/`arc.span` for the layout —
  so an adaptive `createMascotWindowFit` flip (e.g. `bottom` at the top
  screen edge) rendered the arc upward over the mascot and clipped items
  past the window edge. `arc-anchor` now normalizes and honours
  `arc.position`/`arc.span` (default stays `"top"`); hosts feed the
  returned `arcPosition` back into `menu.arc.position` alongside the CSS
  pin (docs §5.2/§5.3 updated).

### Added

- **Per-state mascot window fit as a library API (`@orbitkit/ui`)** — `mascotWindowFit` /
  `createMascotWindowFit` / `createTauriMascotFitWindow` (MEGA-245): the MEGA-240 starter
  model (deterministic union — no DOM measurement) generalized to all four K7 arc sides:
  the mascot pin follows the arc side (top arc → bottom-centre pin, left arc →
  right-centre pin, …), so the window always grows away from the mascot. Captain
  decision 2026-12-07: the ORIGINAL C2(a)+(b) hold without exceptions — device-px
  INTEGER math end to end (integral native sizes and positions) with size parity keeps
  every centred pin on an exact device pixel, the mascot's screen rect NEVER changes
  (no clamp shifts, no clipping; transparent window margins may extend past the screen
  edge), and menu placement adapts: the model picks the first K7 arc side — configured
  side first — whose visible union fits the monitor work area and returns it as
  `arcPosition` for the host's CSS pin. The controller compensates the tao client→outer
  shadow offset on every write, keeps
  the original target pending until the reads ACK it (delayed move/size applications
  are picked up, stale/torn reads never rebased away), issues one write pair per fit,
  and defers (`geometry-unconfirmed` / `geometry-unstable`) instead of anchoring on
  unconfirmed reads — a success is only returned for a verified write. External drags
  are detected before writing and rebase the anchor to reality. Overlapping fits are
  serialized — each owns the full confirm → write → verify transaction before the next
  starts, so concurrent lifecycle events cannot interleave on the controller state.
  Unions extending past
  the pin edge are refused (`union-extends-past-pin`); a fit whose visible union
  cannot fit ANY arc side on-screen escalates `placement-impossible` (nothing
  written, mascot untouched — the host keeps the menu closed). Window-local extras
  normalize against the CURRENT layout (`currentPin`), so transient content keeps
  its meaning across adaptive flips. Regression suites: vitest unit
  invariants plus a `node --test` applied-cycle entrypoint
  (`pnpm --filter @orbitkit/ui test:node`) covering scale 1.0/1.5, shadow offsets,
  edge clamp + anchor restoration, side arcs, drag recovery, delayed move/size in both
  orders, fractional configs (integer native sizes), frozen-stale and torn reads, and
  pinning the centered-layout anti-pattern (mascot drift 88→60→31 px, 25 px arc
  clipping) that motivated the API.

## [0.4.0] — 2026-12-06

### Added

- **CSS custom property theming for `PopupSheet`** — every visual token (backdrop, sheet bg/border/radius/shadow/color, header bg/border, title color, close button border/color/radius, footer) is overridable via `--orbitkit-sheet-*` variables; previous hardcoded values stay as defaults, so existing consumers are unaffected. Android radial item colors aligned to the same palette.

### Fixed

- **Radial menu caption dead-centre on horizontal arcs** — the caption no longer jumps when the label changes; it stays centered on the arc for both left and right long/short labels (campaign okc2).
- **Collapsed mascot window bounds (MEGA-240)** — the mascot window no longer keeps the open-menu-sized transparent rect around the collapsed icon. The starter now fits the window bounds to the VISIBLE content per state: collapsed = icon-sized union (mascot + visible bubble/badge), open = menu-arc union, so the invisible margin can no longer overlap or block neighbouring apps even where K10 passthrough toggling misbehaves (Windows/WebView2 has no per-pixel alpha hit-test — tauri#2090, wails#6088 — and toggling `WS_EX_TRANSPARENT|WS_EX_LAYERED` glitches composition — tauri#15947). The menu-open grow happens before the spawn wave; the collapse shrink waits for the closing wave (`getTotalAnimationDuration`, now exported) so the converging discs never clip. There is NO clamp-compensating content translate (proving round 3: it clipped the menu arc at screen edges and drifted re-fits on async window managers): the fit clamps the whole window into the work area and the mascot rides with it — all menu discs stay inside the clamped window, and near a work-area edge the icon yields like any OS window, never clipped. Fits compute from the view's own geometry state — the rendered mascot screen position plus the window size, tracked as two individually-consistent fields — and never re-read the OS after the boot sample (async WMs serve torn position/size pairs; state-driven fits make tears structurally impossible on the toggle path). Window events (`onMoved`/`onResized`) are correlated against the pending own applies: a matching payload confirms the operation, stale echoes of a previous operation are ignored, an external move racing an unconfirmed own operation is deferred (never lost) and applied when the correlation resolves; an own operation unconfirmed for 2 s is considered lost and event reconciliation reopens. With Tauri 2's separate `setSize`/`setPosition` an unclamped shrink repositions the icon within the window for one frame (bounded, never clipped). Fits are queued (`queueFit`) and idempotent; the boot fit, post-drag/monitor settle, and bubble/badge visibility changes all run through the same path. Starter-local: `demoWindowFit` gained `state` + `extraRects`; `clampFixedWindow` was removed (the settle re-fit subsumes it).

### Changed

- Dependency updates: tauri/tauri-build 2.11.6/2.6.3 → 2.13.0/2.8.0, `@tauri-apps/api` + `@tauri-apps/cli` → 2.13.0, svelte 5.57.1 → 5.60.2, vite 8.3.0 → 8.4.1, `@sveltejs/vite-plugin-svelte` 7.3.0 → 7.3.3. Adaptations: `bridge.onScaleChange` normalizes `size` back to a plain rect (@tauri-apps/api ≥2.13 revives it into a `PhysicalSize` instance with a `type` discriminator); the vitest setup stubs `Element.prototype.animate` (jsdom has no WAAPI; svelte ≥5.60 runs `transition:` directives through it).

## [0.3.0] — 2026-10-09

### Added

- **`Mascot` (`kind: "sheets"`) canvas renderer** — opt-in `renderer: "canvas"` blits the active sheet frame with an integer `drawImage` (`sx = frame * frameWidth`) onto a `<canvas aria-hidden="true">` whose bitmap is scaled by `devicePixelRatio` (CSS size stays logical), with `imageSmoothingEnabled = false` for crisp pixel-art upscale and `faceByVelocity` mirroring via `translate`/`scale(-1, 1)`. Default `renderer: "css"` keeps the existing background-position div rendering untouched.
- **`RoamController.resume(at?, heading?)`** — optional direction vector: the loop walks at `speed` along `heading` instead of aiming at the zone centre, so a host scheduler can choose the walk direction (and with `faceByVelocity`, the facing). A zero heading falls back to the centre aim.
- **Roam axis lock (`roam.axis: MascotRoamAxis`)** — `"2d"` (default) roams and bounces in both axes, `"horizontal"` pins the motion to the X axis (`vy = 0` for the loop's whole life — floor pets), `"vertical"` pins it to the Y axis (`vx = 0` — wall crawlers). Accepted on `MascotRoamConfig.axis` (forwarded by `createRoam`) and `StartRoamOptions.axis`; `aimRoamVelocity` takes the axis as a 4th argument and forces the matching lock on a degenerate zone (zero height ⇒ horizontal, zero width ⇒ vertical). `resume(at, heading)` keeps the locked component at 0.
- **`menu.trigger: "right-click"`** — the radial/arc menu opens on the right mouse button (default stays `"click"`; `"hover"` unchanged). The `MenuTrigger` union grows to `"click" | "hover" | "right-click"`; the Rust `MenuTrigger` mirror moved to `#[serde(rename_all = "kebab-case")]` so `RightClick` serializes as `"right-click"` while the historical `"click"`/`"hover"` spellings are byte-identical. Drag-gesture disambiguation treats the right button the same as the left (drag vs. click-toggle threshold).
- **Hovered-item caption (K14, `menu.caption: boolean`)** — when `true`, the menu container renders exactly ONE `.orbitkit-caption` span mirroring the hovered/keyboard-focused enabled item's label and suppresses the per-item `::after` tooltips. Default `false` — absent keeps the rendered DOM byte-identical. Documented in `docs/api.md` / `docs/configuration.md`.
- **CSS theming tokens for radial items and captions** — item background/border/color/hover states and the caption are styled through custom properties (`--orbitkit-item-bg`, `--orbitkit-item-border`, `--orbitkit-item-color`, `--orbitkit-item-hover-*`, `--orbitkit-caption-bg/color`) with the previous visuals as fallback defaults, so hosts can re-theme the menu without overriding component CSS.
- **Horizontal arc captions & origin (K14 follow-up)** — `AnchorRect.position` ("top" | "bottom" | "left" | "right") now steers `resolveMenuOrigin`: left/right arcs anchor beside the mascot's vertical midpoint and captions get `orbitkit-caption-arc-left/-right` placement so they sit beside the items instead of colliding with the mascot.
- **`<Mascot />` `children` snippet slot** — hosts can render extra overlay elements (badges, effects) inside the mascot root, inheriting its positioning.
- **`prepare` script on `@orbitkit/ui`** (`"prepare": "pnpm build"`) — installing the package from a git URL builds `dist/` automatically.
- **Canvas sheets demo (starter)** — the starter demo renders the sheets mascot through the canvas engine and ships an updated showcase video.

### Fixed

- **`Mascot` (`kind: "sheets"`) clipped frames wider/taller than `size`** — the `overflow: hidden` root was a fixed `size`×`size` square; it now wraps the active frame (`frameWidth/Height × scale`), so wide run/jump strips render whole and the hit box follows the pose. `--mascot-size` still reflects `size`.
- **`Mascot` (`kind: "sheets"`) root no longer clips** — `overflow: visible` for sheets, set inline and by `.orbitkit-mascot--sheets` (so neither a consumer class nor a consumer `style` prop restores clipping); fractional-DPI rounding can no longer shave an edge column off a frame. Other kinds keep the stylesheet `overflow: hidden`, overridable by a class.
- **`sheetGeometry` snaps fractional `frameWidth`/`frameHeight` to whole pixels** (minimum 1; non-finite → 1) — off-grid frame steps bled a neighbouring frame's column in or cut an edge one.
- **`RadialMenu` ignores `::after` pseudo-element `transitionend`/`animationend`** when sequencing the open/close wave.

### Changed

- **`@orbitkit/ui` → `0.3.0`, `tauri-plugin-orbitkit` → `0.3.0`** — packages versioned in lockstep for the 0.3.0 release.
- **`RadialMenu` items are icon-only** — the label is never drawn inside the 44 px circle (it overflowed); it stays as `aria-label` and `title`, and a styled tooltip (`::after`, `content: attr(aria-label)`) shows it on `:hover` / `:focus-visible`, placed just outside the circle along the item's outward direction (`--orbitkit-radial-tip-x/y`, set inline). Items without a renderable icon draw an empty circle. The `.orbitkit-radial-label` class is gone.

## [0.2.0] — 2026-09-29

### Added

- **Sprite-sheet mascot (`mascot.kind: "sheets"`, K7)** — pixel-art sheet definitions (`sheets: Record<string, { src, frameWidth, frameHeight, frames, fps, loop? }>`) with integer `scale` (pixelated upscale), `anchor` (`bottom-center` | `center`), `faceByVelocity` mirroring, and state pools (`states: { pool, priority?, ttlMs? }`) driven by the pure `createMachine`/`hint`/`tick` mascot machine.
- **`menu.layout: "arc-anchor"` (K7)** — top-centred arc whose origin is resolved by `resolveMenuOrigin` at `menu.arc.headGap` px (default 12) above the mascot's top edge; per-item open/close stagger via `menu.stagger` (defaults 260/180/40 ms, centre→edges on open, edges→centre on close).
- **Inline SVG menu icons (K7)** — `MenuItem.icon` accepts `{ svg: string }`, sanitized via `sanitizeMenuIconSvg`.
- **Menu layout `"orbit" | "arc"` (K2-A1)** — optional `menu.layout: "arc"` with `menu.arc { position: "top" | "bottom" | "left" | "right", span 30..300 }`, pure `resolveMenuAngles` angle resolver (canonical vectors codified in `arc-vectors.json`), and `menu.animation: "spawn" | "none"` where `"none"` disables menu transitions; validated in `validateConfig` with a Rust config mirror.
- **Window fit & monitor work area (K9)** — `fitWindow` / `clampToWorkArea` (with `compensation {dx,dy}`) and the `mascot_monitor` command returning `{ workArea, scaleFactor }` for the monitor containing the mascot window centre; opt-in `windows.mascotWindow.fitContent`.
- **Click-through passthrough (K10)** — opt-in `windows.mascotWindow.passthrough` with `registerHitRegion`, ≤10 Hz cursor polling (default 150 ms), polling suspended while parked.
- **Anchored, parameterised popups (K11)** — `openPopup(id, { params, instanceKey })` with `{param}` URL-encoded substitution, `instanceKey` multi-instance labels `orbitkit-popup-{id}[-{instanceKey}]`, idempotent show+focus+re-anchor, `anchor: "mascot" | "center"`, URL allow-list (`app.allowedOrigins`), Rust `place_popup` pure placement, and `orbitkit://popup-shown`/`popup-closed` events.
- **Roam & drag-resume** — `startRoam`/`createRoam`/`createRoamDrag`: roaming inside a work-area corner zone, facing by horizontal velocity, drag pauses roaming and resumes around the drop point; hands setPosition only integer physical px.
- **Android in-app popups (K4/K5)** — `open_popup`/`close_popup` on Android drive an in-app popup sheet: shared `lookup_popup` (unknown id → `not_found`), native `bringToFront` reorders the activity to front and collapses the overlay menu, and `orbitkit://popup-open`/`popup-close` events reach the in-app webview; desktop unchanged.
- **Mascot window dragging & gesture state machine** — `startMascotDrag()` bridge helper calling the plugin `start_mascot_drag` command (native `window.start_dragging()` on desktop, no-op on mobile) and pure `createDragGesture` state machine disambiguating drag (> 4 px threshold) from click toggle, suppressing clicks during drag and collapsing open menus on drag start.
- **Park / do-not-disturb** — `setParked`/`onPark` (`orbitkit://park`), park-to-corner placement via `parkCornerPosition`/`createPark`.
- **Bubble & badge** — `<Bubble />` speech bubble and `<Badge />` unread-count components; `setBadge`/`onBadge` (`orbitkit://badge`).
- Starter example covering the full B1+B2 demo surface (sheets mascot, arc-anchor menu, roam, drag-resume, note/settings popups with anchors, bubble, badge, park).

### Changed

- `MENU_ITEM_ID_REGEX` widened to `^[a-z0-9][a-z0-9_.:-]{0,63}$` (K7, TS + Rust identical).
- Radial menu items animate with per-item stagger (centre→edges on open, edges→centre on close); the mascot window keeps a single fixed size across open/close (no native resize, no mascot jump).
- `@orbitkit/ui` and `tauri-plugin-orbitkit` versioned `0.2.0`.
- **Breaking**: `close_popup` takes the window `label` (K11 `orbitkit-popup-{id}` or `orbitkit-popup-{id}-{instanceKey}`, as reported by `listPopups` and the `orbitkit://popup-shown {label}` event) — 0.1.0 took the popup `id`; on desktop a bare popup id returns `not_found`; the Android arm still accepts a bare id (it adds the `orbitkit-popup-` prefix). `open_popup` takes `{id, params?, instanceKey?}` (K11 label-based popups).

### Fixed

- Mascot window re-clamps at monitor edges after roam/drag without native resize flicker (Design B fixed-size window).
- Roam `setPosition` rounding: only integer physical px are handed to the window; internal state stays fractional.

### Known limitations

- **Popup placement prefers above-RIGHT** (K11 contract text says above-LEFT). The CuteCare-port behaviour is documented in `docs/api.md` §1.2 and covered by unit tests.
- **Mixed-DPI Windows placement**: popup placement on Windows may be off by the scale ratio (newly created popups vs. re-opened ones use different coordinate units).
- **Coordinate-space switch**: macOS/Linux vs. Windows differ in where physical/logical coordinate spaces switch; there is no single authoritative unit source. This is documented in `docs/configuration.md` §2.1 but has **no unit test**.
- **Roam re-clamp delay**: at very slow roam speeds, a drop outside the roam zone can take up to ~5 ticks (~170 ms) before the first re-clamp.
- **Park vs. sleep race (narrow)**: a state hint arriving between the forced sleep and `parked = true` can replace the sleep state.
- **App-relative popup URLs reject `:` anywhere in the string**, not only in the scheme position, so a path containing a colon (e.g. `index.html?a=b:c`) is rejected as `invalid_config`.

---

## [0.1.0] - 2026-09-23

Initial release of the OrbitKit SDK.

### Added

#### Frontend (`@orbitkit/ui`)
- **`<Mascot />` Svelte 5 Component**:
  - Secure SVG rendering using data URLs (`data:image/svg+xml;charset=utf-8,...`) via `<img>` (K3-A3) to prevent script execution, DOM clobbering, and mXSS.
  - Frame-based CSS sprite sheet animations with configurable FPS, looping, row indexing, and OS reduced-motion detection.
  - Static image support (PNG, WebP, SVG).
- **`<RadialMenu />` Svelte 5 Component**:
  - Math-driven item positioning (`layoutItems`) supporting full 360-degree circles or custom angle arcs.
  - Configurable interaction triggers: `"click"` or `"hover"`.
  - Accessible keyboard navigation and outside-click dismissal.
- **Typed Configuration (Contract K2)**:
  - `defineConfig`: Identity helper providing TypeScript autocompletion.
  - `validateConfig`: Runtime validation enforcing item limits (1..12), regex identifier constraints (`^[a-z0-9][a-z0-9_-]{0,31}$`), and positive geometry dimensions.
  - `withDefaults`: Populates fallback values for optional configuration parameters.
- **Typed IPC Bridge**:
  - Non-Tauri safe wrappers: `showOverlay`, `hideOverlay`, `openPopup`, `closePopup`, `setMascotState`, `emitMenuAction`, `overlayPermission`, `requestOverlayPermission`, `isTauri`.
  - Event listeners: `onMenuAction` (`orbitkit://menu-action`) and `onMascotState` (`orbitkit://mascot-state`).
  - Structured error handling: `OrbitKitError` mapped strictly to four codes (`permission_denied`, `unsupported`, `not_found`, `invalid_config`).
- **Assets**:
  - Bundled default planet mascot asset exported at `@orbitkit/ui/assets/default-mascot.svg`.

#### Plugin (`tauri-plugin-orbitkit`)
- **Desktop Multi-Window Engine**:
  - Frameless, transparent mascot window (`orbitkit-mascot`) loaded at `index.html?orbitkit=mascot`.
  - Dynamic sizing calculation: $\max(\text{mascotSize}, 2 \times (\text{radius} + \text{itemSize})) + 16\text{ px}$.
  - Auxiliary popup window lifecycle management (`orbitkit-popup-*`).
  - Automated debug selftest hooks (`ORBITKIT_SELFTEST=1` and `ORBITKIT_SELFTEST_CONFIG=<json>`).
- **Android Native Overlay**:
  - Floating `WindowManager` view (`TYPE_APPLICATION_OVERLAY`) using `android.permission.SYSTEM_ALERT_WINDOW`.
  - Native Kotlin touch handling and radial button expansion.
  - Direct JNI bridge (`OrbitkitJniBridge`) delivering actions to Rust even when the Chromium WebView is throttled or suspended in the background.
  - Rust `OrbitkitExt` trait exposing `app.on_menu_action(...)` and `app.orbitkit()`.

#### Extension (`tauri-plugin-orbitkit-recorder`)
- Modular audio recording plugin illustrating the extension pattern with zero permission footprint on core OrbitKit.
- Android `OrbitkitRecorderService` microphone foreground service.
- Disk-backed atomic state persistence (`OrbitkitStatePersistence`) ensuring spool files survive OS Low Memory Killer (LMK) process termination.

#### Starter Example (`examples/starter`)
- End-to-end runnable Tauri v2 + Svelte 5 application.
- Demonstrates mascot state transitions (`idle` to `busy`), Notes and Settings popups, and native quit action.

#### Build Tools & CI
- `scripts/linux-desktop.sh`: Containerized Linux desktop compiler, Xvfb headless runner, screenshot capture, and automated scenario runner.
- Multi-platform GitHub Actions CI matrix for Linux, Windows, macOS, and Android.
