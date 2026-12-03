import Cocoa
import Metal
import simd

// =============================================================================
// StarMap — Deterministic Spatial Constellation Graph for `Stars` Mode
// Matches glowing constellation lines, star flares, reticle ring & active pop!
// =============================================================================
public struct StarNode {
    public let wordIndex: Int
    public let text: String
    public let pos: SIMD2<Float>
    public let isPast: Bool
    public let isActive: Bool
    public let isNext: Bool
}

public struct StarMap {
    public let nodes: [StarNode]
    public let edges: [(Int, Int)]

    public static func build(words: [LyricWord],
                             activeIndex: Int,
                             viewport: SIMD2<Float>,
                             time: Float,
                             scatter: Bool) -> StarMap {
        guard !words.isEmpty else { return StarMap(nodes: [], edges: []) }
        let safeActive = max(0, min(words.count - 1, activeIndex < 0 ? 0 : activeIndex))

        // Show a constellation window of ~9–12 words centered around the active word
        let windowStart = max(0, safeActive - 4)
        let windowEnd = min(words.count - 1, safeActive + 6)

        let w = viewport.x
        let h = viewport.y
        let marginX = w * 0.14
        let usableW = max(120, w - marginX * 2)
        let midY = h * 0.52
        let spreadY = h * (scatter ? 0.24 : 0.16)

        var nodes: [StarNode] = []
        let count = max(1, windowEnd - windowStart + 1)

        for idx in windowStart...windowEnd {
            let localIdx = idx - windowStart
            let tNorm = count > 1 ? Float(localIdx) / Float(count - 1) : 0.5
            let h1 = hashFloat(idx * 73 + 11)
            let h2 = hashFloat(idx * 137 + 29)

            // Arrange right-to-left or flowing constellation zig-zag with gentle cosmic drift
            let driftX = sin(time * 0.55 + Float(idx) * 1.1) * 8.0
            let driftY = cos(time * 0.48 + Float(idx) * 1.7) * 7.0
            let jitterX = (h1 - 0.5) * (scatter ? usableW * 0.08 : usableW * 0.03)
            let zigY = ((localIdx % 2 == 0) ? -1.0 : 1.0) * (0.35 + h2 * 0.65) * spreadY

            let px = marginX + tNorm * usableW + jitterX + driftX
            let py = midY + zigY + driftY

            nodes.append(StarNode(
                wordIndex: idx,
                text: words[idx].text,
                pos: SIMD2<Float>(px, py),
                isPast: idx < safeActive,
                isActive: idx == safeActive,
                isNext: idx > safeActive
            ))
        }

        // Connect sequential backbone + triangular cross-chords (authentic star constellation mesh!)
        var edges: [(Int, Int)] = []
        if nodes.count >= 2 {
            for i in 0..<(nodes.count - 1) {
                edges.append((i, i + 1))
            }
            for i in 0..<(nodes.count - 2) {
                if (nodes[i].wordIndex % 2 == 0) || i == 1 {
                    edges.append((i, i + 2))
                }
            }
            if nodes.count >= 5 {
                edges.append((1, min(nodes.count - 1, 4)))
            }
        }
        return StarMap(nodes: nodes, edges: edges)
    }

    private static func hashFloat(_ seed: Int) -> Float {
        var x = UInt32(bitPattern: Int32(truncatingIfNeeded: seed))
        x ^= x >> 16
        x = x &* 0x7feb352d
        x ^= x >> 15
        x = x &* 0x846ca68b
        x ^= x >> 16
        return Float(x & 0xFFFF) / 65535.0
    }
}

// =============================================================================
// TerminalFrame — Monospaced Character-by-Character Typing Layout
// =============================================================================
public struct TerminalFrame {
    public let finished: [String]
    public let typed: String
    public let slot: Int
    public let block: Bool

    public static func build(lines: [LyricLine],
                             words: [LyricWord],
                             clock: WordClockState,
                             time: Float) -> TerminalFrame {
        guard !lines.isEmpty else {
            return TerminalFrame(finished: [], typed: "", slot: 0, block: sin(time * 6.5) > 0)
        }
        let curLineIdx = max(0, min(lines.count - 1, clock.lineIndex))

        // Gather up to 5 previous finished lines
        let startLine = max(0, curLineIdx - 5)
        var finished: [String] = []
        if startLine < curLineIdx {
            for li in startLine..<curLineIdx {
                let ts = formatClockStamp(lines[li].time)
                finished.append("[\(ts)] > \(lines[li].text)")
            }
        }

        // Compute exact character count revealed so far in the current active line
        let lineWords = words.filter { $0.line == curLineIdx }
        let fullText = lines[curLineIdx].text
        let tsNow = formatClockStamp(lines[curLineIdx].time)
        let prefix = "[\(tsNow)] > "

        var revealed = ""
        if lineWords.isEmpty {
            revealed = fullText
        } else {
            var parts: [String] = []
            for w in lineWords {
                if clock.position >= w.end {
                    parts.append(w.text)
                } else if clock.position >= w.start {
                    let frac = max(0.0, min(1.0, (clock.position - w.start) / max(0.05, w.end - w.start)))
                    let chars = max(1, Int(ceil(Double(w.text.count) * frac)))
                    parts.append(String(w.text.prefix(chars)))
                    break
                } else {
                    break
                }
            }
            revealed = parts.joined(separator: " ")
        }

        let typedLine = prefix + revealed
        let blinkOn = sin(time * 7.2) > -0.15
        return TerminalFrame(finished: finished, typed: typedLine, slot: typedLine.count, block: blinkOn)
    }

    private static func formatClockStamp(_ sec: Double) -> String {
        let total = max(0, Int(sec))
        return String(format: "%02d:%02d", total / 60, total % 60)
    }
}

