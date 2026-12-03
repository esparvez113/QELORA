# QELORA / Spotytube — Complete Feature List

A full-featured macOS music application built to look, feel, and function like **Spotify Desktop**, streaming YouTube songs and music videos in pure **MP3 audio format** with zero video playback or video lag. Packaged as a native Cocoa app (`QELORA.app`) with Swift/WebKit frontend and Node.js backend.

---

## 🎨 1. Authentic Spotify Desktop Aesthetic (macOS Native)

| Feature | Description |
|---------|-------------|
| **Signature Spotify Green (`#1ed760`)** | Vibrant green accents for play buttons, liked songs, active tracks, interactive sliders |
| **Classic 3-Column macOS Layout** | Left Sidebar (brand header, Navigation: Home/Search, Your Library with filter chips: Playlists/Downloaded/History, pinned Liked Songs with purple-blue gradient, custom playlists), Top Bar (native macOS Traffic Lights, History Navigation `<` `>`, persistent centered search bar "What do you want to play?" with `⌘K` shortcut), Main Stage (dynamic ambient backdrop aura adapting real-time to currently playing album artwork), Bottom Player Bar (3-zone persistent playback bar with album cover art expandable on hover, title, artist, Like heart, download button, playback controls, scrubber with time elapsed/remaining, lyrics toggle, queue toggle, volume slider, fullscreen mode) |
| **Liquid Glass / Frosted Glass UI** | Modern glassmorphism with `backdrop-filter: blur()`, semi-transparent panels, smooth Apple-style glass fade behind search bar |
| **Adaptive Theme (Light/Dark/Auto)** | Matches macOS system appearance automatically or manual Light/Dark toggle; instant Dock icon swap (white in Light, dark in Dark) |
| **Custom Accent Colors** | 5 swatches: Green (default), Blue, Red, Violet, Amber — applied globally to buttons, sliders, active states |
| **Ambient Album Art Aura** | Soft album-tinted wash behind top of window, extracted from dominant artwork colors via ffmpeg |
| **Bouncy Spring Navigation Pill** | Vertical liquid-glass navbar with animated spring pill that bounces on view switch |
| **Fullscreen Mode** | Native macOS fullscreen with floating mini-player bar always accessible |

---

## ⚡️ 2. Pure MP3 YouTube Streaming Engine (Zero Video)

| Feature | Description |
|---------|-------------|
| **Ultra-Fast Stream Startup (~3.5s)** | Direct audio stream pipeline with YouTube Android player client optimizations bypassing bot verification and 403 throttling |
| **Zero Video Playback** | Conserves bandwidth, CPU, RAM by discarding video streams; extracts high-fidelity audio only |
| **HTTP 206 Partial Content (Range Seeking)** | Drag scrubber forward/backward instantly with byte-range requests |
| **Automatic MP3 Caching** | Songs save to local disk cache (`~/Library/Caches/SpotifyYTMusic/tracks/`) so re-playing or scrubbing is instant with 0ms latency |
| **100% Offline Downloads** | One-click download saves MP3 files to `~/Library/Application Support/SpotifyYTMusic/downloads/` for offline listening without internet |
| **Selectable Audio Quality** | Adaptive (Fast Start → High), Data Saver (64 kbps), Standard (128 kbps), High (192 kbps), Ultra (320 kbps) |
| **Adaptive Fast-Start → HQ Upgrade** | Starts instantly at low bitrate (64k), silently upgrades to High Quality (192k/320k) in background; seamless crossfade with zero glitch |
| **Seamless HQ Crossfade** | AAC (HLS) → AAC crossfade via `HlsJobManager` without restarting playback; fallback to MP3 stream if HLS fails |
| **Proactive Queue Preloader** | Prefetches next 3 tracks in HQ sequentially (non-competing) so upcoming songs start instantly |
| **Hover URL Prewarmer** | Resolves direct YouTube stream URL on hover for instant start on click |
| **Self-Contained Binaries** | Bundled `yt-dlp`, `ffmpeg`, `node` in `vendor/bin/` — zero external dependencies |
| **YouTube InnerTube API (iOS/VisionOS clients)** | ~300ms direct stream URL resolution for all qualities in one shot; bypasses yt-dlp for speed |
| **Smart VisionOS Client** | Uses VisionOS 1.02 client for Shorts vertical video (crisp H.264 480p/360p/720p + highest AAC audio) |

