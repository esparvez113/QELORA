import Cocoa
import SwiftUI
import IOKit.pwr_mgt
import simd

// =============================================================================
// 1. Core Data Models: LyricLine, LyricWord, LyricsStatus
// =============================================================================
public struct LyricLine: Identifiable, Codable, Equatable {
    public let id: Int
    public let time: Double // Start timestamp in seconds
    public let text: String

    public init(id: Int, time: Double, text: String) {
        self.id = id
        self.time = time
        self.text = text
    }
}

public struct LyricWord: Identifiable, Codable, Equatable {
    public let id: Int
    public let line: Int
    public let text: String
    public let start: Double
    public let end: Double

    public init(id: Int, line: Int, text: String, start: Double, end: Double) {
        self.id = id
        self.line = line
        self.text = text
        self.start = start
        self.end = end
    }
}

public enum LyricsStatus: String, Equatable {
    case none
    case loading
    case synced
    case plain
    case instrumental
    case notFound
    case unavailable

    public var label: String {
        switch self {
        case .none: return "Play a track to see synced lyrics"
        case .loading: return "Loading synced lyrics…"
        case .synced: return "Synced"
        case .plain: return "Plain Lyrics"
        case .instrumental: return "Instrumental"
        case .notFound: return "No synced lyrics found for this track"
        case .unavailable: return "Lyrics temporarily unavailable"
        }
    }
}

public struct CachedLyricsEntry: Codable {
    public let trackKey: String
    public let syncedLyrics: String?
    public let plainLyrics: String?
    public let instrumental: Bool
    public let cachedAt: TimeInterval
}

// =============================================================================
// 2. WordTiming — Word-Synced (Enhanced LRC / TTML) + Line-Synced Distribution
// =============================================================================
public enum WordTiming {
    public struct ParsedLyrics {
        public let lines: [LyricLine]
        public let words: [LyricWord]
        public let status: LyricsStatus
    }

    public static func parse(syncedRaw: String?, plainRaw: String?, trackDuration: Double = 210.0) -> ParsedLyrics {
        if let synced = syncedRaw?.trimmingCharacters(in: .whitespacesAndNewlines), !synced.isEmpty {
            // Check TTML XML format (<span begin="..." end="...">)
            if synced.contains("<span") && synced.contains("begin=") {
                let ttml = parseTTML(synced)
                if !ttml.words.isEmpty { return ttml }
            }
            let lrc = parseLRC(synced, trackDuration: trackDuration)
            if !lrc.lines.isEmpty { return lrc }
        }

        if let plain = plainRaw?.trimmingCharacters(in: .whitespacesAndNewlines), !plain.isEmpty {
            let rawLines = plain.components(separatedBy: .newlines)
                .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
                .filter { !$0.isEmpty }
            if rawLines.isEmpty {
                return ParsedLyrics(lines: [], words: [], status: .notFound)
            }
            let step = max(2.2, min(4.8, (trackDuration > 20 ? trackDuration : 180.0) / Double(max(1, rawLines.count))))
            var lines: [LyricLine] = []
            for (idx, txt) in rawLines.enumerated() {
                lines.append(LyricLine(id: idx, time: Double(idx) * step, text: txt))
            }
            let words = distributeLineWords(lines: lines, trackDuration: trackDuration)
            return ParsedLyrics(lines: lines, words: words, status: .plain)
        }

        return ParsedLyrics(lines: [], words: [], status: .notFound)
    }