// =============================================================================
// LyricsScene — Generates GPU Quad Draw Lists for All 5 Playful Styles
// =============================================================================
public enum LyricsScene {
    public static func build(style: LyricsStyle,
                             lines: [LyricLine],
                             words: [LyricWord],
                             clock: WordClockState,
                             viewport: SIMD2<Float>,
                             time: Float,
                             beat: Float,
                             settings: LyricsSettings,
                             atlas: GlyphAtlas,
                             status: LyricsStatus) -> [LyricsDrawItem] {
        // Fallback status message when loading / instrumental / no lyrics yet
        if lines.isEmpty || words.isEmpty {
            return buildStatusNotice(status: status, viewport: viewport, time: time, settings: settings, atlas: atlas)
        }

        switch style {
        case .lines:
            return buildLinesStyle(lines: lines, words: words, clock: clock, viewport: viewport,
                                   time: time, beat: beat, settings: settings, atlas: atlas, denseForLens: false)
        case .lens:
            return buildLinesStyle(lines: lines, words: words, clock: clock, viewport: viewport,
                                   time: time, beat: beat, settings: settings, atlas: atlas, denseForLens: true)
        case .bigWords:
            return buildBigWordsStyle(words: words, clock: clock, viewport: viewport,
                                      time: time, beat: beat, settings: settings, atlas: atlas)
        case .stars:
            return buildStarsStyle(words: words, clock: clock, viewport: viewport,
                                   time: time, beat: beat, settings: settings, atlas: atlas)
        case .orbit:
            return buildOrbitStyle(words: words, clock: clock, viewport: viewport,
                                   time: time, beat: beat, settings: settings, atlas: atlas)
        case .wave:
            return buildWaveStyle(words: words, clock: clock, viewport: viewport,
                                  time: time, beat: beat, settings: settings, atlas: atlas)
        case .kinetic:
            return buildKineticStyle(lines: lines, words: words, clock: clock, viewport: viewport,
                                     time: time, beat: beat, settings: settings, atlas: atlas)
        case .neon:
            return buildNeonStyle(lines: lines, words: words, clock: clock, viewport: viewport,
                                  time: time, beat: beat, settings: settings, atlas: atlas)
        case .terminal:
            return buildTerminalStyle(lines: lines, words: words, clock: clock, viewport: viewport,
                                      time: time, settings: settings, atlas: atlas)
        }
    }

    // =========================================================================
    // Status / Instrumental / Waiting Banner
    // =========================================================================
    private static func buildStatusNotice(status: LyricsStatus,
                                          viewport: SIMD2<Float>,
                                          time: Float,
                                          settings: LyricsSettings,
                                          atlas: GlyphAtlas) -> [LyricsDrawItem] {
        let msg = status.label
        let g = atlas.glyph(for: msg, fontSize: 28, bold: true, mono: settings.style == .terminal)
        var u = WordU()
        u.center = SIMD2<Float>(viewport.x * 0.5, viewport.y * 0.5 + sin(time * 1.8) * 4.0)
        u.halfSize = g.half
        u.viewport = viewport
        u.ink = settings.inks.now
        u.textRect = g.textRect
        u.shadow = 0.5
        u.alpha = status == .loading ? (0.55 + 0.35 * sin(time * 3.5)) : 0.85
        u.glow = 0.25
        return [LyricsDrawItem(uniforms: u, texture: g.texture)]
    }

    // =========================================================================
    // Style 1 (`lines`) & Style 3 (`lens`) — Smooth Scrolling Karaoke + Pill Bar
    // =========================================================================
    private static func buildLinesStyle(lines: [LyricLine],
                                        words: [LyricWord],
                                        clock: WordClockState,
                                        viewport: SIMD2<Float>,
                                        time: Float,
                                        beat: Float,
                                        settings: LyricsSettings,
                                        atlas: GlyphAtlas,
                                        denseForLens: Bool) -> [LyricsDrawItem] {
        var out: [LyricsDrawItem] = []
        let inks = settings.inks
        let baseFont: CGFloat = denseForLens
            ? max(32, min(52, CGFloat(viewport.x) * 0.040))
            : max(28, min(46, CGFloat(viewport.x) * 0.036))
        let lineSpacing: Float = Float(baseFont) * (denseForLens ? 1.55 : 1.78)
        let centerY = viewport.y * 0.5
        let maxLineW = viewport.x * 0.78
        let wordGap: Float = Float(baseFont) * 0.32

        // Group words by line index
        var wordsByLine: [Int: [LyricWord]] = [:]
        for w in words {
            wordsByLine[w.line, default: []].append(w)
        }

        let centerLine = Int(round(clock.scroll))
        let visibleRange = max(0, centerLine - 5)...min(lines.count - 1, centerLine + 6)

        for li in visibleRange {
            let lineWords = wordsByLine[li] ?? []
            if lineWords.isEmpty { continue }

            let distLines = Float(Double(li) - clock.scroll)
            let rowY = centerY + distLines * lineSpacing
            if rowY < -100 || rowY > viewport.y + 100 { continue }

            let isActiveLine = (li == clock.lineIndex)
            let rowDistAlpha = max(0.10, 1.0 - abs(distLines) * (denseForLens ? 0.14 : 0.20))

            // Bake glyphs & lay out centered wrapped/single row
            let glyphs = lineWords.map { atlas.glyph(for: $0.text, fontSize: baseFont, bold: true, mono: false) }
            let totalRawW = glyphs.reduce(Float(0)) { $0 + $1.textWidth } + wordGap * Float(max(0, glyphs.count - 1))
            let fitScale: Float = totalRawW > maxLineW ? (maxLineW / max(1, totalRawW)) : 1.0
            let rowWidth = totalRawW * fitScale
            var cursorX = (viewport.x - rowWidth) * 0.5

            for (wi, w) in lineWords.enumerated() {
                let g = glyphs[wi]
                let scaledW = g.textWidth * fitScale
                let cx = cursorX + scaledW * 0.5
                cursorX += scaledW + wordGap * fitScale

                let isCurrentWord = (w.id == clock.wordIndex)
                let isPastWord = (clock.wordIndex >= 0 && w.id < clock.wordIndex)

                var scale = fitScale
                var liftY: Float = 0
                var angle: Float = 0
                var pillAmount: Float = 0
                var glowAmount: Float = 0

                if isCurrentWord {
                    let p = Float(clock.wordProgress)
                    let pop = sin(min(1.0, p * 2.4) * Float.pi * 0.5)
                    scale *= (1.0 + 0.08 * pop + beat * 0.06)
                    liftY = -4.0 * pop
                    pillAmount = denseForLens ? 0.82 : 0.94
                    glowAmount = 0.45 + beat * 0.35
                } else if isActiveLine {
                    scale *= 1.02
                }

                // Playful Scatter & Tilt toggles
                if settings.scatter {
                    let h = sin(Float(w.id) * 12.9898) * 43758.5453
                    let frac = h - floor(h)
                    liftY += (frac - 0.5) * (isActiveLine ? 7.0 : 4.0)
                }
                if settings.tilt {
                    let dir: Float = (w.id % 2 == 0) ? 1.0 : -1.0
                    let tiltMag: Float = isCurrentWord ? (0.048 + beat * 0.035) : 0.015
                    angle = dir * tiltMag * sin(time * 2.4 + Float(w.id))
                }

                var u = WordU()
                u.center = SIMD2<Float>(cx, rowY + liftY)
                u.halfSize = g.half * scale
                u.viewport = viewport
                u.barPad = SIMD2<Float>(10.0 * scale, 5.0 * scale)
                u.textRect = g.textRect

                if isCurrentWord {
                    u.ink = inks.now
                    u.barInk = inks.cursor
                    u.barText = (settings.backdrop == .white) ? SIMD4<Float>(1, 1, 1, 1) : SIMD4<Float>(0.05, 0.05, 0.08, 1)
                } else if isPastWord {
                    u.ink = isActiveLine ? inks.now : inks.past
                } else {
                    u.ink = inks.next
                }

                u.shadow = settings.backdrop == .white ? 0.08 : 0.48
                u.alpha = isCurrentWord ? 1.0 : (isActiveLine ? (isPastWord ? 0.92 : 0.56) : rowDistAlpha)
                u.bar = pillAmount
                u.corner = 11.0 * scale
                u.angle = angle
                u.glow = glowAmount
                u.shape = 0
                out.append(LyricsDrawItem(uniforms: u, texture: g.texture))
            }
        }
        return out
    }

