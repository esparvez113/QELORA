import Cocoa
import SwiftUI
import Combine
import MetalKit

// =============================================================================
// LyricsController — Connects QELORA Playback, Cache, LRCLIB & Metal Engine
// =============================================================================
public final class LyricsController: ObservableObject {
    public let settings = LyricsSettings()

    public var trackTitle: String = "Playful Lyrics Stage"
    public var trackArtist: String = "QELORA"
    public var isPlaying: Bool = false
    public var status: LyricsStatus = .none
    @Published public var showInspector: Bool = false
    @Published public var hoveringChrome: Bool = true

    public weak var engine: LyricsEngine?
    public var onTransportAction: ((String) -> Void)?
    public var beatStrengthProvider: (() -> Float)?

    public private(set) var currentTrackId: String = ""
    public var hasSyncedLyrics: Bool { (pendingSynced?.isEmpty == false) }
    public var hasLoadedLyrics: Bool { (pendingSynced?.isEmpty == false) || (pendingPlain?.isEmpty == false) || pendingInstrumental }
    private var currentTrackKey: String = ""
    private var pendingSynced: String?
    private var pendingPlain: String?
    private var pendingInstrumental: Bool = false
    private var pendingDuration: Double = 210
    private var pendingArtworkURL: String?
    private var lastKnownPosition: Double = 0
    private var lastKnownPlaying: Bool = false
    private var activeFetchTask: URLSessionDataTask?
    private var fallbackFetchWork: DispatchWorkItem?
    private var demoTimer: Timer?
    private var demoPos: Double = 0
    private var hasRealTrack: Bool = false

    public init() {}

    public func attachEngine(_ eng: LyricsEngine?) {
        self.engine = eng
        eng?.beatStrengthProvider = beatStrengthProvider
        eng?.onStatusChange = { [weak self] st in
            DispatchQueue.main.async { self?.status = st }
        }
        if let art = pendingArtworkURL {
            eng?.updateCoverArtwork(urlString: art)
        }
        if hasRealTrack {
            eng?.clock.reset(position: lastKnownPosition, isPlaying: lastKnownPlaying)
            if pendingInstrumental || (pendingSynced?.isEmpty == false) || (pendingPlain?.isEmpty == false) {
                eng?.setLyrics(syncedRaw: pendingSynced, plainRaw: pendingPlain, instrumental: pendingInstrumental, trackDuration: pendingDuration)
            } else {
                eng?.setStatus(status == .none ? .loading : status)
            }
        } else {
            loadInteractiveDemoIfIdle()
        }
    }

    public func updatePlaybackClock(position: Double, isPlaying: Bool) {
        self.isPlaying = isPlaying
        self.lastKnownPosition = max(0, position)
        self.lastKnownPlaying = isPlaying
        if hasRealTrack {
            stopDemoLoop()
            engine?.clock.syncPlayback(position: position, isPlaying: isPlaying)
        }
    }