---

## 🎤 3. Synced Lyrics & Visualizer

| Feature | Description |
|---------|-------------|
| **Spotify-Style Synced Lyrics** | Dedicated Lyrics View with auto-scrolling lines highlighting current verse in bold white with dynamic album art backdrop |
| **Click-to-Seek** | Click any lyric line to jump playback directly to that exact moment |
| **Animated 3-Bar Equalizer** | Active playing tracks in tables display real-time green equalizer waves (bass/mid/treble) |
| **Multi-Source Lyrics Aggregation** | LRCLIB (synced + plain), YouTube native timed captions (json3 → LRC), lyrics.ovh fallback |
| **Smart Metadata Cleaning** | Strips "Official Video", "(Lyrics)", "ft. Artist", "Slowed+Reverb", "Nightcore", "Remix", "Topic" suffixes for accurate matching |
| **Timestamp Auto-Scaling** | Detects Slowed+Reverb / Sped-Up versions and scales LRC timestamps so vocals stay locked |
| **Playful Lyrics Stage (Native Metal)** | Full-screen native macOS window (SwiftUI + Metal) with animated synced lyrics, album art backdrop, particle effects — runs at 120 FPS |
| **Lyrics Panel in Now Playing** | Inline lyrics panel with scrollable synced/plain text |

---

## 🔍 4. Spotify "Browse All" & Instant Search

| Feature | Description |
|---------|-------------|
| **Genre Cards Grid (13 genres)** | Pop, Hip-Hop, Rock, Lo-Fi Chill, Indie & Alt, Dance/EDM, Deep Focus, Workout, Sleep & Ambient, Jazz & Blues, Quran Recitation, Hindi Lo-Fi, Bangla Lo-Fi — each with custom color & curated query |
| **Top Result Card** | Large artwork + play button for #1 search result |
| **Live Debounced Search** | Type-to-search with 300ms debounce; shows songs, artists, albums |
| **Mood Photo Cards** | Visual mood cards: Chill, Indie, Electronic, Focus (with custom Figma artwork) |
| **Recent Searches Pills** | Persistent recent search history with one-tap re-search |
| **Search Mic Button** | "Surprise mood" — random mood-based discovery |

---

## 🍎 5. Native macOS Integration

| Feature | Description |
|---------|-------------|
| **Compiled Cocoa Application** | Packaged as `QELORA.app` using Apple Swift + WebKit (WKWebView) with frameless window styling |
| **MediaSession API** | Shows album artwork, song title, artist in macOS Control Center, Lock Screen, and keyboard media keys (F7/F8/F9) |
| **Keyboard Shortcuts** | Space: Play/Pause, `⌘→`: Next, `⌘←`: Previous, `⌘K`/`⌘F`: Focus Search, `M`: Mute, `L`: Like/Unlike, `↑/↓`: Volume, `Esc`: Exit Fullscreen/Close Modal |
| **Native Titlebar Drag Region** | Custom draggable area (excluding centered search bar and traffic lights) with double-click to zoom |
| **Menu Bar App** | Status item with Play/Pause, Next/Previous, Beat Glow toggle, Playful Lyrics, Quit |
| **System Appearance Observer** | Reacts live to macOS Light/Dark mode changes; updates Dock icon instantly |
| **CoreAudio Output Device Picker** | Native macOS audio device list (AirPods, Bluetooth, USB, Speakers) with type icons; one-click switch |
| **Adaptive Dock Icon** | White icon in Light mode, dark icon in Dark mode |

---

## 🌈 6. Beat Glow — Metal 120 FPS Ambient & Laser Lighting (Unique Killer Feature)

