import Cocoa
import QuartzCore
import MetalKit
import simd

// =============================================================================
// BeatGlowStyle — 5 Unified 120fps Metal Aesthetic Lighting Styles
// =============================================================================
public enum BeatGlowStyle: String, CaseIterable, Identifiable {
    case aurora
    case rim
    case pulse
    case corners
    case sides

    public var id: String { rawValue }

    public var title: String {
        switch self {
        case .aurora: return "Aurora"
        case .rim: return "Laser"
        case .pulse: return "Pulse"
        case .corners: return "Corners"
        case .sides: return "Sides"
        }
    }

    public var subtitle: String {
        switch self {
        case .aurora: return "Iridescent liquid prism silk flowing around edges & notch"
        case .rim: return "Razor-sharp circular orbital laser beam hugging the bezel"
        case .pulse: return "Velvety Ambilight breathing perimeter halo"
        case .corners: return "Dreamy radial liquid-light orbs orbiting the 4 corners"
        case .sides: return "Sleek tapered studio neon prism arcs along left & right"
        }
    }

    public var shaderMode: Int32 {
        switch self {
        case .rim: return 0
        case .aurora: return 1
        case .pulse: return 2
        case .corners: return 3
        case .sides: return 4
        }
    }
}

// =============================================================================
// DisplayGeometry — Screen Corner Radius & MacBook Notch Cutout Detection
// =============================================================================
public struct DisplayGeometry {
    public var size: CGSize
    public var cornerRadius: CGFloat
    public var notchWidth: CGFloat
    public var notchHeight: CGFloat
    public var notchRound: CGFloat

    public static func detect(for screen: NSScreen) -> DisplayGeometry {
        let frame = screen.frame
        var notchW: CGFloat = 0
        var notchH: CGFloat = 0
        var cornerR: CGFloat = 0
        var notchR: CGFloat = 0

        if #available(macOS 12.0, *) {
            let topInset = screen.safeAreaInsets.top
            if topInset > 0,
               let leftRect = screen.auxiliaryTopLeftArea,
               let rightRect = screen.auxiliaryTopRightArea {
                let gap = max(0, rightRect.minX - leftRect.maxX)
                if gap > 40 && gap < frame.width * 0.5 {
                    notchW = gap
                    notchH = topInset
                    notchR = min(11.0, topInset * 0.32)
                    cornerR = 14.0
                }
            }
        }

        if cornerR == 0 && screen == NSScreen.screens.first && frame.width <= 1800 {
            cornerR = 6.0
        }

        return DisplayGeometry(
            size: frame.size,
            cornerRadius: cornerR,
            notchWidth: notchW,
            notchHeight: notchH,
            notchRound: notchR
        )
    }
}

// =============================================================================
// EdgeGlow — Transparent Click-Through Metal Overlay Window + Lock Overlay
// All 5 styles run smoothly on GPU via GlowRimView (zero clunky CA boxes!)
// =============================================================================
public final class EdgeGlow {
    public private(set) var window: NSPanel?
    public private(set) var lockWindow: NSPanel?

    private var primaryRim: GlowRimView?
    private var lockRim: GlowRimView?

    private var style: BeatGlowStyle = .aurora
    private var glowOnLock: Bool = false
    private var active: Bool = false

    private var intensity: Float = 0
    private var targetIntensity: Float = 0
    private var phase: Float = 0
    private var waveTime: Float = 0
    private var currentFirst = SIMD4<Float>(0.55, 0.36, 1.0, 1.0)
    private var currentSecond = SIMD4<Float>(0.10, 0.78, 1.0, 1.0)
    private var targetFirst = SIMD4<Float>(0.55, 0.36, 1.0, 1.0)
    private var targetSecond = SIMD4<Float>(0.10, 0.78, 1.0, 1.0)

    private var thickness: Float = 0.55
    private var brightness: Float = 0.80
    private var ribbonArc: Float = 0.45
    private var phaseSpeed: Float = 0.16
    private var waveSpeed: Float = 1.0

    private var screenObserver: NSObjectProtocol?
    private var geometry: DisplayGeometry = DisplayGeometry(
        size: CGSize(width: 1440, height: 900),
        cornerRadius: 12, notchWidth: 0, notchHeight: 0, notchRound: 0
    )

    public var frameInputProvider: ((Double) -> FrameInput)?

    public struct FrameInput {
        public var intensity: Float
        public var thickness: Float
        public var brightness: Float
        public var phaseSpeed: Float
        public var waveSpeed: Float
        public var arc: Float
        public var first: SIMD4<Float>
        public var second: SIMD4<Float>

        public init(intensity: Float, thickness: Float, brightness: Float,
                    phaseSpeed: Float, waveSpeed: Float, arc: Float,
                    first: SIMD4<Float>, second: SIMD4<Float>) {
            self.intensity = intensity
            self.thickness = thickness
            self.brightness = brightness
            self.phaseSpeed = phaseSpeed
            self.waveSpeed = waveSpeed
            self.arc = arc
            self.first = first
            self.second = second
        }
    }

    public init() {
        screenObserver = NotificationCenter.default.addObserver(
            forName: NSApplication.didChangeScreenParametersNotification,
            object: nil,
            queue: .main
        ) { [weak self] _ in
            self?.repositionOverlays()
        }
    }