    public func updateTrack(trackId: String = "",
                            title: String,
                            artist: String,
                            artworkURL: String?,
                            duration: Double,
                            syncedLyrics: String?,
                            plainLyrics: String?,
                            lyricsLoaded: Bool = false,
                            position: Double? = nil,
                            isPlaying: Bool? = nil) {
        let cleanTitle = title.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !cleanTitle.isEmpty else { return }
        hasRealTrack = true
        stopDemoLoop()

        if let p = position { lastKnownPosition = max(0, p) }
        if let pl = isPlaying {
            lastKnownPlaying = pl
            self.isPlaying = pl
        }

        let key = LyricsCache.shared.makeKey(title: cleanTitle, artist: artist)
        let effectiveId = trackId.isEmpty ? key : trackId
        let isNewTrack = (effectiveId != currentTrackId) || (key != currentTrackKey)

        self.trackTitle = cleanTitle
        self.trackArtist = artist.isEmpty ? "QELORA" : artist
        self.pendingDuration = duration > 10 ? duration : 210
        self.pendingArtworkURL = artworkURL

        if isNewTrack {
            // Immediately wipe stale lyrics, cancel previous song fetch, reset clock & update cover!
            activeFetchTask?.cancel()
            activeFetchTask = nil
            fallbackFetchWork?.cancel()
            fallbackFetchWork = nil
            currentTrackId = effectiveId
            currentTrackKey = key
            pendingSynced = nil
            pendingPlain = nil
            pendingInstrumental = false
            lastKnownPosition = position ?? 0
            status = .loading
            engine?.resetForNewTrack(artworkURL: artworkURL, startPosition: lastKnownPosition, isPlaying: lastKnownPlaying)
        } else {
            engine?.updateCoverArtwork(urlString: artworkURL)
        }

        let incomingSynced = syncedLyrics?.trimmingCharacters(in: .whitespacesAndNewlines)
        let incomingPlain = plainLyrics?.trimmingCharacters(in: .whitespacesAndNewlines)

        if let s = incomingSynced, !s.isEmpty {
            activeFetchTask?.cancel()
            activeFetchTask = nil
            fallbackFetchWork?.cancel()
            fallbackFetchWork = nil
            // Skip redundant re-parse if exact same synced lyrics already active
            if !isNewTrack && pendingSynced == s && status == .synced {
                engine?.clock.syncPlayback(position: lastKnownPosition, isPlaying: lastKnownPlaying)
                return
            }
            pendingSynced = s
            pendingPlain = incomingPlain
            pendingInstrumental = false
            LyricsCache.shared.put(CachedLyricsEntry(trackKey: key, syncedLyrics: s, plainLyrics: incomingPlain, instrumental: false, cachedAt: Date().timeIntervalSince1970))
            engine?.setLyrics(syncedRaw: s, plainRaw: incomingPlain, instrumental: false, trackDuration: pendingDuration)
            engine?.clock.syncPlayback(position: lastKnownPosition, isPlaying: lastKnownPlaying)
            return
        }

        if let p = incomingPlain, !p.isEmpty {
            activeFetchTask?.cancel()
            activeFetchTask = nil
            fallbackFetchWork?.cancel()
            fallbackFetchWork = nil
            if !isNewTrack && pendingPlain == p && status == .plain {
                engine?.clock.syncPlayback(position: lastKnownPosition, isPlaying: lastKnownPlaying)
                return
            }
            pendingSynced = nil
            pendingPlain = p
            pendingInstrumental = false
            LyricsCache.shared.put(CachedLyricsEntry(trackKey: key, syncedLyrics: nil, plainLyrics: p, instrumental: false, cachedAt: Date().timeIntervalSince1970))
            engine?.setLyrics(syncedRaw: nil, plainRaw: p, instrumental: false, trackDuration: pendingDuration)
            engine?.clock.syncPlayback(position: lastKnownPosition, isPlaying: lastKnownPlaying)
            return
        }

        // If JS already completed /api/lyrics and confirmed notFound, clear & show notFound immediately!
        if lyricsLoaded {
            activeFetchTask?.cancel()
            activeFetchTask = nil
            fallbackFetchWork?.cancel()
            fallbackFetchWork = nil
            if !hasLoadedLyrics {
                pendingSynced = nil
                pendingPlain = nil
                pendingInstrumental = false
                status = .notFound
                engine?.setStatus(.notFound)
            }
            return
        }

        // Check local disk LyricsCache (v2) for instant repeat playback
        if let cached = LyricsCache.shared.get(key: key),
           cached.instrumental || (cached.syncedLyrics?.isEmpty == false) || (cached.plainLyrics?.isEmpty == false) {
            pendingSynced = cached.syncedLyrics
            pendingPlain = cached.plainLyrics
            pendingInstrumental = cached.instrumental
            engine?.setLyrics(syncedRaw: cached.syncedLyrics, plainRaw: cached.plainLyrics, instrumental: cached.instrumental, trackDuration: pendingDuration)
            engine?.clock.syncPlayback(position: lastKnownPosition, isPlaying: lastKnownPlaying)
            return
        }

        // Let JS's in-flight /api/lyrics deliver first; schedule Swift fallback fetch after 1.5s if still loading
        engine?.setStatus(.loading)
        if fallbackFetchWork == nil && activeFetchTask == nil {
            let work = DispatchWorkItem { [weak self] in
                guard let self = self, self.currentTrackId == effectiveId, !self.hasLoadedLyrics else { return }
                self.fallbackFetchWork = nil
                self.fetchFromLocalServer(trackId: effectiveId, title: cleanTitle, artist: artist, duration: self.pendingDuration, key: key)
            }
            fallbackFetchWork = work
            DispatchQueue.main.asyncAfter(deadline: .now() + 1.5, execute: work)
        }
    }