    // =========================================================================
    // Style 2 (`bigWords`) — Oversized Playful Pop-In Stage Typography
    // =========================================================================
    private static func buildBigWordsStyle(words: [LyricWord],
                                           clock: WordClockState,
                                           viewport: SIMD2<Float>,
                                           time: Float,
                                           beat: Float,
                                           settings: LyricsSettings,
                                           atlas: GlyphAtlas) -> [LyricsDrawItem] {
        var out: [LyricsDrawItem] = []
        let inks = settings.inks
        let safeIdx = max(0, min(words.count - 1, clock.wordIndex < 0 ? 0 : clock.wordIndex))
        let bigSize: CGFloat = max(62, min(116, CGFloat(viewport.x) * 0.095))
        let subSize: CGFloat = bigSize * 0.36
        let cx = viewport.x * 0.5
        let cy = viewport.y * 0.5

        // Previous word drifting softly above
        if safeIdx > 0 {
            let prevW = words[safeIdx - 1]
            let pg = atlas.glyph(for: prevW.text, fontSize: subSize, bold: true, mono: false)
            var pu = WordU()
            let offX: Float = settings.scatter ? -viewport.x * 0.14 : 0
            pu.center = SIMD2<Float>(cx + offX, cy - Float(bigSize) * 1.05)
            pu.halfSize = pg.half
            pu.viewport = viewport
            pu.ink = inks.past
            pu.textRect = pg.textRect
            pu.shadow = 0.35
            pu.alpha = 0.42
            pu.angle = settings.tilt ? -0.05 : 0
            out.append(LyricsDrawItem(uniforms: pu, texture: pg.texture))
        }

        // Next word peeking playfully below
        if safeIdx + 1 < words.count {
            let nextW = words[safeIdx + 1]
            let ng = atlas.glyph(for: nextW.text, fontSize: subSize, bold: true, mono: false)
            var nu = WordU()
            let offX: Float = settings.scatter ? viewport.x * 0.14 : 0
            nu.center = SIMD2<Float>(cx + offX, cy + Float(bigSize) * 1.05)
            nu.halfSize = ng.half
            nu.viewport = viewport
            nu.ink = inks.next
            nu.textRect = ng.textRect
            nu.shadow = 0.35
            nu.alpha = 0.34
            nu.angle = settings.tilt ? 0.05 : 0
            out.append(LyricsDrawItem(uniforms: nu, texture: ng.texture))
        }

        // Hero Active Word with spring overshoot bounce, playful tilt & beat-synced glow!
        let activeW = words[safeIdx]
        let g = atlas.glyph(for: activeW.text, fontSize: bigSize, bold: true, mono: false)
        let maxW = viewport.x * 0.84
        let fitScale: Float = g.textWidth > maxW ? (maxW / max(1, g.textWidth)) : 1.0

        let p = Float(clock.wordProgress)
        // Overshoot spring pop at start of word
        let overshoot = 1.0 + 0.18 * exp(-p * 6.5) * sin(p * 14.0) + beat * 0.10
        let scale = fitScale * max(0.85, overshoot)

        var tiltAngle: Float = 0
        if settings.tilt {
            let sign: Float = (safeIdx % 2 == 0) ? 1.0 : -1.0
            tiltAngle = sign * (0.065 + beat * 0.04) * cos(p * 2.2)
        }
        let scatterX: Float = settings.scatter ? sin(Float(safeIdx) * 3.7) * 28.0 : 0
        let scatterY: Float = settings.scatter ? cos(Float(safeIdx) * 2.3) * 18.0 : 0

        var u = WordU()
        u.center = SIMD2<Float>(cx + scatterX, cy + scatterY)
        u.halfSize = g.half * scale
        u.viewport = viewport
        u.ink = inks.now
        u.textRect = g.textRect
        u.shadow = 0.58
        u.alpha = 1.0
        u.angle = tiltAngle
        u.glow = 0.58 + beat * 0.45
        out.append(LyricsDrawItem(uniforms: u, texture: g.texture))

        return out
    }

