import Cocoa
import SwiftUI
import simd

// =============================================================================
// GlowMotion — Music (Audio-Reactive) vs Steady (Calm Ambient)
// =============================================================================
public enum GlowMotion: String, CaseIterable, Identifiable {
    case music
    case steady

    public var id: String { rawValue }

    public var title: String {
        switch self {
        case .music: return "Music"
        case .steady: return "Steady"
        }
    }

    public var description: String {
        switch self {
        case .music: return "The light reacts to every beat"
        case .steady: return "One calm glow. It doesn't need to hear your music"
        }
    }
}

// =============================================================================
// CoverPalette — Extracts Accent, Deep & Colourful Tones from Album Artwork
// =============================================================================
public struct CoverPalette: Equatable {
    public var accent: SIMD4<Float>
    public var deep: SIMD4<Float>
    public var colourful: SIMD4<Float>

    public static let defaultPalette = CoverPalette(
        accent: SIMD4<Float>(0.16, 0.80, 0.25, 1.0),
        deep: SIMD4<Float>(0.02, 0.45, 0.96, 1.0),
        colourful: SIMD4<Float>(0.68, 0.32, 0.87, 1.0)
    )

    public static func extract(from image: NSImage) -> CoverPalette {
        let sampleSize = 36
        guard let cgImage = image.cgImage(forProposedRect: nil, context: nil, hints: nil) else {
            return .defaultPalette
        }
        let colorSpace = CGColorSpaceCreateDeviceRGB()
        var pixels = [UInt8](repeating: 0, count: sampleSize * sampleSize * 4)
        guard let ctx = CGContext(
            data: &pixels,
            width: sampleSize,
            height: sampleSize,
            bitsPerComponent: 8,
            bytesPerRow: sampleSize * 4,
            space: colorSpace,
            bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
        ) else {
            return .defaultPalette
        }
        ctx.interpolationQuality = .low
        ctx.draw(cgImage, in: CGRect(x: 0, y: 0, width: sampleSize, height: sampleSize))

        var bestAccent = (score: Float(-1), rgb: SIMD3<Float>(0.16, 0.80, 0.25))
        var bestColourful = (score: Float(-1), rgb: SIMD3<Float>(0.68, 0.32, 0.87))
        var bestDeep = (score: Float(-1), rgb: SIMD3<Float>(0.06, 0.36, 0.88))

        // 12 hue buckets to ensure primary & secondary colors have vibrant contrast
        var buckets = [(weight: Float, r: Float, g: Float, b: Float)](repeating: (0, 0, 0, 0), count: 12)

        for i in stride(from: 0, to: pixels.count, by: 4) {
            let a = Float(pixels[i + 3]) / 255.0
            if a < 0.4 { continue }
            let r = Float(pixels[i]) / 255.0
            let g = Float(pixels[i + 1]) / 255.0
            let b = Float(pixels[i + 2]) / 255.0

            let maxC = max(r, max(g, b))
            let minC = min(r, min(g, b))
            let delta = maxC - minC
            let sat = maxC > 0.001 ? delta / maxC : 0
            let lum = 0.299 * r + 0.587 * g + 0.114 * b

            // Compute hue 0..1
            var hue: Float = 0
            if delta > 0.001 {
                if maxC == r { hue = ((g - b) / delta).truncatingRemainder(dividingBy: 6) / 6.0 }
                else if maxC == g { hue = (((b - r) / delta) + 2.0) / 6.0 }
                else { hue = (((r - g) / delta) + 4.0) / 6.0 }
                if hue < 0 { hue += 1.0 }
            }

            let bucketIdx = min(11, Int(hue * 12.0))
            let weight = sat * sat * (0.25 + min(lum, 0.85))
            if weight > 0.02 {
                buckets[bucketIdx].weight += weight
                buckets[bucketIdx].r += r * weight
                buckets[bucketIdx].g += g * weight
                buckets[bucketIdx].b += b * weight
            }

            let accentScore = sat * 1.4 + (1.0 - abs(lum - 0.54)) * 0.7
            if sat > 0.22 && lum > 0.18 && lum < 0.90 && accentScore > bestAccent.score {
                bestAccent = (accentScore, SIMD3<Float>(r, g, b))
            }

            let colourScore = sat * 1.8 * (0.4 + lum)
            if sat > 0.30 && colourScore > bestColourful.score {
                bestColourful = (colourScore, SIMD3<Float>(r, g, b))
            }

            let deepScore = sat * 1.1 + (1.0 - abs(lum - 0.30)) * 0.9
            if sat > 0.18 && lum > 0.08 && lum < 0.55 && deepScore > bestDeep.score {
                bestDeep = (deepScore, SIMD3<Float>(r, g, b))
            }
        }

        // Pick top two distinct hue buckets if available for crisp luminous dual-tone glow
        let ranked = buckets.enumerated()
            .filter { $0.element.weight > 0.1 }
            .sorted { $0.element.weight > $1.element.weight }

        if let top = ranked.first {
            let rgb = SIMD3<Float>(top.element.r / top.element.weight,
                                   top.element.g / top.element.weight,
                                   top.element.b / top.element.weight)
            bestAccent.rgb = boostVibrancy(rgb)
            if let second = ranked.first(where: { abs($0.offset - top.offset) >= 2 && abs($0.offset - top.offset) <= 10 }) {
                let srgb = SIMD3<Float>(second.element.r / second.element.weight,
                                        second.element.g / second.element.weight,
                                        second.element.b / second.element.weight)
                bestColourful.rgb = boostVibrancy(srgb)
            } else {
                bestColourful.rgb = shiftHue(bestAccent.rgb, byDegrees: 42)
            }
        }

        return CoverPalette(
            accent: SIMD4<Float>(bestAccent.rgb, 1.0),
            deep: SIMD4<Float>(boostVibrancy(bestDeep.rgb), 1.0),
            colourful: SIMD4<Float>(bestColourful.rgb, 1.0)
        )
    }

