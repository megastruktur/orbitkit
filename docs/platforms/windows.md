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

The collapsed mascot therefore sits inside a transparent native rect that reserves space for
the menu. On Windows this is more than cosmetic: WebView2 has no per-pixel alpha hit-testing,
so the invisible margin intercepts clicks aimed at windows underneath, and the K10
`WS_EX_TRANSPARENT | WS_EX_LAYERED` passthrough toggle is unreliable there — it glitches
composition and still does not give per-pixel hit-testing (tauri#2090, wails#6088,
tauri#15947). A permanently oversized transparent window is therefore the wrong shape for
Windows, not just an aesthetic detail.

### 5.2 Tauri v2 supports runtime resizing — OrbitKit ships it as `fitContent`

Windows can be resized and moved at runtime in Tauri v2, including transparent, undecorated,
`always_on_top`, `skip_taskbar` overlays (the mascot window attribute set from
[section 1](#1-transparency--frameless-windowing)). Both directions are used in OrbitKit today:

- Rust: `show_overlay` re-applies `set_size` / `set_position` (`LogicalSize` /
  `LogicalPosition`) on an existing window — `desktop.rs`.
- JS guest code: `getCurrentWindow().setSize(new LogicalSize(w, h))` /
  `setPosition(...)` — this is what the starter's mascot view does per state
  (`examples/starter/src/views/MascotView.svelte`, `applyWindowFit`).

MEGA-240 (starter, release 0.4.0) turns this into a per-state contract, enabled by the
config flag `windows.mascotWindow.fitContent` (default `false`):

- **Collapsed** — the window fits the visible content: the mascot plus any visible
  transient content (bubble/badge). No invisible margin, so nothing blocks neighbouring
  apps even where passthrough misbehaves.
- **Menu open** — the window grows to the open-menu union (mascot + arc + pad) **before**
  the spawn animation plays, so the wave never clips.
- **Menu close** — the window shrinks **after** the closing animation has fully finished,
  so the converging discs never clip.
- The mascot is pinned bottom-centre inside the window by CSS, and each fit keeps the
  mascot fully inside the window at every native-call boundary; the fit is clamped into the
  monitor work area. See `examples/starter/src/lib/windowFit.ts` for the model and its
  history (including the macOS one-frame blink between separate `setSize`/`setPosition`
  calls that this design avoids).

### 5.3 Recipe for host applications (e.g. Transcripter)

1. Use OrbitKit `>= 0.4.0` (MEGA-240 landed in 0.4.0).
2. Enable the flag in the OrbitKit config:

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

With `fitContent: true` the collapsed window equals the mascot-sized rect and grows by the
menu size only while the radial menu is open — the behaviour requested for the Solarburn PC
build. The starter example (`examples/starter/src/orbitkit.config.json`) shows a working
configuration.

### 5.4 Disabling user edge-resize

The mascot window is created without an explicit `resizable` flag, so tao's default
(`resizable: true`) applies: on Windows an undecorated window exposes invisible edge zones
that drag-resize it (`WM_NCHITTEST` border handling in tao). Programmatic resizing is
unaffected by this flag — `set_inner_size` never consults it — so the overlay can be locked
against user resizes without losing `fitContent`:

- Guest code today: `await getCurrentWindow().setResizable(false)` (maps to
  `plugin:window|set_resizable`; available in Rust as `WebviewWindow::set_resizable`).
- Plugin gap: `MascotWindowConfig` has no `resizable` field yet, so the flag cannot be set
  declaratively in config; a follow-up may add `windows.mascotWindow.resizable`
  (builder `.resizable(...)`) with a default of `false` for the mascot overlay.