    // =========================================================================
    // Style 4 (`stars`) — Spatial Constellation Graph (Matches Uploaded Images!)
    // Glowing constellation lines + 4-point star flares + active target ring + giant glow word!
    // =========================================================================
    private static func buildStarsStyle(words: [LyricWord],
                                        clock: WordClockState,
                                        viewport: SIMD2<Float>,
                                        time: Float,
                                        beat: Float,
                                        settings: LyricsSettings,
                                        atlas: GlyphAtlas) -> [LyricsDrawItem] {
        var out: [LyricsDrawItem] = []
        let inks = settings.inks
        let starMap = StarMap.build(words: words, activeIndex: clock.wordIndex, viewport: viewport, time: time, scatter: settings.scatter)
        let dummy = atlas.dummyTexture

        // 1. Constellation connecting lines (shape = 1.0)
        for (aIdx, bIdx) in starMap.edges {
            let a = starMap.nodes[aIdx]
            let b = starMap.nodes[bIdx]
            let delta = b.pos - a.pos
            let len = length(delta)
            guard len > 2 else { continue }
            let mid = (a.pos + b.pos) * 0.5
            let angle = atan2(delta.y, delta.x)
            let touchesActive = a.isActive || b.isActive

            var lu = WordU()
            lu.center = mid
            lu.halfSize = SIMD2<Float>(len * 0.5 + 8.0, touchesActive ? 10.0 : 7.0)
            lu.viewport = viewport
            lu.ink = touchesActive ? inks.now : inks.past
            lu.alpha = touchesActive ? 0.85 : (a.isPast && b.isPast ? 0.52 : 0.34)
            lu.angle = angle
            lu.glow = touchesActive ? 4.5 : 2.6
            lu.shape = 1.0 // Procedural analytical line
            lu.stroke = touchesActive ? 1.35 : 0.85
            out.append(LyricsDrawItem(uniforms: lu, texture: dummy))
        }

        // 2. Star nodes (4-point star flares) + Active word glowing reticle ring (shape = 2.0)
        for node in starMap.nodes {
            let twinkle = 0.72 + 0.28 * sin(time * 3.8 + Float(node.wordIndex) * 1.9)
            let starRadius: Float = node.isActive ? (34.0 + beat * 12.0) : (node.isPast ? 15.0 : 12.0)

            var su = WordU()
            su.center = node.pos
            su.halfSize = SIMD2<Float>(starRadius, starRadius)
            su.viewport = viewport
            su.ink = node.isActive ? inks.now : inks.past
            su.alpha = node.isActive ? 1.0 : (node.isPast ? 0.85 * twinkle : 0.55 * twinkle)
            su.glow = node.isActive ? 10.0 : 4.2
            su.shape = 3.0 // 4-point celestial star flare
            su.stroke = node.isActive ? 2.2 : 1.15
            out.append(LyricsDrawItem(uniforms: su, texture: dummy))

            // Glowing circular reticle ring around the active star node (exact reference aesthetic!)
            if node.isActive {
                let ringSize: Float = 32.0 + beat * 9.0
                var ru = WordU()
                ru.center = node.pos
                ru.halfSize = SIMD2<Float>(ringSize, ringSize)
                ru.viewport = viewport
                ru.ink = inks.now
                ru.alpha = 0.92
                ru.glow = 5.5
                ru.shape = 2.0 // Procedural analytical ring
                ru.stroke = 1.5
                out.append(LyricsDrawItem(uniforms: ru, texture: dummy))
            }
        }

        // 3. Word typography anchored cleanly beneath each star node (active word pops huge & luminous!)
        let smallFont: CGFloat = max(14, min(20, CGFloat(viewport.x) * 0.015))
        let activeFont: CGFloat = max(44, min(72, CGFloat(viewport.x) * 0.056))

        for node in starMap.nodes {
            let g = atlas.glyph(for: node.text, fontSize: node.isActive ? activeFont : smallFont, bold: true, mono: false)
            let p = Float(clock.wordProgress)
            let activeScale: Float = node.isActive ? (1.0 + 0.12 * sin(min(1.0, p * 3.0) * Float.pi * 0.5) + beat * 0.08) : 1.0
            let yOffset: Float = node.isActive ? (Float(activeFont) * 0.72 + 12.0) : (Float(smallFont) * 0.9 + 8.0)

            var wu = WordU()
            wu.center = SIMD2<Float>(node.pos.x, node.pos.y + yOffset)
            wu.halfSize = g.half * activeScale
            wu.viewport = viewport
            wu.textRect = g.textRect
            wu.ink = node.isActive ? inks.now : (node.isPast ? inks.past : inks.next)
            wu.shadow = 0.55
            wu.alpha = node.isActive ? 1.0 : (node.isPast ? 0.80 : 0.58)
            wu.glow = node.isActive ? (0.68 + beat * 0.35) : 0.15
            if settings.tilt && node.isActive {
                wu.angle = ((node.wordIndex % 2 == 0) ? 1.0 : -1.0) * 0.04
            }
            out.append(LyricsDrawItem(uniforms: wu, texture: g.texture))
        }

        return out
    }