    deinit {
        if let obs = screenObserver {
            NotificationCenter.default.removeObserver(obs)
        }
        hide()
    }

    public func setStyle(_ newStyle: BeatGlowStyle) {
        self.style = newStyle
    }

    public func setGlowOnLock(_ enabled: Bool) {
        self.glowOnLock = enabled
        if active {
            if enabled {
                ensureLockWindow()
                lockWindow?.orderFrontRegardless()
                lockRim?.isPaused = false
            } else {
                teardownLockWindow()
            }
        }
    }

    public func show() {
        active = true
        ensurePrimaryWindow()
        if glowOnLock {
            ensureLockWindow()
            lockWindow?.orderFrontRegardless()
            lockRim?.isPaused = false
        }
        window?.orderFrontRegardless()
        primaryRim?.isPaused = false
    }

    public func hide() {
        active = false
        primaryRim?.isPaused = true
        lockRim?.isPaused = true
        window?.orderOut(nil)
        teardownLockWindow()
    }

    private func makeOverlayPanel(frame: NSRect, level: NSWindow.Level) -> (NSPanel, GlowRimView) {
        let panel = NSPanel(
            contentRect: frame,
            styleMask: [.borderless, .nonactivatingPanel],
            backing: .buffered,
            defer: false
        )
        panel.isOpaque = false
        panel.backgroundColor = .clear
        panel.hasShadow = false
        panel.ignoresMouseEvents = true
        panel.hidesOnDeactivate = false
        panel.level = level
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary, .ignoresCycle]
        panel.isReleasedWhenClosed = false
        panel.sharingType = .none

        let view = GlowRimView(frame: NSRect(origin: .zero, size: frame.size))
        view.autoresizingMask = [.width, .height]
        panel.contentView = view
        return (panel, view)
    }

    private func ensurePrimaryWindow() {
        guard let screen = NSScreen.main ?? NSScreen.screens.first else { return }
        geometry = DisplayGeometry.detect(for: screen)
        if let existing = window {
            existing.setFrame(screen.frame, display: true)
            return
        }
        let level = NSWindow.Level(rawValue: Int(CGWindowLevelForKey(.screenSaverWindow)) - 1)
        let (panel, view) = makeOverlayPanel(frame: screen.frame, level: level)
        view.renderer?.onFrameTick = { [weak self] dt in
            self?.stepFrame(dt: dt)
        }
        self.window = panel
        self.primaryRim = view
    }

    private func ensureLockWindow() {
        guard let screen = NSScreen.main ?? NSScreen.screens.first else { return }
        if let existing = lockWindow {
            existing.setFrame(screen.frame, display: true)
            return
        }
        let lockLevel = NSWindow.Level(rawValue: Int(CGShieldingWindowLevel()) + 1)
        let (panel, view) = makeOverlayPanel(frame: screen.frame, level: lockLevel)
        self.lockWindow = panel
        self.lockRim = view
    }

    private func teardownLockWindow() {
        lockRim?.isPaused = true
        lockWindow?.orderOut(nil)
        lockWindow?.close()
        lockWindow = nil
        lockRim = nil
    }

    private func repositionOverlays() {
        guard let screen = NSScreen.main ?? NSScreen.screens.first else { return }
        geometry = DisplayGeometry.detect(for: screen)
        window?.setFrame(screen.frame, display: true)
        lockWindow?.setFrame(screen.frame, display: true)
    }

    private func stepFrame(dt: Double) {
        guard active else { return }

        if let input = frameInputProvider?(dt) {
            targetIntensity = input.intensity
            thickness = input.thickness
            brightness = input.brightness
            phaseSpeed = input.phaseSpeed
            waveSpeed = input.waveSpeed
            ribbonArc = input.arc
            targetFirst = input.first
            targetSecond = input.second
        }

        let dtF = Float(dt)
        let lerpRate: Float = targetIntensity > intensity ? min(1.0, dtF * 18.0) : min(1.0, dtF * 6.5)
        intensity += (targetIntensity - intensity) * lerpRate

        let colorRate = min(1.0, dtF * 3.8)
        currentFirst += (targetFirst - currentFirst) * colorRate
        currentSecond += (targetSecond - currentSecond) * colorRate

        phase = (phase + phaseSpeed * dtF).truncatingRemainder(dividingBy: 1.0)
        if phase < 0 { phase += 1.0 }
        waveTime += waveSpeed * dtF

        let power = max(0, min(1.35, intensity * (0.30 + brightness * 0.90)))

        var u = RimUniforms()
        u.size = SIMD2<Float>(Float(geometry.size.width), Float(geometry.size.height))
        u.corner = Float(geometry.cornerRadius)
        u.stroke = 1.6 + thickness * 3.2 + intensity * 1.5
        u.notch = SIMD2<Float>(Float(geometry.notchWidth), Float(geometry.notchHeight))
        u.notchRound = Float(geometry.notchRound)
        u.reach = 7.0 + thickness * 16.0 + intensity * 9.0
        u.power = power
        u.phase = phase
        u.arc = ribbonArc
        u.time = waveTime
        u.first = currentFirst
        u.second = currentSecond
        u.styleMode = style.shaderMode

        primaryRim?.renderer?.uniforms = u
        lockRim?.renderer?.uniforms = u
    }
}