    private static func boostVibrancy(_ rgb: SIMD3<Float>) -> SIMD3<Float> {
        let c = NSColor(calibratedRed: CGFloat(rgb.x), green: CGFloat(rgb.y), blue: CGFloat(rgb.z), alpha: 1.0)
        var h: CGFloat = 0, s: CGFloat = 0, b: CGFloat = 0, a: CGFloat = 1
        c.getHue(&h, saturation: &s, brightness: &b, alpha: &a)
        let boosted = NSColor(calibratedHue: h, saturation: max(0.55, min(1.0, s * 1.25)), brightness: max(0.62, min(1.0, b * 1.15)), alpha: 1.0)
        return SIMD3<Float>(Float(boosted.redComponent), Float(boosted.greenComponent), Float(boosted.blueComponent))
    }

    private static func shiftHue(_ rgb: SIMD3<Float>, byDegrees deg: CGFloat) -> SIMD3<Float> {
        let c = NSColor(calibratedRed: CGFloat(rgb.x), green: CGFloat(rgb.y), blue: CGFloat(rgb.z), alpha: 1.0)
        var h: CGFloat = 0, s: CGFloat = 0, b: CGFloat = 0, a: CGFloat = 1
        c.getHue(&h, saturation: &s, brightness: &b, alpha: &a)
        let nh = (h + deg / 360.0).truncatingRemainder(dividingBy: 1.0)
        let shifted = NSColor(calibratedHue: nh < 0 ? nh + 1 : nh, saturation: max(0.55, s), brightness: max(0.58, b), alpha: 1.0)
        return SIMD3<Float>(Float(shifted.redComponent), Float(shifted.greenComponent), Float(shifted.blueComponent))
    }
}