    private func fetchFromLocalServer(trackId: String, title: String, artist: String, duration: Double, key: String) {
        activeFetchTask?.cancel()
        var comps = URLComponents(string: "http://127.0.0.1:54321/api/lyrics")
        comps?.queryItems = [
            URLQueryItem(name: "id", value: trackId),
            URLQueryItem(name: "title", value: title),
            URLQueryItem(name: "artist", value: artist),
            URLQueryItem(name: "duration", value: String(Int(round(duration))))
        ]
        guard let url = comps?.url else {
            engine?.setStatus(.unavailable)
            return
        }
        let task = URLSession.shared.dataTask(with: url) { [weak self] data, _, err in
            DispatchQueue.main.async {
                guard let self = self, self.currentTrackId == trackId, self.currentTrackKey == key else { return }
                self.activeFetchTask = nil
                if let urlErr = err as? URLError, urlErr.code == .cancelled { return }
                if err != nil {
                    if !self.hasLoadedLyrics { self.engine?.setStatus(.unavailable) }
                    return
                }
                guard let data = data,
                      let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
                    if !self.hasLoadedLyrics { self.engine?.setStatus(.notFound) }
                    return
                }
                let found = obj["found"] as? Bool ?? false
                let inst = obj["instrumental"] as? Bool ?? false
                let synced = obj["syncedLyrics"] as? String
                let plain = obj["plainLyrics"] as? String
                if !found && !inst {
                    if !self.hasLoadedLyrics {
                        self.pendingSynced = nil
                        self.pendingPlain = nil
                        self.pendingInstrumental = false
                        self.engine?.setStatus(.notFound)
                    }
                    return
                }
                self.pendingSynced = synced
                self.pendingPlain = plain
                self.pendingInstrumental = inst
                LyricsCache.shared.put(CachedLyricsEntry(trackKey: key, syncedLyrics: synced, plainLyrics: plain, instrumental: inst, cachedAt: Date().timeIntervalSince1970))
                self.engine?.setLyrics(syncedRaw: synced, plainRaw: plain, instrumental: inst, trackDuration: self.pendingDuration)
                self.engine?.clock.syncPlayback(position: self.lastKnownPosition, isPlaying: self.lastKnownPlaying)
            }
        }
        activeFetchTask = task
        task.resume()
    }

    /// Runs a live playful preview verse whenever the stage is opened before playing a track.
    public func loadInteractiveDemoIfIdle() {
        guard !hasRealTrack else { return }
        let sampleLRC = """
        [00:00.00]I can't believe I'm finally moving through my fears
        [00:05.20]At least I know the light is glowing clear
        [00:10.00]Every beat paints constellations in the dark
        [00:15.20]Play any track in QELORA to sync live words
        """
        engine?.setLyrics(syncedRaw: sampleLRC, plainRaw: nil, instrumental: false, trackDuration: 21.0)
        demoPos = 0
        stopDemoLoop()
        let t = Timer(timeInterval: 0.05, repeats: true) { [weak self] _ in
            guard let self = self, !self.hasRealTrack else { return }
            self.demoPos = (self.demoPos + 0.05).truncatingRemainder(dividingBy: 20.5)
            self.engine?.clock.syncPlayback(position: self.demoPos, isPlaying: true)
        }
        RunLoop.main.add(t, forMode: .common)
        demoTimer = t
    }

    public func stopDemoLoop() {
        demoTimer?.invalidate()
        demoTimer = nil
    }
}

// =============================================================================
// LyricsMetalView — SwiftUI NSViewRepresentable hosting 3-Pass Metal MTKView
// =============================================================================
public struct LyricsMetalView: NSViewRepresentable {
    @ObservedObject public var controller: LyricsController

    public init(controller: LyricsController) {
        self.controller = controller
    }

    public func makeNSView(context: Context) -> LyricsMTKView {
        let view = LyricsMTKView(frame: .zero, settings: controller.settings)
        controller.attachEngine(view.engine)
        return view
    }

    public func updateNSView(_ nsView: LyricsMTKView, context: Context) {
        if controller.engine == nil {
            controller.attachEngine(nsView.engine)
        }
    }
}

// =============================================================================
// LyricsSettingsInspector — Live Controls for Style, Backdrop, Inks & Physics
// =============================================================================
private struct LyricsSettingsInspector: View {
    @ObservedObject var settings: LyricsSettings
    var onClose: () -> Void

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                HStack {
                    Text("Lyrics Studio")
                        .font(.system(size: 16, weight: .bold))
                    Spacer()
                    Button {
                        onClose()
                    } label: {
                        Image(systemName: "xmark.circle.fill")
                            .font(.system(size: 16))
                            .foregroundStyle(.secondary)
                    }
                    .buttonStyle(.plain)
                }