| Feature | Description |
|---------|-------------|
| **5 Visual Styles** | **Aurora** (iridescent waves), **Laser** (circular rim), **Pulse** (ambilight), **Corners** (liquid orbs), **Sides** (prism bars) |
| **2 Motion Modes** | **Music** (audio-reactive, beats drive animation) / **Steady** (calm continuous glow, no audio needed) |
| **Zero-Permission Beat Map DSP** | Computes 50 fps 3-band Biquad (Bass/Mid/Treble) + Beat Transient Punch directly from QELORA's own Music & Shorts audio in ~50-150ms — **zero OS permission prompts!** |
| **Optional CoreAudio Process Tap** | Opt-in system-wide audio capture (requires Screen & System Audio Recording permission) for reacting to *any* Mac audio |
| **Album Artwork Color Extraction** | Real-time dominant color palette extraction (accent, deep, colourful) via 36×36 downsample + hue bucketing + vibrancy boost |
| **Custom Color Override** | User-picked primary/secondary hex colors |
| **Lock Screen Glow** | Continues animating while Mac is locked (toggle) |
| **Thickness & Brightness Sliders** | 15–100% granular control |
| **Preview Mode** | 4.5s rhythmic 120 BPM preview works even while paused |
| **Floating Controls Panel** | Native SwiftUI window with live style/motion/thickness/brightness/color controls |
| **Works for Shorts Too** | Beat Glow reacts to Shorts vertical video playback (Music mode) |
| **120 FPS Metal Rendering** | `EdgeGlow` (Metal shaders) + `GlowRimMetal` (circular laser rim) — buttery smooth on Apple Silicon |

---

## 📱 7. Short Songs (YouTube Shorts–Style Vertical Video Clips)

| Feature | Description |
|---------|-------------|
| **Dual-Video Zero-Gap Swap Deck** | Two `<video>` elements (active + preloaded standby) for instant next/prev transitions |
| **VisionOS Client Vertical MP4** | Crisp H.264 (avc1) 360p–720p + highest AAC audio group; filtered HLS manifest |
| **Native HLS for Shorts** | `/api/short-hls` serves filtered single-stream HLS (avc1 video + one audio group) for zero-sync-lag |
| **Pull-to-Refresh** | Drag down like YouTube/Instagram to refresh feed |
| **Auto-Scroll (Infinity Loop)** | Continuous vertical feed; toggle ON/OFF (repeat current clip when OFF) |
| **Mute/Sound Toggle** | Top-right speaker button (persists per session) |
| **Vertical Action Rail** | Like (heart), Auto-Scroll (∞/repeat-1), Full Song (opens in player), Artist (opens artist view) — icon-only, zero labels |
| **Bottom Overlay Info** | Title, artist, view count pill, progress bar |
| **Up/Down Clip Steppers** | Borderless solid filled arrow buttons (no counter) |
| **Never-Watched Guarantee** | Persistent `watched_shorts.json` tracks 1500 video IDs + 700 fuzzy title tokens; multi-wave discovery (Wave 1: 4 searches, Wave 2: +4 if <12 clips) |
| **Beat Glow + Beat Map for Shorts** | Zero-permission DSP computes beat map from Short audio; Beat Glow activates immediately |
| **Proactive HLS Warmup** | Pre-fetches HLS manifests + InnerTube audio URLs for top 5 clips on feed load |
| **Curated Viral Query Deck** | 50+ hardcoded aesthetic/viral queries rotated with seed offset + history tracking for fresh feed every open |

---

## 📚 8. Library & Collections

| Feature | Description |
|---------|-------------|
| **Merged Library View (Heart Tab)** | Segmented control: **Liked Songs** + **Downloaded (Offline)** in one unified Library |
| **Liked Songs Table** | Full Apple-style track table: Title, Artist, Added date (relative), Duration; play all, smart shuffle |
| **Downloaded Table** | Offline tracks with "Available offline" badge; play all, shows file status |
| **Followed Artists Library** | Dedicated Artists view: add any artist to follow, grid of artist cards with avatar, shuffle all followed |
| **Artist Profile & Full Catalog** | Click any artist name → dedicated view: hero avatar, stats, "Liked" section, complete song catalog (Official / Lyrics-Lo-Fi / Hits sets, deduplicated, scored) |
| **Custom Playlists** | 3 built-in: Liked Songs (special), Lo-Fi Chill & Focus, Energy Boost & Gym |
| **History Tracking** | Recently played persists across sessions; powers Home "Recently Played" and personalized recommendations |
| **Smart Shuffle** | Vibe-matched discovery prioritizing Lyrics/Lo-Fi/Slowed+Reverb/Followed Artists |