// =============================================================================
// BeatGlowController — Coordinates Audio Capture, Album Palette, Styles & UI
// =============================================================================
public final class BeatGlowController: ObservableObject {
    private enum Keys {
        static let beatGlow = "qelora_beatGlow"
        static let style = "qelora_beatGlowStyle"
        static let motion = "qelora_beatGlowMotion"
        static let thickness = "qelora_glowThickness"
        static let brightness = "qelora_glowBrightness"
        static let ownColors = "qelora_glowOwnColors"
        static let firstHex = "qelora_glowFirstHex"
        static let secondHex = "qelora_glowSecondHex"
        static let onLock = "qelora_glowOnLock"
        static let systemAudio = "qelora_beatGlowSystemAudio"
    }

    @Published public var beatGlow: Bool {
        didSet { UserDefaults.standard.set(beatGlow, forKey: Keys.beatGlow); reconcileState() }
    }
    @Published public var style: BeatGlowStyle {
        didSet { UserDefaults.standard.set(style.rawValue, forKey: Keys.style); edgeGlow.setStyle(style); notifyBridge() }
    }
    @Published public var motion: GlowMotion {
        didSet { UserDefaults.standard.set(motion.rawValue, forKey: Keys.motion); reconcileState() }
    }
    @Published public var glowThickness: Double {
        didSet { UserDefaults.standard.set(glowThickness, forKey: Keys.thickness); notifyBridge() }
    }
    @Published public var glowBrightness: Double {
        didSet { UserDefaults.standard.set(glowBrightness, forKey: Keys.brightness); notifyBridge() }
    }
    @Published public var glowOwnColors: Bool {
        didSet { UserDefaults.standard.set(glowOwnColors, forKey: Keys.ownColors); notifyBridge() }
    }
    @Published public var glowFirst: Color {
        didSet { UserDefaults.standard.set(colorToHex(glowFirst), forKey: Keys.firstHex); notifyBridge() }
    }
    @Published public var glowSecond: Color {
        didSet { UserDefaults.standard.set(colorToHex(glowSecond), forKey: Keys.secondHex); notifyBridge() }
    }
    @Published public var glowOnLock: Bool {
        didSet { UserDefaults.standard.set(glowOnLock, forKey: Keys.onLock); edgeGlow.setGlowOnLock(glowOnLock); notifyBridge() }
    }
    /// Opt-in system-wide CoreAudio Process Tap (default OFF so macOS NEVER prompts for audio capture permission!).
    @Published public var systemAudioCapture: Bool {
        didSet { UserDefaults.standard.set(systemAudioCapture, forKey: Keys.systemAudio); reconcileState() }
    }
    @Published public private(set) var status: BeatGlowStatus = BeatGlowStatus()
    @Published public private(set) var isPreviewing: Bool = false
    @Published public private(set) var isPlaybackPlaying: Bool = false
    @Published public private(set) var coverPalette: CoverPalette = .defaultPalette

    public var onStateChangedForWeb: (([String: Any]) -> Void)?

    private struct BeatMapData {
        let trackId: String
        let kind: String
        let fps: Double
        let complete: Bool
        let frames: [SIMD4<Float>] // x=bass, y=mid, z=treble, w=beatStrength
        let fetchedAt: CFAbsoluteTime
    }

    private let listener = BeatListener()
    private let edgeGlow = EdgeGlow()
    private let beatMapLock = NSLock()
    private var activeBeatMap: BeatMapData?
    private var beatMapTask: URLSessionDataTask?
    private var fetchingBeatMapId: String = ""
    private var activeMediaId: String = ""
    private var activeMediaKind: String = "song"
    private var lastPlaybackPos: Double = 0
    private var lastPlaybackSyncWallTime: CFAbsoluteTime = CFAbsoluteTimeGetCurrent()
    private var isPlaybackMuted: Bool = false
    private var previewEndTime: CFAbsoluteTime = 0
    private var previewClock: Double = 0
    private var previewStopWork: DispatchWorkItem?
    private var fadeHideWork: DispatchWorkItem?
    private var playbackFade: Float = 0.0
    private var lastArtworkURL: String = ""