    // =========================================================================
    // Style 5 (`terminal`) — Monospaced Typing Feed with Blinking Cursor Block
    // =========================================================================
    private static func buildTerminalStyle(lines: [LyricLine],
                                           words: [LyricWord],
                                           clock: WordClockState,
                                           viewport: SIMD2<Float>,
                                           time: Float,
                                           settings: LyricsSettings,
                                           atlas: GlyphAtlas) -> [LyricsDrawItem] {
        var out: [LyricsDrawItem] = []
        let inks = settings.inks
        let frame = TerminalFrame.build(lines: lines, words: words, clock: clock, time: time)
        let fontSize: CGFloat = max(18, min(28, CGFloat(viewport.x) * 0.021))
        let rowStep: Float = Float(fontSize) * 1.92
        let leftX: Float = max(48, viewport.x * 0.12)
        let activeY: Float = viewport.y * 0.56
        let maxW: Float = viewport.x - leftX * 2.0

        // Finished history lines scrolling upward
        for (i, lineStr) in frame.finished.enumerated() {
            let offsetFromActive = frame.finished.count - i
            let y = activeY - Float(offsetFromActive) * rowStep
            let g = atlas.glyph(for: lineStr, fontSize: fontSize, bold: false, mono: true)
            let fit: Float = g.textWidth > maxW ? (maxW / max(1, g.textWidth)) : 1.0

            var u = WordU()
            u.center = SIMD2<Float>(leftX + g.textWidth * fit * 0.5, y)
            u.halfSize = g.half * fit
            u.viewport = viewport
            u.textRect = g.textRect
            u.ink = inks.past
            u.shadow = 0.25
            u.alpha = max(0.20, 0.72 - Float(offsetFromActive) * 0.10)
            out.append(LyricsDrawItem(uniforms: u, texture: g.texture))
        }

        // Active typed line
        let typedText = frame.typed.isEmpty ? "[00:00] > " : frame.typed
        let tg = atlas.glyph(for: typedText, fontSize: fontSize, bold: true, mono: true)
        let fit: Float = tg.textWidth > (maxW - 22) ? ((maxW - 22) / max(1, tg.textWidth)) : 1.0
        let typedWidth = tg.textWidth * fit

        var tu = WordU()
        tu.center = SIMD2<Float>(leftX + typedWidth * 0.5, activeY)
        tu.halfSize = tg.half * fit
        tu.viewport = viewport
        tu.textRect = tg.textRect
        tu.ink = inks.now
        tu.shadow = 0.35
        tu.alpha = 1.0
        tu.glow = 0.32
        out.append(LyricsDrawItem(uniforms: tu, texture: tg.texture))

        // Blinking solid terminal cursor block right at `slot`!
        if frame.block {
            let cursorGlyph = atlas.glyph(for: "█", fontSize: fontSize, bold: true, mono: true)
            var cu = WordU()
            cu.center = SIMD2<Float>(leftX + typedWidth + Float(fontSize) * 0.42, activeY)
            cu.halfSize = cursorGlyph.half * fit
            cu.viewport = viewport
            cu.textRect = cursorGlyph.textRect
            cu.ink = inks.cursor
            cu.alpha = 0.95
            cu.glow = 0.55
            out.append(LyricsDrawItem(uniforms: cu, texture: cursorGlyph.texture))
        }

        return out
    }

    // =========================================================================
    // Style 6 (`orbit`) — 3D Celestial Orbital Ring (Words Glide in Perspective!)
    // =========================================================================
    private static func buildOrbitStyle(words: [LyricWord],
                                        clock: WordClockState,
                                        viewport: SIMD2<Float>,
                                        time: Float,
                                        beat: Float,
                                        settings: LyricsSettings,
                                        atlas: GlyphAtlas) -> [LyricsDrawItem] {
        var out: [LyricsDrawItem] = []
        let inks = settings.inks
        let dummy = atlas.dummyTexture
        let safeIdx = max(0, min(words.count - 1, clock.wordIndex < 0 ? 0 : clock.wordIndex))
        let smoothPos = Float(safeIdx) + Float(clock.wordProgress) * 0.65

        let cx = viewport.x * 0.5
        let cy = viewport.y * 0.50
        let rx = viewport.x * 0.36
        let ry = viewport.y * 0.25

        // 1. Ambient orbital concentric glowing rings + central star core
        let outerRingR = min(viewport.x, viewport.y) * (0.37 + beat * 0.015)
        var rOuter = WordU()
        rOuter.center = SIMD2<Float>(cx, cy)
        rOuter.halfSize = SIMD2<Float>(outerRingR, outerRingR * 0.68)
        rOuter.viewport = viewport
        rOuter.ink = inks.past
        rOuter.alpha = 0.26 + beat * 0.14
        rOuter.glow = 5.0
        rOuter.shape = 2.0
        rOuter.stroke = 1.1
        out.append(LyricsDrawItem(uniforms: rOuter, texture: dummy))

        var rInner = WordU()
        rInner.center = SIMD2<Float>(cx, cy)
        rInner.halfSize = SIMD2<Float>(outerRingR * 0.54, outerRingR * 0.37)
        rInner.viewport = viewport
        rInner.ink = inks.cursor
        rInner.alpha = 0.22 + beat * 0.18
        rInner.glow = 6.5
        rInner.shape = 2.0
        rInner.stroke = 1.0
        out.append(LyricsDrawItem(uniforms: rInner, texture: dummy))

        // Subtle central celestial spark
        var coreStar = WordU()
        coreStar.center = SIMD2<Float>(cx, cy)
        let starSz: Float = 24.0 + beat * 12.0
        coreStar.halfSize = SIMD2<Float>(starSz, starSz)
        coreStar.viewport = viewport
        coreStar.ink = inks.cursor
        coreStar.alpha = 0.65 + beat * 0.28
        coreStar.glow = 9.0
        coreStar.shape = 3.0
        coreStar.stroke = 1.6
        out.append(LyricsDrawItem(uniforms: coreStar, texture: dummy))

        // 2. Orbiting word slots sorted back-to-front by Z depth!
        let winStart = max(0, safeIdx - 4)
        let winEnd = min(words.count - 1, safeIdx + 5)
        let activeFont: CGFloat = max(46, min(78, CGFloat(viewport.x) * 0.060))
        let orbitFont: CGFloat = max(20, min(32, CGFloat(viewport.x) * 0.024))

        struct OrbitEntry {
            let idx: Int
            let x: Float
            let y: Float
            let depth: Float // -1 (far back) .. +1 (front hero)
            let isActive: Bool
        }

        var entries: [OrbitEntry] = []
        for idx in winStart...winEnd {
            let delta = Float(idx) - smoothPos
            // Angle = pi/2 places delta == 0 right at the front-bottom hero apex!
            let theta = Float.pi * 0.5 + delta * 0.56
            let depth = sin(theta) // +1 at front, -1 at back
            let scatterJitter = settings.scatter ? sin(Float(idx) * 4.1 + time * 0.7) * 14.0 : 0.0
            let px = cx + cos(theta) * rx
            let py = cy + sin(theta) * ry + scatterJitter
            entries.append(OrbitEntry(idx: idx, x: px, y: py, depth: depth, isActive: idx == safeIdx))
        }
        // Painter's algorithm: draw farthest words first, hero active word on top!
        entries.sort { a, b in
            if a.isActive != b.isActive { return !a.isActive }
            return a.depth < b.depth
        }

        for e in entries {
            let w = words[e.idx]
            let depth01 = (e.depth + 1.0) * 0.5 // 0..1
            let g = atlas.glyph(for: w.text, fontSize: e.isActive ? activeFont : orbitFont, bold: true, mono: false)
            let maxW = viewport.x * 0.78
            let fit: Float = g.textWidth > maxW ? (maxW / max(1, g.textWidth)) : 1.0

            let p = Float(clock.wordProgress)
            let pop: Float = e.isActive ? (1.0 + 0.14 * sin(min(1.0, p * 2.8) * Float.pi * 0.5) + beat * 0.08) : (0.55 + 0.45 * depth01)
            let scale = fit * pop

            // Little glowing orbital moon dot right above each non-active word
            if !e.isActive {
                var dot = WordU()
                dot.center = SIMD2<Float>(e.x, e.y - Float(orbitFont) * scale * 0.82)
                dot.halfSize = SIMD2<Float>(9, 9)
                dot.viewport = viewport
                dot.ink = e.idx < safeIdx ? inks.past : inks.cursor
                dot.alpha = 0.25 + 0.45 * depth01
                dot.glow = 3.5
                dot.shape = 3.0
                dot.stroke = 1.0
                out.append(LyricsDrawItem(uniforms: dot, texture: dummy))
            }

            var wu = WordU()
            wu.center = SIMD2<Float>(e.x, e.y)
            wu.halfSize = g.half * scale
            wu.viewport = viewport
            wu.textRect = g.textRect
            wu.ink = e.isActive ? inks.now : (e.idx < safeIdx ? inks.past : inks.next)
            wu.shadow = 0.55
            wu.alpha = e.isActive ? 1.0 : (0.18 + 0.62 * depth01)
            wu.glow = e.isActive ? (0.72 + beat * 0.35) : (0.12 * depth01)
            if settings.tilt {
                wu.angle = e.isActive ? (sin(time * 2.2) * 0.035) : ((e.x - cx) / max(rx, 1.0)) * 0.09
            }
            out.append(LyricsDrawItem(uniforms: wu, texture: g.texture))
        }
        return out
    }