---

## 🎵 9. Personalization & Discovery Engine

| Feature | Description |
|---------|-------------|
| **Daily Mix Hero Banner** | Dynamic "Made for You" hero with rotating background, play mix button, personalized subtitle |
| **Personalized Home Feed** | Builds query plan from History + Favorites + Downloads + Followed Artists + explicit preferences (genres/artists/listening pace) |
| **Language Detection** | Hindi, Bangla, Punjabi, Urdu, Arabic, Korean, Spanish — from track metadata |
| **Vibe Detection** | Quran, Lo-Fi, Slowed+Reverb, Mashup, Romantic, Acoustic, Indie, Electronic, Hip-Hop, Rock, Workout, Pop |
| **Followed Artists Priority** | Followed artists get highest weight in personalized queries; lyrics/lo-fi variants always included |
| **Mood Filter Bar (Home)** | Pills: For You, Trending, Lofi Hindi, Lofi Bangla, Lofi English, Quran — loads curated shelves |
| **Smart Shuffle API** | `/api/smart-shuffle` — seed track + history + followed artists → vibe-matched fresh tracks with Lyrics/Lo-Fi/Followed boost |
| **Similar Songs Queue** | `/api/similar` — builds vibe/language plan from seed track, interleaves 2 query sets, boosts followed/lyrics/lo-fi |
| **Browse Genre Feeds** | 13 genre endpoints with mood-specific queries |

---

## 🎛 10. Ambient Sound Effects Mixer

| Feature | Description |
|---------|-------------|
| **4 Preset Scenes** | Rainy Lo-Fi Cafe, Midnight Ocean, Cozy Cabin, Deep Focus |
| **Per-Effect Volume Sliders** | Individual level control for each ambient layer |
| **Master Volume** | Global mix level |
| **Turn All Off** | One-click stop |

---

## 🔗 11. QELORA Connect — Spotify Connect–Style Remote Playback

| Feature | Description |
|---------|-------------|
| **LAN UDP Discovery** | Android QELORA finds Mac instantly with 1 tap (broadcast `QELORA_DISCOVER` on port 54322) |
| **QR Code Pairing** | Native `qelora://connect?host=IP:PORT&token=XXX` deep-link opens Android app directly (zero browser) |
| **6-Digit Pair Code** | Manual entry fallback |
| **Real-Time State Sync (SSE)** | Server-Sent Events: playback state, queue, volume, shuffle, repeat, current time — sub-100ms latency |
| **Remote Commands** | Play/Pause, Next/Prev, Seek, Volume, Shuffle, Repeat, Queue management from phone |
| **CoreBluetooth (BLE) Peripheral** | Optional: Mac advertises as BLE peripheral; Android scans, reads pair info, writes commands — **lazy start only when user opens Connect → Bluetooth** (zero Bluetooth prompt on launch) |
| **Multi-Remote Support** | Multiple phones can connect simultaneously; host sees active remote count |
| **Standalone Mobile Controller** | `/remote` page — full mobile-optimized controller (playback, queue, volume, search) |

---

## 🎚 12. Audio & Playback Controls

| Feature | Description |
|---------|-------------|
| **Floating Mini-Player Bar** | Persistent bottom bar: cover art (hover expand), title, artist, like, download, shuffle, prev, play/pause (large green), next, repeat, scrubber with time, queue toggle, volume slider, fullscreen |
| **Now Playing View** | Full-screen split layout: large artwork left, controls right — transport, quality badge, scrubber with buffer visualization, up-next card, lyrics panel, queue drawer |
| **Queue Drawer** | Side drawer: now playing cover, next up list with drag-to-reorder (implied), clear queue |
| **Repeat Modes** | Off / All / One (with "1" badge) |
| **Shuffle Modes** | Off / Shuffle / Smart Shuffle (✦ badge) |
| **Volume Slider** | Click track or drag thumb; mute button with icon toggle |
| **Crossfade on HQ Upgrade** | Seamless AAC→AAC crossfade (no gap, no restart) |