    public init() {
        let ud = UserDefaults.standard
        self.beatGlow = ud.object(forKey: Keys.beatGlow) as? Bool ?? false
        let rawStyle = ud.string(forKey: Keys.style) ?? "aurora"
        self.style = BeatGlowStyle(rawValue: rawStyle == "edges" ? "pulse" : rawStyle) ?? .aurora
        self.motion = GlowMotion(rawValue: ud.string(forKey: Keys.motion) ?? "music") ?? .music
        self.glowThickness = ud.object(forKey: Keys.thickness) as? Double ?? 0.56
        self.glowBrightness = ud.object(forKey: Keys.brightness) as? Double ?? 0.80
        self.glowOwnColors = ud.object(forKey: Keys.ownColors) as? Bool ?? false
        self.glowFirst = Self.colorFromHex(ud.string(forKey: Keys.firstHex) ?? "#28CD41")
        self.glowSecond = Self.colorFromHex(ud.string(forKey: Keys.secondHex) ?? "#007AFF")
        self.glowOnLock = ud.object(forKey: Keys.onLock) as? Bool ?? false
        // Strictly opt-in (false by default): zero OS privacy prompts on launch or enable!
        self.systemAudioCapture = ud.object(forKey: Keys.systemAudio) as? Bool ?? false

        listener.onStatusChange = { [weak self] newStatus in
            guard let self = self else { return }
            self.status = newStatus
            self.notifyBridge()
        }

        edgeGlow.setStyle(style)
        edgeGlow.setGlowOnLock(glowOnLock)
        edgeGlow.frameInputProvider = { [weak self] dt in
            self?.computeFrameInput(dt: dt) ?? EdgeGlow.FrameInput(
                intensity: 0, thickness: 0.5, brightness: 0.7,
                phaseSpeed: 0.08, waveSpeed: 1.0, arc: 1.0,
                first: CoverPalette.defaultPalette.accent,
                second: CoverPalette.defaultPalette.deep
            )
        }

        if beatGlow {
            reconcileState()
        }
    }

    public func currentBeatStrength() -> Float {
        let (lv, _) = sampleBeatLevels(atWallTime: CFAbsoluteTimeGetCurrent())
        return max(lv.beatStrength, lv.bass * 0.65)
    }

    public func shutdown() {
        previewStopWork?.cancel()
        fadeHideWork?.cancel()
        beatMapTask?.cancel()
        listener.stop()
        edgeGlow.hide()
    }

    public func setPlaybackPlaying(_ playing: Bool) {
        if isPlaybackPlaying != playing {
            isPlaybackPlaying = playing
            reconcileState()
        }
    }

    public func updatePlaybackState(playing: Bool, trackId: String, kind: String, position: Double, muted: Bool = false) {
        let now = CFAbsoluteTimeGetCurrent()
        let cleanPos = max(0, position)
        let idChanged = !trackId.isEmpty && (trackId != activeMediaId || kind != activeMediaKind)

        beatMapLock.lock()
        lastPlaybackPos = cleanPos
        lastPlaybackSyncWallTime = now
        isPlaybackMuted = muted
        if idChanged {
            activeMediaId = trackId
            activeMediaKind = kind.isEmpty ? "song" : kind
            activeBeatMap = nil
        }
        let needFetch: Bool
        if trackId.isEmpty {
            needFetch = false
        } else if let cur = activeBeatMap, cur.trackId == trackId, cur.kind == activeMediaKind {
            needFetch = !cur.complete && (now - cur.fetchedAt) > 4.5 && fetchingBeatMapId != trackId
        } else {
            needFetch = (fetchingBeatMapId != trackId)
        }
        beatMapLock.unlock()

        if idChanged {
            beatMapTask?.cancel()
            fetchingBeatMapId = ""
        }
        if needFetch && (beatGlow || !trackId.isEmpty) {
            fetchBeatMap(trackId: trackId, kind: activeMediaKind)
        }

        if isPlaybackPlaying != playing {
            isPlaybackPlaying = playing
            reconcileState()
        }
    }

