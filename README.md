# QELORA — macOS & Android Music Player

## ⬇️ Download

- **macOS (Apple Silicon, macOS 14.2+)**: [Download `QELORA-2.7.3.dmg`](https://github.com/esparvez113/QELORA/releases/download/v2.7.3/QELORA-2.7.3.dmg)
  - Open the `.dmg` and drag `QELORA.app` into `Applications`.
  - Rebuild `.app` or `.dmg` locally from source: `./build-app.sh` and `./build-dmg.sh`
- **Android (APK)**: [Download `QELORA-Android.apk`](https://github.com/esparvez113/QELORA/releases/download/v2.7.3/QELORA-Android.apk)
  - Open the `.apk` on your Android phone to install, or install via ADB.

---

# Spotytube — Spotify Desktop Experience for macOS (YouTube to MP3)

**Spotytube** is a full-featured macOS music application built directly to look, feel, and function like **Spotify Desktop**, streaming YouTube songs and music videos in pure **MP3 audio format** with zero video playback or video lag.

---

## 🎧 Highlights & Features

### 🟢 1. Authentic Spotify Desktop Aesthetic
- **Signature Spotify Green (`#1ed760`)**: Vibrant green accents for play buttons, liked songs, active tracks, and interactive sliders.
- **Classic 3-Column macOS Layout**:
  - **Left Sidebar**: Spotytube brand header, Primary Navigation (*Home*, *Search*), and *Your Library* with filter chips (*Playlists*, *Downloaded*, *History*), pinned *Liked Songs* (purple-blue gradient), and custom playlists.
  - **Top Bar**: Native macOS Traffic Lights integration, History Navigation buttons (`<` and `>`), and persistent centered search bar (*"What do you want to play?"* with `⌘K` shortcut).
  - **Main Stage**: Dynamic ambient backdrop aura adapting in real-time to currently playing album artwork.
  - **Bottom Player Bar**: 3-zone persistent playback bar with album cover art (expandable on hover), title, artist, Like heart, download button, playback controls, scrubber with time elapsed/remaining, lyrics toggle, queue toggle, volume slider, and fullscreen mode.

### ⚡️ 2. Pure MP3 YouTube Streaming Engine
- **Ultra-Fast Stream Startup (~3.5s)**: Direct audio stream pipeline with YouTube Android player client optimizations bypassing bot verification and 403 throttling.
- **Zero Video Playback**: Conserves bandwidth, CPU, and RAM by discarding video streams and extracting high-fidelity audio streams.
- **HTTP 206 Partial Content (Range Seeking)**: Drag the scrubber forward or backward instantly.
- **Automatic MP3 Caching**: Songs save to local disk cache (`~/Library/Caches/SpotifyYTMusic/tracks/`) so re-playing or scrubbing is instant with 0ms latency.
- **100% Offline Downloads**: One-click download button saves MP3 files directly to `~/Library/Application Support/SpotifyYTMusic/downloads/` for offline listening without internet.
- **Selectable Audio Quality**: Standard (128 kbps), High (192 kbps), or Ultra High (320 kbps).

### 🎤 3. Synced Lyrics & Visualizer
- **Spotify-Style Synced Lyrics**: Dedicated Lyrics View with auto-scrolling lines highlighting the current verse in bold white with dynamic album art backdrop.
- **Click-to-Seek**: Click on any lyric line to jump playback directly to that exact moment.
- **Animated 3-Bar Equalizer**: Active playing tracks in tables display real-time green equalizer waves.

### 🔍 4. Spotify Browse All & Instant Search
- **"Browse all" Genre Cards Grid**: 13 vibrant Spotify genre tiles (*Pop*, *Hip-Hop*, *Rock*, *Lo-Fi Chill*, *Indie*, *Dance/EDM*, *Focus*, *Workout*, *Sleep*, *Jazz*, *Quran Recitation*, *Hindi Lo-Fi*, *Bangla Lo-Fi*). Clicking any genre loads curated hits.
- **Top Result Card & Songs**: Live debounced search displays the Spotify "Top Result" card with large artwork and play button, top 4 songs, and full tracks table.

### 🍎 5. Native macOS Integration
- **Compiled Cocoa Application**: Packaged as `Spotytube.app` using Apple Swift and WebKit.
- **MediaSession API**: Shows album artwork, song title, and artist in macOS Control Center, Lock Screen, and keyboard media keys (<kbd>F7</kbd>, <kbd>F8</kbd>, <kbd>F9</kbd>).
- **macOS Keyboard Shortcuts**:
  - <kbd>Space</kbd>: Play / Pause
  - <kbd>⌘</kbd> + <kbd>→</kbd>: Next Track
  - <kbd>⌘</kbd> + <kbd>←</kbd>: Previous Track
  - <kbd>⌘</kbd> + <kbd>K</kbd> or <kbd>⌘</kbd> + <kbd>F</kbd>: Focus Search Bar
  - <kbd>M</kbd>: Mute / Unmute
  - <kbd>L</kbd>: Like / Unlike Song
  - <kbd>↑</kbd> / <kbd>↓</kbd>: Volume Up / Down
  - <kbd>Esc</kbd>: Exit Fullscreen / Close Modal

---

## 🚀 How to Run

### Option 1: Download & Install via Terminal (macOS Apple Silicon, 14.2+)

Run this command in **Terminal** to download `QELORA-2.7.3.dmg`, install `QELORA.app` to `/Applications`, and launch it:

```bash
curl -fL "https://github.com/esparvez113/QELORA/releases/download/v2.7.3/QELORA-2.7.3.dmg" -o ~/Downloads/QELORA-2.7.3.dmg && \
MNT=$(mktemp -d /tmp/qelora.XXXXXX) && \
hdiutil attach ~/Downloads/QELORA-2.7.3.dmg -nobrowse -readonly -mountpoint "$MNT" -quiet && \
rm -rf /Applications/QELORA.app && \
ditto "$MNT/QELORA.app" /Applications/QELORA.app && \
xattr -cr /Applications/QELORA.app && \
hdiutil detach "$MNT" -quiet && rmdir "$MNT" && \
open /Applications/QELORA.app
```

Or download only the `.dmg` to `~/Downloads` and open it manually:

```bash
curl -fL "https://github.com/esparvez113/QELORA/releases/download/v2.7.3/QELORA-2.7.3.dmg" -o ~/Downloads/QELORA-2.7.3.dmg && open ~/Downloads/QELORA-2.7.3.dmg
```

> If you already installed `QELORA.app` manually and macOS shows a Gatekeeper prompt, run:
> ```bash
> xattr -cr /Applications/QELORA.app && open /Applications/QELORA.app
> ```

### Option 2: Download Android APK via Terminal

Download `QELORA-Android.apk` to `~/Downloads`:

```bash
curl -fL "https://github.com/esparvez113/QELORA/releases/download/v2.7.3/QELORA-Android.apk" -o ~/Downloads/QELORA-Android.apk
```

Or install directly onto a connected Android device via ADB:

```bash
curl -fL "https://github.com/esparvez113/QELORA/releases/download/v2.7.3/QELORA-Android.apk" -o /tmp/QELORA-Android.apk && adb install -r /tmp/QELORA-Android.apk
```

### Option 3: Clone & Build from Source

Requires Apple Silicon macOS 14.2+ with Xcode Command Line Tools (`swiftc`) and `node`, `yt-dlp`, `ffmpeg` placed in `vendor/bin/`:

```bash
git clone https://github.com/esparvez113/QELORA.git
cd QELORA
./build-app.sh
open QELORA.app
```

---

## 🛠 Tech Stack

- **macOS Cocoa Wrapper**: Swift (`AppDelegate.swift`) embedding `WKWebView` with frameless window styling.
- **Backend Streaming Server**: Node.js (`server.js`) handling range requests, yt-dlp audio extraction, ffmpeg MP3 encoding, and lyrics aggregation.
- **Frontend Architecture**: Modern Vanilla JS (`app.js`) + High-performance CSS (`spotify.css`) with CSS custom properties.