    // =========================================================================
    // Style 7 (`wave`) — Liquid Audio Ribbon (Words Surf a Living Sound Wave!)
    // =========================================================================
    private static func buildWaveStyle(words: [LyricWord],
                                       clock: WordClockState,
                                       viewport: SIMD2<Float>,
                                       time: Float,
                                       beat: Float,
                                       settings: LyricsSettings,
                                       atlas: GlyphAtlas) -> [LyricsDrawItem] {
        var out: [LyricsDrawItem] = []
        let inks = settings.inks
        let dummy = atlas.dummyTexture
        let safeIdx = max(0, min(words.count - 1, clock.wordIndex < 0 ? 0 : clock.wordIndex))
        let smoothIdx = Float(safeIdx) + Float(clock.wordProgress) * 0.55

        let cx = viewport.x * 0.5
        let cy = viewport.y * 0.52
        let waveAmp: Float = viewport.y * (0.13 + beat * 0.045)
        let slotSpacing: Float = max(120, viewport.x * 0.165)

        let winStart = max(0, safeIdx - 4)
        let winEnd = min(words.count - 1, safeIdx + 5)

        let activeFont: CGFloat = max(48, min(78, CGFloat(viewport.x) * 0.062))
        let subFont: CGFloat = max(22, min(32, CGFloat(viewport.x) * 0.025))

        var anchors: [(idx: Int, pos: SIMD2<Float>, isActive: Bool)] = []
        for idx in winStart...winEnd {
            let delta = Float(idx) - smoothIdx
            let x = cx + delta * slotSpacing
            let wavePhase = delta * 1.05 - time * 2.4
            let ripple = sin(wavePhase) * waveAmp + cos(wavePhase * 0.5 + 1.2) * (waveAmp * 0.25)
            // Lift active word gracefully onto a glowing wave crest!
            let activeCrest: Float = (idx == safeIdx) ? (-26.0 - beat * 14.0) : 0
            let y = cy + ripple + activeCrest
            anchors.append((idx, SIMD2<Float>(x, y), idx == safeIdx))
        }

        // 1. Luminous fluid ribbon lines connecting wave anchors underneath the words
        if anchors.count >= 2 {
            for i in 0..<(anchors.count - 1) {
                let a = anchors[i].pos + SIMD2<Float>(0, 36)
                let b = anchors[i + 1].pos + SIMD2<Float>(0, 36)
                let d = b - a
                let len = length(d)
                guard len > 2 else { continue }
                let touchesActive = anchors[i].isActive || anchors[i + 1].isActive

                var lu = WordU()
                lu.center = (a + b) * 0.5
                lu.halfSize = SIMD2<Float>(len * 0.5 + 10.0, touchesActive ? 14.0 : 9.0)
                lu.viewport = viewport
                lu.ink = touchesActive ? inks.cursor : inks.past
                lu.alpha = touchesActive ? 0.90 : 0.42
                lu.angle = atan2(d.y, d.x)
                lu.glow = touchesActive ? 7.0 : 3.2
                lu.shape = 1.0
                lu.stroke = touchesActive ? 2.2 : 1.15
                out.append(LyricsDrawItem(uniforms: lu, texture: dummy))
            }
        }

        // 2. Wave-surfing word typography + crest spark
        for a in anchors {
            if a.pos.x < -220 || a.pos.x > viewport.x + 220 { continue }
            let w = words[a.idx]
            let distFade = max(0.14, 1.0 - abs(a.pos.x - cx) / max(viewport.x * 0.58, 1.0))
            let g = atlas.glyph(for: w.text, fontSize: a.isActive ? activeFont : subFont, bold: true, mono: false)
            let p = Float(clock.wordProgress)
            let scale: Float = a.isActive ? (1.0 + 0.14 * sin(min(1.0, p * 3.0) * Float.pi * 0.5) + beat * 0.08) : 1.0

            if a.isActive {
                var spark = WordU()
                spark.center = a.pos + SIMD2<Float>(0, Float(activeFont) * 0.62)
                let sSz: Float = 24.0 + beat * 11.0
                spark.halfSize = SIMD2<Float>(sSz, sSz)
                spark.viewport = viewport
                spark.ink = inks.cursor
                spark.alpha = 0.95
                spark.glow = 8.0
                spark.shape = 3.0
                spark.stroke = 1.9
                out.append(LyricsDrawItem(uniforms: spark, texture: dummy))
            }

            var wu = WordU()
            wu.center = a.pos
            wu.halfSize = g.half * scale
            wu.viewport = viewport
            wu.textRect = g.textRect
            wu.ink = a.isActive ? inks.now : (a.idx < safeIdx ? inks.past : inks.next)
            wu.shadow = 0.55
            wu.alpha = a.isActive ? 1.0 : distFade * 0.85
            wu.glow = a.isActive ? (0.72 + beat * 0.35) : 0.15
            if settings.tilt {
                let slopeAngle = cos((Float(a.idx) - smoothIdx) * 1.05 - time * 2.4) * 0.12
                wu.angle = a.isActive ? slopeAngle * 0.45 : slopeAngle
            }
            out.append(LyricsDrawItem(uniforms: wu, texture: g.texture))
        }
        return out
    }