    private func fetchBeatMap(trackId: String, kind: String) {
        guard !trackId.isEmpty else { return }
        var comps = URLComponents(string: "http://127.0.0.1:54321/api/beat-map")
        comps?.queryItems = [
            URLQueryItem(name: "id", value: trackId),
            URLQueryItem(name: "kind", value: kind),
            URLQueryItem(name: "quality", value: "auto")
        ]
        guard let url = comps?.url else { return }

        beatMapLock.lock()
        fetchingBeatMapId = trackId
        beatMapLock.unlock()

        let task = URLSession.shared.dataTask(with: url) { [weak self] data, _, _ in
            guard let self = self else { return }
            defer {
                self.beatMapLock.lock()
                if self.fetchingBeatMapId == trackId { self.fetchingBeatMapId = "" }
                self.beatMapLock.unlock()
            }
            guard let data = data,
                  let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  (obj["ok"] as? Bool) == true,
                  let rawFrames = obj["frames"] as? [[NSNumber]],
                  !rawFrames.isEmpty else {
                return
            }

            let fps = (obj["fps"] as? NSNumber)?.doubleValue ?? 50.0
            let complete = obj["complete"] as? Bool ?? false
            var parsed: [SIMD4<Float>] = []
            parsed.reserveCapacity(rawFrames.count)
            let inv255: Float = 1.0 / 255.0
            for arr in rawFrames {
                let b = arr.count > 0 ? arr[0].floatValue * inv255 : 0
                let m = arr.count > 1 ? arr[1].floatValue * inv255 : 0
                let tr = arr.count > 2 ? arr[2].floatValue * inv255 : 0
                let p = arr.count > 3 ? arr[3].floatValue * inv255 : 0
                parsed.append(SIMD4<Float>(b, m, tr, p))
            }

            let map = BeatMapData(
                trackId: trackId,
                kind: kind,
                fps: max(10.0, fps),
                complete: complete,
                frames: parsed,
                fetchedAt: CFAbsoluteTimeGetCurrent()
            )
            self.beatMapLock.lock()
            if self.activeMediaId == trackId || self.activeMediaId.isEmpty {
                self.activeBeatMap = map
            }
            self.beatMapLock.unlock()
        }
        beatMapTask?.cancel()
        beatMapTask = task
        task.resume()
    }

    private func sampleBeatLevels(atWallTime now: CFAbsoluteTime) -> (levels: BeatListener.Levels, fromMap: Bool) {
        if systemAudioCapture {
            return (listener.readLevels(), false)
        }

        beatMapLock.lock()
        let map = activeBeatMap
        let playing = isPlaybackPlaying
        let basePos = lastPlaybackPos
        let baseT = lastPlaybackSyncWallTime
        beatMapLock.unlock()

        let elapsed = playing ? max(0, min(15.0, now - baseT)) : 0
        let pos = max(0, basePos + elapsed)

        guard let m = map, !m.frames.isEmpty else {
            return (BeatListener.Levels(), false)
        }

        let exactIdx = pos * m.fps
        let i0 = Int(floor(exactIdx))
        if i0 >= m.frames.count {
            return (BeatListener.Levels(), true)
        }
        let safe0 = max(0, min(m.frames.count - 1, i0))
        let safe1 = min(m.frames.count - 1, safe0 + 1)
        let frac = Float(max(0, exactIdx - Double(safe0)))
        let v0 = m.frames[safe0]
        let v1 = m.frames[safe1]
        let mixV = v0 + (v1 - v0) * frac

        var lv = BeatListener.Levels()
        lv.bass = mixV.x
        lv.mid = mixV.y
        lv.treble = mixV.z
        lv.beatStrength = mixV.w
        lv.silentFor = 0
        return (lv, true)
    }