                // 1. Style Picker (5 Playful Choreography Styles)
                VStack(alignment: .leading, spacing: 8) {
                    Text("Style")
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(.secondary)
                    LazyVGrid(columns: [GridItem(.flexible()), GridItem(.flexible())], spacing: 8) {
                        ForEach(LyricsStyle.allCases) { st in
                            Button {
                                settings.style = st
                            } label: {
                                HStack(spacing: 6) {
                                    Image(systemName: st.iconName)
                                        .font(.system(size: 12, weight: .semibold))
                                    Text(st.title)
                                        .font(.system(size: 12.5, weight: .semibold))
                                    Spacer()
                                }
                                .padding(.horizontal, 10)
                                .padding(.vertical, 8)
                                .background(
                                    RoundedRectangle(cornerRadius: 10, style: .continuous)
                                        .fill(settings.style == st ? Color.accentColor.opacity(0.24) : Color.primary.opacity(0.06))
                                )
                                .overlay(
                                    RoundedRectangle(cornerRadius: 10, style: .continuous)
                                        .stroke(settings.style == st ? Color.accentColor : Color.clear, lineWidth: 1.4)
                                )
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }

                // 2. Backdrop Picker (Liquid Glass / Aura / Black / White / Live)
                VStack(alignment: .leading, spacing: 8) {
                    Text("Backdrop")
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(.secondary)
                    LazyVGrid(columns: [GridItem(.flexible()), GridItem(.flexible())], spacing: 7) {
                        ForEach(LyricsBackdrop.allCases) { bd in
                            Button {
                                settings.backdrop = bd
                            } label: {
                                Text(bd.title)
                                    .font(.system(size: 12, weight: .semibold))
                                    .frame(maxWidth: .infinity)
                                    .padding(.vertical, 7)
                                    .background(
                                        RoundedRectangle(cornerRadius: 9, style: .continuous)
                                            .fill(settings.backdrop == bd ? Color.accentColor.opacity(0.24) : Color.primary.opacity(0.06))
                                    )
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }

                // 3. Ink Theme (`WordInks`: now, past, next, cursor)
                VStack(alignment: .leading, spacing: 8) {
                    Text("Ink Theme")
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(.secondary)
                    HStack(spacing: 9) {
                        ForEach(WordInks.presets, id: \.id) { preset in
                            let cNow = Color(red: Double(preset.now.x), green: Double(preset.now.y), blue: Double(preset.now.z))
                            let cCur = Color(red: Double(preset.cursor.x), green: Double(preset.cursor.y), blue: Double(preset.cursor.z))
                            Button {
                                settings.inkPresetId = preset.id
                            } label: {
                                ZStack {
                                    Circle()
                                        .fill(LinearGradient(colors: [cNow, cCur], startPoint: .topLeading, endPoint: .bottomTrailing))
                                        .frame(width: 26, height: 26)
                                    if settings.inkPresetId == preset.id {
                                        Circle()
                                            .stroke(Color.accentColor, lineWidth: 2.5)
                                            .frame(width: 32, height: 32)
                                    }
                                }
                            }
                            .buttonStyle(.plain)
                            .help(preset.name)
                        }
                    }
                }

                // 4. Playful Physics & Shader Toggles
                VStack(alignment: .leading, spacing: 10) {
                    Text("Motion & Optics")
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(.secondary)

                    Toggle("Scatter", isOn: $settings.scatter)
                    Toggle("Tilt on Beat", isOn: $settings.tilt)
                    Toggle("3D Glass Bulge", isOn: $settings.bulge)
                    Toggle("Cover in Words", isOn: $settings.coverInWords)
                    Toggle("Keep Screen On", isOn: $settings.keepScreenOn)
                }
                .toggleStyle(.switch)
                .font(.system(size: 12.5, weight: .medium))

                // 5. Lyrics Lead / Sync Offset Slider
                VStack(alignment: .leading, spacing: 6) {
                    HStack {
                        Text("Sync Offset")
                            .font(.system(size: 12, weight: .semibold))
                            .foregroundStyle(.secondary)
                        Spacer()
                        Text(String(format: "%+.2fs", settings.lead))
                            .font(.system(size: 11.5, weight: .medium).monospacedDigit())
                            .foregroundStyle(.secondary)
                        Button("Reset") { settings.lead = 0.0 }
                            .font(.system(size: 11))
                            .buttonStyle(.plain)
                            .foregroundStyle(Color.accentColor)
                    }
                    Slider(value: $settings.lead, in: -1.5...1.5, step: 0.05)
                }
            }
            .padding(16)
        }
        .frame(width: 288)
        .background(.ultraThinMaterial)
        .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
        .shadow(color: Color.black.opacity(0.35), radius: 24, y: 10)
    }
}

// =============================================================================
// LyricsPage — Full-Bleed Playful Synced Lyrics Stage View
// =============================================================================
public struct LyricsPage: View {
    @ObservedObject public var controller: LyricsController
    @ObservedObject public var settings: LyricsSettings

    public init(controller: LyricsController) {
        self.controller = controller
        self.settings = controller.settings
    }

    public var body: some View {
        ZStack {
            // Full-bleed 3-Pass Metal Lyrics Renderer (60–120 fps, zero clutter!)
            LyricsMetalView(controller: controller)
                .ignoresSafeArea()

            // Minimal Icon-Only Customize Trigger (Top-Right Only — No Title Bar, No Bottom Dock!)
            VStack {
                HStack {
                    Spacer()
                    Button {
                        withAnimation(.spring(response: 0.28, dampingFraction: 0.85)) {
                            controller.showInspector.toggle()
                        }
                    } label: {
                        Image(systemName: "slider.horizontal.3")
                            .font(.system(size: 15, weight: .semibold))
                            .foregroundStyle(.white.opacity(0.92))
                            .frame(width: 36, height: 36)
                            .background(.ultraThinMaterial, in: Circle())
                    }
                    .buttonStyle(.plain)
                    .help("Customize Lyrics")
                }
                .padding(.top, 26)
                .padding(.trailing, 20)

                Spacer()
            }
            .opacity(controller.hoveringChrome || controller.showInspector ? 1.0 : 0.22)
            .animation(.easeInOut(duration: 0.22), value: controller.hoveringChrome)

            // Right-Hand Floating Lyrics Settings Inspector
            if controller.showInspector {
                HStack {
                    Spacer()
                    LyricsSettingsInspector(settings: settings) {
                        withAnimation(.spring(response: 0.25, dampingFraction: 0.85)) {
                            controller.showInspector = false
                        }
                    }
                    .padding(.top, 72)
                    .padding(.bottom, 24)
                    .padding(.trailing, 20)
                }
                .transition(.move(edge: .trailing).combined(with: .opacity))
            }
        }
        .frame(minWidth: 760, minHeight: 500)
        .onHover { hovering in
            controller.hoveringChrome = hovering
        }
    }
}

// =============================================================================
// LyricsStageWindow — Native Full-Bleed Resizable macOS Stage Window
// =============================================================================
public final class LyricsStageWindow: NSObject, NSWindowDelegate {
    private var window: NSWindow?
    private let controller: LyricsController
    private var backdropSub: Any?
    public var isVisible: Bool { window?.isVisible == true }

    public init(controller: LyricsController) {
        self.controller = controller
    }

    public func show(appearance: NSAppearance?) {
        controller.settings.setStageVisible(true)
        if let existing = window {
            existing.appearance = appearance
            applyBackdropTransparency(existing)
            NSApp.activate(ignoringOtherApps: true)
            existing.makeKeyAndOrderFront(nil)
            return
        }

        let hosting = NSHostingView(rootView: LyricsPage(controller: controller))
        let win = NSWindow(
            contentRect: NSRect(x: 0, y: 0, width: 1080, height: 680),
            styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
            backing: .buffered,
            defer: false
        )
        win.title = "Playful Lyrics"
        win.titlebarAppearsTransparent = true
        win.titleVisibility = .hidden
        win.isMovableByWindowBackground = true
        win.isReleasedWhenClosed = false
        win.delegate = self
        win.appearance = appearance ?? NSAppearance(named: .darkAqua)
        applyBackdropTransparency(win)
        win.contentView = hosting
        win.center()

        backdropSub = controller.settings.$backdrop.sink { [weak self, weak win] _ in
            guard let self = self, let w = win else { return }
            DispatchQueue.main.async { self.applyBackdropTransparency(w) }
        }

        NSApp.activate(ignoringOtherApps: true)
        win.makeKeyAndOrderFront(nil)
        self.window = win
    }

    private func applyBackdropTransparency(_ win: NSWindow) {
        let isLive = (controller.settings.backdrop == .live)
        win.isOpaque = !isLive
        win.backgroundColor = isLive ? .clear : NSColor(red: 0.04, green: 0.04, blue: 0.05, alpha: 1.0)
    }

    public func updateAppearance(_ appearance: NSAppearance?) {
        window?.appearance = appearance
    }

    public func windowWillClose(_ notification: Notification) {
        controller.settings.setStageVisible(false)
        controller.stopDemoLoop()
    }
}