    // =========================================================================
    // Style 8 (`kinetic`) — Swiss Editorial Kinetic Poster Stage
    // =========================================================================
    private static func buildKineticStyle(lines: [LyricLine],
                                          words: [LyricWord],
                                          clock: WordClockState,
                                          viewport: SIMD2<Float>,
                                          time: Float,
                                          beat: Float,
                                          settings: LyricsSettings,
                                          atlas: GlyphAtlas) -> [LyricsDrawItem] {
        var out: [LyricsDrawItem] = []
        let inks = settings.inks
        let dummy = atlas.dummyTexture
        let curLine = max(0, min(lines.count - 1, clock.lineIndex))
        let lineWords = words.filter { $0.line == curLine }
        guard !lineWords.isEmpty else { return out }

        let safeWordIdx = max(0, min(words.count - 1, clock.wordIndex < 0 ? 0 : clock.wordIndex))
        let w = viewport.x
        let h = viewport.y

        // 1. Crisp Swiss architectural accent lines pulsing subtly on beats
        let ruleW = w * (0.36 + beat * 0.08)
        var topRule = WordU()
        topRule.center = SIMD2<Float>(w * 0.5, h * 0.21)
        topRule.halfSize = SIMD2<Float>(ruleW, 6.0)
        topRule.viewport = viewport
        topRule.ink = inks.cursor
        topRule.alpha = 0.38 + beat * 0.28
        topRule.glow = 4.0
        topRule.shape = 1.0
        topRule.stroke = 1.2
        out.append(LyricsDrawItem(uniforms: topRule, texture: dummy))

        var botRule = topRule
        botRule.center = SIMD2<Float>(w * 0.5, h * 0.79)
        out.append(LyricsDrawItem(uniforms: botRule, texture: dummy))

        // 2. Sculptural multi-row asymmetric poster grid for every word in the active line
        let count = lineWords.count
        let maxPerRow = count <= 4 ? 2 : 3
        let rows = Int(ceil(Double(count) / Double(maxPerRow)))
        let rowStep = min(h * 0.21, (h * 0.50) / Float(max(1, rows)))
        let startY = h * 0.50 - Float(rows - 1) * rowStep * 0.5

        let heroFont: CGFloat = max(46, min(82, CGFloat(w) * 0.066))
        let sideFont: CGFloat = max(30, min(52, CGFloat(w) * 0.042))

        for (i, word) in lineWords.enumerated() {
            let row = i / maxPerRow
            let col = i % maxPerRow
            let itemsInRow = min(maxPerRow, count - row * maxPerRow)
            let isCurrent = (word.id == safeWordIdx)
            let isPast = (word.id < safeWordIdx)

            // Editorial staggered horizontal offsets (alternating left/right visual rhythm!)
            let staggerX: Float = (row % 2 == 0) ? -w * 0.045 : w * 0.045
            let rowSpan = w * (itemsInRow == 1 ? 0.0 : (itemsInRow == 2 ? 0.42 : 0.62))
            let tCol: Float = itemsInRow > 1 ? (Float(col) / Float(itemsInRow - 1) - 0.5) : 0.0
            let cx = w * 0.5 + tCol * rowSpan + (settings.scatter ? staggerX : 0)
            let cy = startY + Float(row) * rowStep

            let g = atlas.glyph(for: word.text, fontSize: isCurrent ? heroFont : sideFont, bold: true, mono: false)
            let maxSlotW = w * (itemsInRow == 1 ? 0.80 : (0.78 / Float(itemsInRow)))
            let fit: Float = g.textWidth > maxSlotW ? (maxSlotW / max(1, g.textWidth)) : 1.0

            let p = Float(clock.wordProgress)
            let elasticPop: Float = isCurrent ? (1.0 + 0.16 * exp(-p * 6.0) * sin(p * 12.0) + beat * 0.08) : 1.0
            let scale = fit * elasticPop

            var u = WordU()
            u.center = SIMD2<Float>(cx, cy)
            u.halfSize = g.half * scale
            u.viewport = viewport
            u.textRect = g.textRect
            u.barPad = SIMD2<Float>(16.0 * scale, 7.0 * scale)
            u.corner = 14.0 * scale

            if isCurrent {
                u.ink = inks.now
                u.bar = 0.94
                u.barInk = inks.cursor
                u.barText = (settings.backdrop == .white) ? SIMD4<Float>(1, 1, 1, 1) : SIMD4<Float>(0.05, 0.05, 0.08, 1)
                u.alpha = 1.0
                u.glow = 0.52 + beat * 0.35
                u.angle = settings.tilt ? (((i % 2 == 0) ? -1.0 : 1.0) * 0.042) : 0
            } else if isPast {
                u.ink = inks.now
                u.alpha = 0.78
                u.glow = 0.14
                u.angle = 0
            } else {
                u.ink = inks.next
                u.alpha = 0.36
                u.glow = 0.0
                u.angle = 0
            }
            u.shadow = 0.52
            out.append(LyricsDrawItem(uniforms: u, texture: g.texture))
        }

        // Next line preview whisper at bottom
        if curLine + 1 < lines.count {
            let preview = lines[curLine + 1].text
            let pg = atlas.glyph(for: preview, fontSize: 18, bold: false, mono: false)
            let pFit = pg.textWidth > w * 0.72 ? (w * 0.72 / max(1, pg.textWidth)) : 1.0
            var pu = WordU()
            pu.center = SIMD2<Float>(w * 0.5, h * 0.855)
            pu.halfSize = pg.half * pFit
            pu.viewport = viewport
            pu.textRect = pg.textRect
            pu.ink = inks.next
            pu.alpha = 0.42
            pu.shadow = 0.3
            out.append(LyricsDrawItem(uniforms: pu, texture: pg.texture))
        }
        return out
    }