    public func previewBeatGlow() {
        previewStopWork?.cancel()
        fadeHideWork?.cancel()
        previewEndTime = CFAbsoluteTimeGetCurrent() + 4.5
        previewClock = 0
        isPreviewing = true
        edgeGlow.setStyle(style)
        edgeGlow.setGlowOnLock(glowOnLock)
        edgeGlow.show()
        notifyBridge()

        let work = DispatchWorkItem { [weak self] in
            guard let self = self else { return }
            self.isPreviewing = false
            self.reconcileState()
        }
        previewStopWork = work
        DispatchQueue.main.asyncAfter(deadline: .now() + 4.6, execute: work)
    }

    public func updateNowPlaying(artworkURL: String?, fallbackHex: String?) {
        if let hex = fallbackHex, !hex.isEmpty {
            let primary = colorToSIMD(Self.colorFromHex(hex))
            let secondary = CoverPalette.extract(from: NSImage()).colourful
            if lastArtworkURL.isEmpty {
                coverPalette = CoverPalette(accent: primary, deep: secondary, colourful: secondary)
            }
        }
        guard let rawUrl = artworkURL, !rawUrl.isEmpty, rawUrl != lastArtworkURL,
              let url = URL(string: rawUrl) else { return }
        lastArtworkURL = rawUrl

        URLSession.shared.dataTask(with: url) { [weak self] data, _, _ in
            guard let data = data, let img = NSImage(data: data) else { return }
            let palette = CoverPalette.extract(from: img)
            DispatchQueue.main.async {
                self?.coverPalette = palette
                self?.notifyBridge()
            }
        }.resume()
    }

    public func openAudioCaptureSettings() {
        let urls = [
            "x-apple.systempreferences:com.apple.preference.security?Privacy_AudioCapture",
            "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture"
        ]
        for str in urls {
            if let u = URL(string: str), NSWorkspace.shared.open(u) {
                return
            }
        }
    }

