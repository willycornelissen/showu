# ShowU

A Loom-style desktop screen recorder with a circular webcam face bubble that saves universal H.264 + AAC `.mp4` videos directly to your Desktop (`/home/willy/Desktop`).

## Launch

```bash
./start.sh
# or
npm start
```

## Features

- **Screen & Window Capture (Wayland & X11)**: Uses Electron `WebRTCPipeWireCapturer` and the GNOME Wayland ScreenCast portal (`xdg-desktop-portal`), with a built-in thumbnail picker fallback on multi-source X11 sessions.
- **Circular Face Bubble**: Real-time anti-aliased circular webcam overlay with centered 1:1 square crop, drop shadow, customizable border ring (`White`, `Violet`, `None`), mirror toggle, size presets (`S` / `M` / `L`), corner presets, and direct drag-anywhere repositioning on the preview stage.
- **Background-Safe Recording**: Driven by an off-main-thread Web Worker ticker and `backgroundThrottling: false`, so recording continues smoothly even when ShowU auto-minimizes.
- **Live Controls & System Tray**: Pause/Resume, Stop & Save MP4, Discard, live camera toggle, and live microphone mute from either the window or the system tray icon.
- **Desktop MP4 Export**: Automatically converts recorded footage via FFmpeg (`libx264`, `yuv420p`, `aac`, `+faststart`) into `ShowU-YYYY-MM-DD_HH-MM-SS.mp4` on your Desktop.

## Verification

```bash
npm test   # Unit tests + real FFmpeg WebM-to-MP4 integration tests
npm run smoke  # Electron launch & preload/MediaRecorder smoke test
```

## Build Executables

```bash
npm run dist:linux  # Generates .AppImage and .deb in dist/
npm run dist:win    # Generates Windows .exe (NSIS installer + portable) in dist/
```

> **Note:** `ffmpeg-static` downloads the binary for the host OS during `npm install`. To bundle `ffmpeg.exe` inside the Windows build, run `npm install` and `npm run dist:win` on Windows (or in a Windows CI runner). Cross-building Windows installers from Linux also requires `wine` for icon/resource editing.