    private static func parseLRC(_ raw: String, trackDuration: Double) -> ParsedLyrics {
        let lineTagRegex = try? NSRegularExpression(pattern: #"\[(\d{1,2}):(\d{2})(?:[\.:](\d{1,3}))?\]"#)
        let wordTagRegex = try? NSRegularExpression(pattern: #"<(\d{1,2}):(\d{2})(?:[\.:](\d{1,3}))?>"#)

        var rawEntries: [(time: Double, body: String)] = []
        let rows = raw.components(separatedBy: .newlines)

        for row in rows {
            let trimmed = row.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !trimmed.isEmpty, let regex = lineTagRegex else { continue }
            let ns = trimmed as NSString
            let matches = regex.matches(in: trimmed, range: NSRange(location: 0, length: ns.length))
            guard !matches.isEmpty else { continue }

            let lastEnd = matches.last!.range.location + matches.last!.range.length
            let body = ns.substring(from: lastEnd).trimmingCharacters(in: .whitespaces)
            if body.isEmpty { continue }

            for m in matches {
                let t = parseTime(ns: ns, match: m)
                rawEntries.append((t, body))
            }
        }

        rawEntries.sort { $0.time < $1.time }
        if rawEntries.isEmpty {
            return ParsedLyrics(lines: [], words: [], status: .notFound)
        }

        var lines: [LyricLine] = []
        var allWords: [LyricWord] = []
        var nextWordId = 0

        for (idx, entry) in rawEntries.enumerated() {
            let nextTime: Double
            if idx + 1 < rawEntries.count {
                nextTime = max(entry.time + 0.45, min(entry.time + 8.5, rawEntries[idx + 1].time))
            } else {
                let rem = trackDuration > entry.time + 1.0 ? min(6.0, trackDuration - entry.time) : 4.2
                nextTime = entry.time + max(1.5, rem)
            }

            // Detect enhanced word-synced LRC tags <mm:ss.xx>
            if let wRegex = wordTagRegex {
                let ns = entry.body as NSString
                let wMatches = wRegex.matches(in: entry.body, range: NSRange(location: 0, length: ns.length))
                if !wMatches.isEmpty {
                    var cleanWords: [String] = []
                    var timedTokens: [(text: String, start: Double)] = []
                    let firstLoc = wMatches[0].range.location
                    if firstLoc > 0 {
                        let prefix = ns.substring(to: firstLoc).trimmingCharacters(in: .whitespaces)
                        if !prefix.isEmpty {
                            for tok in prefix.split(separator: " ") {
                                timedTokens.append((String(tok), entry.time))
                            }
                        }
                    }
                    for (wi, wm) in wMatches.enumerated() {
                        let wt = parseTime(ns: ns, match: wm)
                        let startIdx = wm.range.location + wm.range.length
                        let endIdx = (wi + 1 < wMatches.count) ? wMatches[wi + 1].range.location : ns.length
                        let seg = ns.substring(with: NSRange(location: startIdx, length: max(0, endIdx - startIdx)))
                            .trimmingCharacters(in: .whitespaces)
                        if !seg.isEmpty {
                            let subs = seg.split(separator: " ").map(String.init)
                            for s in subs { timedTokens.append((s, wt)) }
                        }
                    }
                    for (ti, tok) in timedTokens.enumerated() {
                        cleanWords.append(tok.text)
                        let wEnd = (ti + 1 < timedTokens.count)
                            ? max(tok.start + 0.12, timedTokens[ti + 1].start)
                            : max(tok.start + 0.25, nextTime)
                        allWords.append(LyricWord(id: nextWordId, line: idx, text: tok.text, start: tok.start, end: wEnd))
                        nextWordId += 1
                    }
                    lines.append(LyricLine(id: idx, time: entry.time, text: cleanWords.joined(separator: " ")))
                    continue
                }
            }

            // Standard line-synced LRC: distribute words weighted by char length & punctuation pauses
            lines.append(LyricLine(id: idx, time: entry.time, text: entry.body))
            let distributed = distributeSingleLine(text: entry.body, lineIndex: idx, start: entry.time, end: nextTime, startWordId: nextWordId)
            allWords.append(contentsOf: distributed)
            nextWordId += distributed.count
        }

        return ParsedLyrics(lines: lines, words: allWords, status: .synced)
    }

    private static func parseTTML(_ xml: String) -> ParsedLyrics {
        let spanRegex = try? NSRegularExpression(pattern: #"<span[^>]*begin="([^"]+)"[^>]*end="([^"]+)"[^>]*>([^<]+)</span>"#)
        guard let regex = spanRegex else { return ParsedLyrics(lines: [], words: [], status: .notFound) }
        let ns = xml as NSString
        let matches = regex.matches(in: xml, range: NSRange(location: 0, length: ns.length))
        var words: [LyricWord] = []
        var lines: [LyricLine] = []
        var curLineWords: [String] = []
        var curLineStart: Double = 0
        var lineIdx = 0
        var nextWordId = 0

        for m in matches {
            let s = parseTTMLClock(ns.substring(with: m.range(at: 1)))
            let e = max(s + 0.1, parseTTMLClock(ns.substring(with: m.range(at: 2))))
            let txt = ns.substring(with: m.range(at: 3)).trimmingCharacters(in: .whitespacesAndNewlines)
            if txt.isEmpty { continue }

            if curLineWords.isEmpty { curLineStart = s }
            else if (s - (words.last?.end ?? s)) > 1.1 || curLineWords.count >= 8 {
                lines.append(LyricLine(id: lineIdx, time: curLineStart, text: curLineWords.joined(separator: " ")))
                lineIdx += 1
                curLineWords = []
                curLineStart = s
            }
            curLineWords.append(txt)
            words.append(LyricWord(id: nextWordId, line: lineIdx, text: txt, start: s, end: e))
            nextWordId += 1
        }
        if !curLineWords.isEmpty {
            lines.append(LyricLine(id: lineIdx, time: curLineStart, text: curLineWords.joined(separator: " ")))
        }
        return ParsedLyrics(lines: lines, words: words, status: words.isEmpty ? .notFound : .synced)
    }

    private static func parseTTMLClock(_ str: String) -> Double {
        let clean = str.trimmingCharacters(in: .whitespaces)
        if clean.hasSuffix("s") { return Double(clean.dropLast()) ?? 0 }
        let parts = clean.split(separator: ":").compactMap { Double($0) }
        if parts.count == 3 { return parts[0] * 3600 + parts[1] * 60 + parts[2] }
        if parts.count == 2 { return parts[0] * 60 + parts[1] }
        return parts.first ?? 0
    }

    private static func parseTime(ns: NSString, match: NSTextCheckingResult) -> Double {
        let minVal = Double(ns.substring(with: match.range(at: 1))) ?? 0
        let secVal = Double(ns.substring(with: match.range(at: 2))) ?? 0
        var fracVal = 0.0
        if match.range(at: 3).location != NSNotFound {
            let fStr = ns.substring(with: match.range(at: 3))
            if let num = Double(fStr) {
                fracVal = fStr.count == 3 ? num / 1000.0 : (fStr.count == 2 ? num / 100.0 : num / 10.0)
            }
        }
        return minVal * 60.0 + secVal + fracVal
    }

    public static func distributeLineWords(lines: [LyricLine], trackDuration: Double) -> [LyricWord] {
        var words: [LyricWord] = []
        var wid = 0
        for (idx, line) in lines.enumerated() {
            let endT: Double
            if idx + 1 < lines.count {
                endT = max(line.time + 0.5, min(line.time + 8.5, lines[idx + 1].time))
            } else {
                endT = line.time + max(2.0, min(6.0, trackDuration - line.time))
            }
            let chunk = distributeSingleLine(text: line.text, lineIndex: idx, start: line.time, end: endT, startWordId: wid)
            words.append(contentsOf: chunk)
            wid += chunk.count
        }
        return words
    }

    /// Distributes word start/end timestamps across a line weighted by character length & punctuation pauses.
    private static func distributeSingleLine(text: String, lineIndex: Int, start: Double, end: Double, startWordId: Int) -> [LyricWord] {
        let tokens = text.split(whereSeparator: { $0.isWhitespace }).map(String.init)
        guard !tokens.isEmpty else { return [] }

        // Keep slight vocal cushion before next line begins
        let activeSpan = max(0.35, (end - start) * 0.92)
        var weights: [Double] = []
        var totalWeight: Double = 0

        for (i, tok) in tokens.enumerated() {
            let alphaCount = tok.filter { $0.isLetter || $0.isNumber }.count
            var w = max(1.4, Double(alphaCount) * 0.85 + 0.9)
            if let last = tok.last {
                if ",;".contains(last) { w += 1.6 }
                else if ".!?—…".contains(last) { w += 2.3 }
            }
            if i == tokens.count - 1 { w += 0.6 } // Slight natural sustain on final word
            weights.append(w)
            totalWeight += w
        }

        var cursor = start
        var out: [LyricWord] = []
        for (i, tok) in tokens.enumerated() {
            let dur = activeSpan * (weights[i] / max(0.001, totalWeight))
            let wEnd = min(end, cursor + max(0.08, dur))
            out.append(LyricWord(id: startWordId + i, line: lineIndex, text: tok, start: cursor, end: wEnd))
            cursor = wEnd
        }
        return out
    }
}

// =============================================================================
// 3. WordClock — Smooth Playback Sync Engine with Configurable Lead Offset
// =============================================================================
public struct WordClockState {
    public var position: Double = 0
    public var wordIndex: Int = -1
    public var lineIndex: Int = 0
    public var wordProgress: Double = 0 // 0..1 within active word
    public var scroll: Double = 0       // Smooth continuous line scroll coordinate
}

public final class WordClock {
    private var smoothScroll: Double = 0
    private var lastPosition: Double = 0
    private var lastUpdateTime: CFAbsoluteTime = CFAbsoluteTimeGetCurrent()
    private var isPlaying: Bool = false
    private var needsScrollSnap: Bool = false

    public func reset(position: Double = 0, isPlaying: Bool = false) {
        self.lastPosition = max(0, position)
        self.isPlaying = isPlaying
        self.lastUpdateTime = CFAbsoluteTimeGetCurrent()
        self.smoothScroll = 0
        self.needsScrollSnap = true
    }

    public func markNeedsScrollSnap() {
        self.needsScrollSnap = true
    }

    public func syncPlayback(position: Double, isPlaying: Bool) {
        let now = CFAbsoluteTimeGetCurrent()
        let cleanPos = max(0, position)
        if self.isPlaying && isPlaying {
            let predicted = self.lastPosition + max(0, now - self.lastUpdateTime)
            let drift = abs(cleanPos - predicted)
            // Smoothly absorb tiny jitter (<0.14s); snap immediately on seek or drift!
            if drift < 0.14 {
                self.lastPosition = predicted * 0.35 + cleanPos * 0.65
            } else {
                self.lastPosition = cleanPos
                if drift > 2.5 { self.needsScrollSnap = true }
            }
        } else {
            self.lastPosition = cleanPos
        }
        self.isPlaying = isPlaying
        self.lastUpdateTime = now
    }

    public func currentPosition(lead: Double) -> Double {
        let now = CFAbsoluteTimeGetCurrent()
        // Never freeze dead if WebView throttles! Extrapolate continuously while playing (capped only at 30s safety).
        let elapsed = max(0, min(30.0, now - lastUpdateTime))
        let extrapolated = isPlaying ? (lastPosition + elapsed) : lastPosition
        return max(0, extrapolated + lead)
    }

    public func evaluate(lines: [LyricLine], words: [LyricWord], lead: Double, dt: Double) -> WordClockState {
        let pos = currentPosition(lead: lead)
        var state = WordClockState(position: pos, wordIndex: -1, lineIndex: 0, wordProgress: 0, scroll: smoothScroll)

        guard !words.isEmpty, !lines.isEmpty else {
            smoothScroll = 0
            return state
        }

        // Binary/linear scan for active word
        var activeWordIdx = -1
        for i in 0..<words.count {
            let w = words[i]
            if pos >= w.start {
                activeWordIdx = i
                if pos <= w.end { break }
            } else {
                break
            }
        }

        if activeWordIdx >= 0 {
            let w = words[activeWordIdx]
            state.wordIndex = activeWordIdx
            state.lineIndex = max(0, min(lines.count - 1, w.line))
            let dur = max(0.06, w.end - w.start)
            state.wordProgress = max(0.0, min(1.0, (pos - w.start) / dur))
        } else {
            state.wordIndex = -1
            state.lineIndex = 0
            state.wordProgress = 0
        }

        // Smooth fractional line target (snaps immediately on new track or big seek!)
        let targetScroll = Double(state.lineIndex)
        if needsScrollSnap || abs(targetScroll - smoothScroll) > 5.0 {
            smoothScroll = targetScroll
            needsScrollSnap = false
        } else {
            let rate = min(1.0, max(0.02, dt * 8.5))
            smoothScroll += (targetScroll - smoothScroll) * rate
        }
        state.scroll = smoothScroll
        return state
    }
}

// =============================================================================
// 4. LyricsCache — Local Persistent On-Disk Cache for Instant Repeat Playback
// =============================================================================
public final class LyricsCache {
    public static let shared = LyricsCache()
    private let cacheURL: URL
    private let lock = NSLock()
    private var entries: [String: CachedLyricsEntry] = [:]

    private init() {
        let base = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first
            ?? URL(fileURLWithPath: NSTemporaryDirectory())
        let dir = base.appendingPathComponent("QELORA", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        self.cacheURL = dir.appendingPathComponent("lyrics_cache_v2.json")
        loadFromDisk()
    }

    private func loadFromDisk() {
        guard let data = try? Data(contentsOf: cacheURL),
              let decoded = try? JSONDecoder().decode([String: CachedLyricsEntry].self, from: data) else {
            return
        }
        entries = decoded
    }

    private func persistToDisk() {
        let snapshot = entries
        DispatchQueue.global(qos: .utility).async { [cacheURL] in
            if let data = try? JSONEncoder().encode(snapshot) {
                try? data.write(to: cacheURL, options: .atomic)
            }
        }
    }

    public func makeKey(title: String, artist: String) -> String {
        return "\(title.lowercased().trimmingCharacters(in: .whitespacesAndNewlines))|\(artist.lowercased().trimmingCharacters(in: .whitespacesAndNewlines))"
    }

    public func get(key: String) -> CachedLyricsEntry? {
        lock.lock()
        defer { lock.unlock() }
        return entries[key]
    }

    public func put(_ entry: CachedLyricsEntry) {
        lock.lock()
        entries[entry.trackKey] = entry
        if entries.count > 250 {
            let sorted = entries.values.sorted { $0.cachedAt > $1.cachedAt }
            entries = Dictionary(uniqueKeysWithValues: sorted.prefix(200).map { ($0.trackKey, $0) })
        }
        lock.unlock()
        persistToDisk()
    }
}

// =============================================================================
// 5. Styles, Backdrops, WordInks & LyricsSettings
// =============================================================================
public enum LyricsStyle: String, CaseIterable, Identifiable {
    case stars
    case orbit
    case wave
    case kinetic
    case neon
    case lines
    case bigWords
    case lens
    case terminal

    public var id: String { rawValue }

    public var title: String {
        switch self {
        case .stars: return "Stars"
        case .orbit: return "Orbit"
        case .wave: return "Wave"
        case .kinetic: return "Kinetic"
        case .neon: return "Neon"
        case .lines: return "Lines"
        case .bigWords: return "Big Words"
        case .lens: return "Lens"
        case .terminal: return "Terminal"
        }
    }

    public var iconName: String {
        switch self {
        case .stars: return "sparkles"
        case .orbit: return "circle.dashed"
        case .wave: return "water.waves"
        case .kinetic: return "rectangle.3.group"
        case .neon: return "bolt.fill"
        case .lines: return "text.aligncenter"
        case .bigWords: return "textformat.size.larger"
        case .lens: return "circle.lefthalf.filled"
        case .terminal: return "terminal"
        }
    }
}

public enum LyricsBackdrop: String, CaseIterable, Identifiable {
    case cover
    case aura
    case black
    case white
    case live

    public var id: String { rawValue }

    public var title: String {
        switch self {
        case .cover: return "Liquid Glass"
        case .aura: return "Aura"
        case .black: return "Black"
        case .white: return "White"
        case .live: return "Live"
        }
    }

    public var shaderMode: Int32 {
        switch self {
        case .cover: return 0
        case .aura: return 1
        case .black: return 2
        case .white: return 3
        case .live: return 4
        }
    }
}

public struct WordInks: Equatable {
    public let id: String
    public let name: String
    public var now: SIMD4<Float>
    public var past: SIMD4<Float>
    public var next: SIMD4<Float>
    public var cursor: SIMD4<Float>

    public static let presets: [WordInks] = [
        WordInks(
            id: "studio",
            name: "Studio White",
            now: SIMD4<Float>(1.00, 1.00, 1.00, 1.0),
            past: SIMD4<Float>(0.85, 0.87, 0.92, 0.48),
            next: SIMD4<Float>(0.80, 0.84, 0.92, 0.34),
            cursor: SIMD4<Float>(0.95, 0.97, 1.00, 1.0)
        ),
        WordInks(
            id: "mint",
            name: "Neon Mint",
            now: SIMD4<Float>(0.24, 0.95, 0.56, 1.0),
            past: SIMD4<Float>(0.78, 0.98, 0.88, 0.52),
            next: SIMD4<Float>(0.72, 0.86, 0.82, 0.34),
            cursor: SIMD4<Float>(0.18, 0.86, 0.44, 1.0)
        ),
        WordInks(
            id: "lavender",
            name: "Starlight",
            now: SIMD4<Float>(0.96, 0.93, 1.00, 1.0),
            past: SIMD4<Float>(0.78, 0.68, 0.98, 0.58),
            next: SIMD4<Float>(0.64, 0.58, 0.88, 0.34),
            cursor: SIMD4<Float>(0.76, 0.55, 1.00, 1.0)
        ),
        WordInks(
            id: "amber",
            name: "Warm Gold",
            now: SIMD4<Float>(1.00, 0.84, 0.42, 1.0),
            past: SIMD4<Float>(1.00, 0.90, 0.72, 0.52),
            next: SIMD4<Float>(0.92, 0.80, 0.65, 0.32),
            cursor: SIMD4<Float>(1.00, 0.66, 0.20, 1.0)
        ),
        WordInks(
            id: "rose",
            name: "Sunset Rose",
            now: SIMD4<Float>(1.00, 0.90, 0.94, 1.0),
            past: SIMD4<Float>(1.00, 0.56, 0.72, 0.56),
            next: SIMD4<Float>(0.88, 0.44, 0.76, 0.36),
            cursor: SIMD4<Float>(1.00, 0.34, 0.58, 1.0)
        ),
        WordInks(
            id: "cyber",
            name: "Cyber Cyan",
            now: SIMD4<Float>(0.78, 0.98, 1.00, 1.0),
            past: SIMD4<Float>(0.36, 0.82, 1.00, 0.56),
            next: SIMD4<Float>(0.68, 0.46, 1.00, 0.38),
            cursor: SIMD4<Float>(0.08, 0.88, 1.00, 1.0)
        ),
        WordInks(
            id: "noir",
            name: "Ink Noir",
            now: SIMD4<Float>(0.08, 0.08, 0.11, 1.0),
            past: SIMD4<Float>(0.16, 0.18, 0.24, 0.50),
            next: SIMD4<Float>(0.26, 0.28, 0.34, 0.32),
            cursor: SIMD4<Float>(0.10, 0.48, 0.96, 1.0)
        )
    ]

    public static func preset(id: String) -> WordInks {
        presets.first(where: { $0.id == id }) ?? presets[0]
    }
}

public final class LyricsSettings: ObservableObject {
    private enum Keys {
        static let style = "qelora_lyrics_style"
        static let backdrop = "qelora_lyrics_backdrop"
        static let inkPreset = "qelora_lyrics_ink"
        static let scatter = "qelora_lyrics_scatter"
        static let tilt = "qelora_lyrics_tilt"
        static let bulge = "qelora_lyrics_bulge"
        static let coverInWords = "qelora_lyrics_coverInWords"
        static let keepScreenOn = "qelora_lyrics_keepScreenOn"
        static let lead = "qelora_lyrics_lead"
    }

    @Published public var style: LyricsStyle {
        didSet { UserDefaults.standard.set(style.rawValue, forKey: Keys.style) }
    }
    @Published public var backdrop: LyricsBackdrop {
        didSet { UserDefaults.standard.set(backdrop.rawValue, forKey: Keys.backdrop) }
    }
    @Published public var inkPresetId: String {
        didSet { UserDefaults.standard.set(inkPresetId, forKey: Keys.inkPreset) }
    }
    @Published public var scatter: Bool {
        didSet { UserDefaults.standard.set(scatter, forKey: Keys.scatter) }
    }
    @Published public var tilt: Bool {
        didSet { UserDefaults.standard.set(tilt, forKey: Keys.tilt) }
    }
    @Published public var bulge: Bool {
        didSet { UserDefaults.standard.set(bulge, forKey: Keys.bulge) }
    }
    @Published public var coverInWords: Bool {
        didSet { UserDefaults.standard.set(coverInWords, forKey: Keys.coverInWords) }
    }
    @Published public var keepScreenOn: Bool {
        didSet { UserDefaults.standard.set(keepScreenOn, forKey: Keys.keepScreenOn); updateDisplaySleepAssertion() }
    }
    @Published public var lead: Double {
        didSet { UserDefaults.standard.set(lead, forKey: Keys.lead) }
    }

    public var inks: WordInks {
        if backdrop == .white && inkPresetId == "studio" {
            return WordInks.preset(id: "noir")
        }
        return WordInks.preset(id: inkPresetId)
    }

    private var sleepAssertionID: IOPMAssertionID = 0
    private var stageVisible = false

    public init() {
        let ud = UserDefaults.standard
        self.style = LyricsStyle(rawValue: ud.string(forKey: Keys.style) ?? "stars") ?? .stars
        self.backdrop = LyricsBackdrop(rawValue: ud.string(forKey: Keys.backdrop) ?? "cover") ?? .cover
        self.inkPresetId = ud.string(forKey: Keys.inkPreset) ?? "lavender"
        self.scatter = ud.object(forKey: Keys.scatter) as? Bool ?? true
        self.tilt = ud.object(forKey: Keys.tilt) as? Bool ?? true
        self.bulge = ud.object(forKey: Keys.bulge) as? Bool ?? false
        self.coverInWords = ud.object(forKey: Keys.coverInWords) as? Bool ?? false
        self.keepScreenOn = ud.object(forKey: Keys.keepScreenOn) as? Bool ?? true
        self.lead = ud.object(forKey: Keys.lead) as? Double ?? 0.08
    }

    deinit {
        releaseDisplaySleepAssertion()
    }

    public func setStageVisible(_ visible: Bool) {
        stageVisible = visible
        updateDisplaySleepAssertion()
    }

    private func updateDisplaySleepAssertion() {
        if stageVisible && keepScreenOn {
            if sleepAssertionID == 0 {
                var id: IOPMAssertionID = 0
                let reason = "QELORA Playful Synced Lyrics Stage" as CFString
                if IOPMAssertionCreateWithName(
                    kIOPMAssertionTypePreventUserIdleDisplaySleep as CFString,
                    IOPMAssertionLevel(kIOPMAssertionLevelOn),
                    reason,
                    &id
                ) == kIOReturnSuccess {
                    sleepAssertionID = id
                }
            }
        } else {
            releaseDisplaySleepAssertion()
        }
    }

    private func releaseDisplaySleepAssertion() {
        if sleepAssertionID != 0 {
            IOPMAssertionRelease(sleepAssertionID)
            sleepAssertionID = 0
        }
    }
}