    // =========================================================================
    // Style 9 (`neon`) — Cyberpunk Synthwave Dual-Tube Neon Stage
    // =========================================================================
    private static func buildNeonStyle(lines: [LyricLine],
                                       words: [LyricWord],
                                       clock: WordClockState,
                                       viewport: SIMD2<Float>,
                                       time: Float,
                                       beat: Float,
                                       settings: LyricsSettings,
                                       atlas: GlyphAtlas) -> [LyricsDrawItem] {
        var out: [LyricsDrawItem] = []
        let inks = settings.inks
        let dummy = atlas.dummyTexture
        let baseFont: CGFloat = max(32, min(52, CGFloat(viewport.x) * 0.042))
        let lineSpacing: Float = Float(baseFont) * 1.92
        let centerY = viewport.y * 0.50
        let maxLineW = viewport.x * 0.80
        let wordGap: Float = Float(baseFont) * 0.34

        // 1. Glowing electric neon horizon laser bar right beneath the active line!
        let barW = viewport.x * (0.40 + beat * 0.07)
        var neonBar = WordU()
        neonBar.center = SIMD2<Float>(viewport.x * 0.5, centerY + Float(baseFont) * 0.74)
        neonBar.halfSize = SIMD2<Float>(barW, 12.0 + beat * 5.0)
        neonBar.viewport = viewport
        neonBar.ink = inks.cursor
        neonBar.alpha = 0.82 + beat * 0.18
        neonBar.glow = 8.5 + beat * 4.0
        neonBar.shape = 1.0
        neonBar.stroke = 2.0 + beat * 0.8
        out.append(LyricsDrawItem(uniforms: neonBar, texture: dummy))

        var wordsByLine: [Int: [LyricWord]] = [:]
        for w in words { wordsByLine[w.line, default: []].append(w) }

        let centerLine = Int(round(clock.scroll))
        let visibleRange = max(0, centerLine - 3)...min(lines.count - 1, centerLine + 3)

        for li in visibleRange {
            let lineWords = wordsByLine[li] ?? []
            if lineWords.isEmpty { continue }

            let distLines = Float(Double(li) - clock.scroll)
            let rowY = centerY + distLines * lineSpacing
            if rowY < -100 || rowY > viewport.y + 100 { continue }

            let isActiveLine = (li == clock.lineIndex)
            let depthScale: Float = max(0.64, 1.0 - abs(distLines) * 0.16)
            let rowAlpha: Float = max(0.14, 1.0 - abs(distLines) * 0.30)

            let glyphs = lineWords.map { atlas.glyph(for: $0.text, fontSize: baseFont, bold: true, mono: false) }
            let totalRawW = glyphs.reduce(Float(0)) { $0 + $1.textWidth } + wordGap * Float(max(0, glyphs.count - 1))
            let fitScale: Float = (totalRawW > maxLineW ? (maxLineW / max(1, totalRawW)) : 1.0) * depthScale
            let rowWidth = totalRawW * fitScale
            var cursorX = (viewport.x - rowWidth) * 0.5

            for (wi, w) in lineWords.enumerated() {
                let g = glyphs[wi]
                let scaledW = g.textWidth * fitScale
                let cx = cursorX + scaledW * 0.5
                cursorX += scaledW + wordGap * fitScale

                let isCurrent = (w.id == clock.wordIndex)
                let isPast = (clock.wordIndex >= 0 && w.id < clock.wordIndex)
                let flicker: Float = isCurrent ? (0.94 + 0.06 * sin(time * 34.0)) : 1.0
                let scale = fitScale * (isCurrent ? (1.12 + beat * 0.08) : 1.0)

                // Chromatic electric neon echo tube offset behind the active word!
                if isCurrent {
                    var echo = WordU()
                    echo.center = SIMD2<Float>(cx + 3.5 + beat * 2.0, rowY + 2.5)
                    echo.halfSize = g.half * scale
                    echo.viewport = viewport
                    echo.textRect = g.textRect
                    echo.ink = inks.cursor
                    echo.alpha = 0.78 * flicker
                    echo.glow = 1.0
                    if settings.tilt { echo.angle = sin(time * 2.5 + Float(w.id)) * 0.03 }
                    out.append(LyricsDrawItem(uniforms: echo, texture: g.texture))
                }

                var u = WordU()
                u.center = SIMD2<Float>(cx, rowY)
                u.halfSize = g.half * scale
                u.viewport = viewport
                u.textRect = g.textRect
                u.ink = isCurrent ? SIMD4<Float>(1, 1, 1, 1) : (isActiveLine ? (isPast ? inks.cursor : inks.now) : (isPast ? inks.past : inks.next))
                u.shadow = 0.60
                u.alpha = isCurrent ? flicker : (isActiveLine ? (isPast ? 0.92 : 0.52) : rowAlpha * 0.75)
                u.glow = isCurrent ? (0.95 + beat * 0.35) : (isActiveLine && isPast ? 0.42 : 0.10)
                if settings.tilt && isCurrent { u.angle = sin(time * 2.5 + Float(w.id)) * 0.03 }
                out.append(LyricsDrawItem(uniforms: u, texture: g.texture))
            }
        }
        return out
    }
}