    public func retryAudioTap() {
        listener.stop()
        if systemAudioCapture && beatGlow && isPlaybackPlaying && motion == .music {
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) { [weak self] in
                self?.listener.start()
            }
        }
    }

    public func exportWebState() -> [String: Any] {
        return [
            "beatGlow": beatGlow,
            "style": style.rawValue,
            "motion": motion.rawValue,
            "glowThickness": glowThickness,
            "glowBrightness": glowBrightness,
            "glowOwnColors": glowOwnColors,
            "glowFirst": colorToHex(glowFirst),
            "glowSecond": colorToHex(glowSecond),
            "glowOnLock": glowOnLock,
            "systemAudioCapture": systemAudioCapture,
            "isPreviewing": isPreviewing,
            "deaf": systemAudioCapture ? status.deaf : false,
            "permissionNeeded": systemAudioCapture ? status.permissionNeeded : false
        ]
    }

    public func applyWebAction(_ dict: [String: Any]) {
        if let v = dict["beatGlow"] as? Bool { beatGlow = v }
        if let playing = dict["isPlaying"] as? Bool { setPlaybackPlaying(playing) }
        if let sys = dict["systemAudioCapture"] as? Bool { systemAudioCapture = sys }
        if let rawS = dict["style"] as? String,
           let st = BeatGlowStyle(rawValue: rawS == "edges" ? "pulse" : rawS) { style = st }
        if let m = dict["motion"] as? String, let mo = GlowMotion(rawValue: m) { motion = mo }
        if let th = (dict["glowThickness"] as? NSNumber)?.doubleValue { glowThickness = max(0.1, min(1.0, th)) }
        if let br = (dict["glowBrightness"] as? NSNumber)?.doubleValue { glowBrightness = max(0.1, min(1.0, br)) }
        if let own = dict["glowOwnColors"] as? Bool { glowOwnColors = own }
        if let f = dict["glowFirst"] as? String { glowFirst = Self.colorFromHex(f) }
        if let sec = dict["glowSecond"] as? String { glowSecond = Self.colorFromHex(sec) }
        if let lock = dict["glowOnLock"] as? Bool { glowOnLock = lock }
        if let action = dict["action"] as? String {
            if action == "preview" { previewBeatGlow() }
            else if action == "openPermission" { openAudioCaptureSettings() }
            else if action == "retryTap" { retryAudioTap() }
        }
        notifyBridge()
    }

    private func reconcileState() {
        fadeHideWork?.cancel()
        let shouldGlowNow = isPreviewing || (beatGlow && isPlaybackPlaying)
        if shouldGlowNow {
            edgeGlow.setStyle(style)
            edgeGlow.setGlowOnLock(glowOnLock)
            edgeGlow.show()
        } else {
            // Smooth 0.35s fade-out to zero before hiding overlay cleanly
            let hideWork = DispatchWorkItem { [weak self] in
                guard let self = self else { return }
                if !self.isPreviewing && !(self.beatGlow && self.isPlaybackPlaying) {
                    self.playbackFade = 0.0
                    self.edgeGlow.hide()
                }
            }
            fadeHideWork = hideWork
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.36, execute: hideWork)
        }

        // CoreAudio Process Tap is ONLY started when user explicitly opts into systemAudioCapture (zero OS prompts by default!)
        if systemAudioCapture && beatGlow && isPlaybackPlaying && motion == .music {
            listener.start()
        } else {
            listener.stop()
        }
        notifyBridge()
    }

    private func notifyBridge() {
        onStateChangedForWeb?(exportWebState())
    }

    private func computeFrameInput(dt: Double) -> EdgeGlow.FrameInput {
        let first = glowOwnColors ? colorToSIMD(glowFirst) : coverPalette.accent
        let second = glowOwnColors ? colorToSIMD(glowSecond) : coverPalette.colourful
        let now = CFAbsoluteTimeGetCurrent()

        // Live 4.5s Preview Mode — rhythmic 120 BPM preview works even while paused
        if isPreviewing && now < previewEndTime {
            previewClock += dt
            let beatPhase = (previewClock * 2.0).truncatingRemainder(dividingBy: 1.0)
            let kick = Float(exp(-beatPhase * 5.2))
            let fadeOut = Float(min(1.0, max(0.0, (previewEndTime - now) / 0.55)))
            let intensity = (0.58 + 0.52 * kick) * fadeOut
            return EdgeGlow.FrameInput(
                intensity: intensity,
                thickness: Float(glowThickness),
                brightness: Float(glowBrightness),
                phaseSpeed: 0.24 + kick * 0.26,
                waveSpeed: 1.1 + kick * 1.4,
                arc: 0.46,
                first: first,
                second: second
            )
        }

        // Strict Playback Gate: glow ONLY animates when a song is actively playing!
        let activeGate = beatGlow && isPlaybackPlaying
        let targetFade: Float = activeGate ? 1.0 : 0.0
        let slew = Float(min(1.0, max(0.02, dt * (activeGate ? 6.0 : 4.5))))
        playbackFade += (targetFade - playbackFade) * slew
        if playbackFade < 0.002 && !activeGate {
            playbackFade = 0.0
            return EdgeGlow.FrameInput(
                intensity: 0.0,
                thickness: Float(glowThickness),
                brightness: Float(glowBrightness),
                phaseSpeed: 0.0,
                waveSpeed: 0.0,
                arc: 0.45,
                first: first,
                second: second
            )
        }

        if motion == .steady {
            // Calm, continuous ambient glow — active ONLY while song plays
            let breath = Float(0.5 + 0.5 * sin(now * 0.85))
            return EdgeGlow.FrameInput(
                intensity: (0.62 + 0.16 * breath) * playbackFade,
                thickness: Float(glowThickness),
                brightness: Float(glowBrightness),
                phaseSpeed: 0.14 * playbackFade,
                waveSpeed: 0.55 * playbackFade,
                arc: 0.48,
                first: first,
                second: second
            )
        }

        // Music Mode — Zero-permission BeatMap DSP (Music + Shorts) OR optional CoreAudio Process Tap!
        let (lv, fromMap) = sampleBeatLevels(atWallTime: now)
        if !systemAudioCapture && !fromMap {
            // Brief ~150ms graceful warm shimmer while BeatMap finishes decoding initial chunk
            let warmBeat = Float(pow(max(0.0, sin(now * 4.2)), 4.0))
            let intensity = (0.48 + 0.38 * warmBeat) * playbackFade
            return EdgeGlow.FrameInput(
                intensity: intensity,
                thickness: Float(glowThickness),
                brightness: Float(glowBrightness),
                phaseSpeed: (0.20 + warmBeat * 0.22) * playbackFade,
                waveSpeed: (0.85 + warmBeat * 0.90) * playbackFade,
                arc: 0.45,
                first: first,
                second: second
            )
        }

        let silenceFade: Float = (systemAudioCapture && lv.silentFor > 2.2)
            ? max(0.0, 1.0 - Float((lv.silentFor - 2.2) / 1.8))
            : 1.0

        // Combine steady bass presence + snappy beat transient punch
        let rawEnergy = lv.bass * 0.58 + lv.mid * 0.20 + lv.beatStrength * 0.74
        let ambientBase: Float = silenceFade > 0.05 ? 0.24 * silenceFade : 0.0
        let intensity = min(1.30, ambientBase + rawEnergy * silenceFade) * playbackFade

        // Smooth circular orbital motion accelerating cleanly on beats
        let phaseSpd = (0.16 + lv.bass * 0.20 + lv.beatStrength * 0.36) * playbackFade
        let waveSpd = (0.65 + lv.mid * 0.95 + lv.beatStrength * 1.65) * playbackFade
        let dynamicArc: Float = min(0.68, 0.38 + lv.bass * 0.16 + lv.beatStrength * 0.14)

        return EdgeGlow.FrameInput(
            intensity: intensity,
            thickness: Float(glowThickness),
            brightness: Float(glowBrightness),
            phaseSpeed: phaseSpd,
            waveSpeed: waveSpd,
            arc: dynamicArc,
            first: first,
            second: second
        )
    }

    // Color Helpers
    private func colorToSIMD(_ color: Color) -> SIMD4<Float> {
        let ns = NSColor(color).usingColorSpace(.sRGB) ?? NSColor.systemGreen
        return SIMD4<Float>(Float(ns.redComponent), Float(ns.greenComponent), Float(ns.blueComponent), 1.0)
    }

    public func colorToHex(_ color: Color) -> String {
        let ns = NSColor(color).usingColorSpace(.sRGB) ?? NSColor.systemGreen
        let r = Int(round(ns.redComponent * 255))
        let g = Int(round(ns.greenComponent * 255))
        let b = Int(round(ns.blueComponent * 255))
        return String(format: "#%02X%02X%02X", max(0, min(255, r)), max(0, min(255, g)), max(0, min(255, b)))
    }

    public static func colorFromHex(_ hex: String) -> Color {
        var clean = hex.trimmingCharacters(in: .whitespacesAndNewlines).replacingOccurrences(of: "#", with: "")
        if clean.count == 3 {
            clean = clean.map { "\($0)\($0)" }.joined()
        }
        guard clean.count == 6, let val = UInt64(clean, radix: 16) else {
            return Color(red: 0.16, green: 0.80, blue: 0.25)
        }
        let r = Double((val >> 16) & 0xFF) / 255.0
        let g = Double((val >> 8) & 0xFF) / 255.0
        let b = Double(val & 0xFF) / 255.0
        return Color(red: r, green: g, blue: b)
    }
}