---

## ⚙️ 13. Redesigned Apple-Grade Settings (4 Categories)

| Category | Settings |
|----------|----------|
| **Visuals & Beat Glow** | Beat Glow studio card (always visible): toggle, 5 style cards with miniature glowing thumbnails, Motion (Music/Steady), Thickness, Brightness, Custom Colors (Primary/Secondary), Lock Screen, System Audio Capture, Preview, Floating Panel, Open Playful Lyrics; Appearance: Theme (Auto/Light/Dark segmented), Accent Color swatches, Ambient Aura toggle |
| **Audio & Offline** | Audio Quality (Adaptive/Data Saver/Standard/High/Ultra), Auto-Download Favourites, Offline Library (count + size), Clear Cache, Manage Disliked Songs (list with undo) |
| **Account & Taste** | YouTube Account (connect channel, shows avatar/name/handle, disconnect), Favorite Artists input (comma-separated), Save Preferences |
| **Connect & Privacy** | LAN Discovery (shows IP/port/token/pair code/QR), Bluetooth (lazy BLE start), Remote Devices list, Privacy toggles |

---

## 🛠 14. Technical Architecture

| Layer | Technology |
|-------|------------|
| **macOS Wrapper** | Swift 5.9+, Cocoa, WebKit (WKWebView), CoreAudio, CoreBluetooth, SwiftUI (Beat Glow, Lyrics Stage) |
| **Backend Streaming Server** | Node.js 20+ (HTTP server, HLS job managers, yt-dlp/ffmpeg orchestration, InnerTube API clients) |
| **Frontend** | Vanilla ES6+ JS (`app.js` ~4000 lines), High-performance CSS (`spotify.css` with CSS custom properties), Single-page app with 10 views |
| **Audio Pipeline** | yt-dlp (VisionOS/Android/iOS clients) → ffmpeg (AAC/HLS or MP3) → HTTP 206 range server |
| **Data Persistence** | JSON files in `~/Library/Application Support/SpotifyYTMusic/` (favorites, playlists, history, settings, account, downloads, disliked, artists, watched_shorts, playback) |
| **Caching** | In-memory caches: search (15 min), stream URLs (3 hr), colors, beat maps (30 min), short media (45 min), InnerTube player (25 min) |
| **Self-Contained** | Bundled `node`, `yt-dlp`, `ffmpeg` in `vendor/bin/` + macOS app `Contents/Resources/bin/` |

---

## 📦 15. Build & Distribution

| Item | Details |
|------|---------|
| **Build Script** | `./build-app.sh` — compiles Swift, bundles binaries, creates `QELORA.app` |
| **Run Options** | `open QELORA.app` or `npm run app` (build + open) |
| **Android APKs** | `QELORA-Android.apk` (main), `Spotytube-Android.apk` (legacy) with native media controller, QR scanner, ambient audio engine |
| **Keystores** | `qelora-release.keystore`, `spotytube-release.keystore` |

---

## 🎯 Summary: What Makes This Unique

1. **Spotify Desktop Clone** — Pixel-perfect 3-column layout, green accent, liquid glass UI, ambient aura
2. **Pure Audio Streaming** — Zero video, ~3.5s startup, adaptive HQ upgrade, offline MP3 downloads
3. **Beat Glow (Metal 120 FPS)** — Native ambient lighting around display edges/notch, 5 styles, zero-permission DSP, album color extraction
4. **Playful Lyrics Stage** — Full-screen Metal-animated synced lyrics with particle effects
5. **Shorts Vertical Feed** — YouTube Shorts style with dual-video swap, never-watched guarantee, Beat Glow sync
6. **QELORA Connect** — Spotify Connect-style remote control via LAN/BLE + QR deep-link
7. **Personalization Engine** — Language/vibe detection, followed artists priority, smart shuffle, daily mix
8. **Native macOS Integration** — MediaSession, keyboard shortcuts, CoreAudio device picker, adaptive Dock icon, menu bar
9. **Self-Contained** — Zero external dependencies; bundled binaries
10. **Cross-Platform Core** — Same Node.js backend powers macOS app + Android APK