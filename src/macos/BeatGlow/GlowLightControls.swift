import Cocoa
import SwiftUI

// =============================================================================
// Visual Style Preview Thumbnail (Rim / Edges / Corners / Sides)
// =============================================================================
private struct BeatGlowStyleThumb: View {
    let style: BeatGlowStyle
    let first: Color
    let second: Color
    let isSelected: Bool

    var body: some View {
        ZStack {
            RoundedRectangle(cornerRadius: 10, style: .continuous)
                .fill(Color.black.opacity(0.86))

            // Style lighting representation
            switch style {
            case .aurora:
                RoundedRectangle(cornerRadius: 10, style: .continuous)
                    .stroke(
                        AngularGradient(
                            colors: [first, Color(red: 0.96, green: 0.36, blue: 0.78), second, Color(red: 0.25, green: 0.92, blue: 0.96), first],
                            center: .center
                        ),
                        lineWidth: 4.0
                    )
                    .blur(radius: 1.4)
                    .shadow(color: first.opacity(0.9), radius: 6)
                    .padding(1.5)
            case .rim:
                RoundedRectangle(cornerRadius: 10, style: .continuous)
                    .trim(from: 0.0, to: 0.48)
                    .stroke(
                        LinearGradient(colors: [.white, first, second.opacity(0.2)], startPoint: .leading, endPoint: .trailing),
                        style: StrokeStyle(lineWidth: 2.4, lineCap: .round)
                    )
                    .shadow(color: .white.opacity(0.95), radius: 4)
                    .padding(1.5)
            case .pulse:
                ZStack {
                    LinearGradient(colors: [first.opacity(0.68), .clear], startPoint: .top, endPoint: .center)
                    LinearGradient(colors: [second.opacity(0.68), .clear], startPoint: .bottom, endPoint: .center)
                    LinearGradient(colors: [first.opacity(0.55), .clear], startPoint: .leading, endPoint: .center)
                    LinearGradient(colors: [second.opacity(0.55), .clear], startPoint: .trailing, endPoint: .center)
                }
                .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
            case .corners:
                ZStack {
                    RadialGradient(colors: [first.opacity(0.88), .clear], center: .topLeading, startRadius: 1, endRadius: 28)
                    RadialGradient(colors: [second.opacity(0.88), .clear], center: .topTrailing, startRadius: 1, endRadius: 28)
                    RadialGradient(colors: [first.opacity(0.88), .clear], center: .bottomTrailing, startRadius: 1, endRadius: 28)
                    RadialGradient(colors: [second.opacity(0.88), .clear], center: .bottomLeading, startRadius: 1, endRadius: 28)
                }
                .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
            case .sides:
                HStack {
                    LinearGradient(colors: [.white.opacity(0.9), first.opacity(0.85), .clear], startPoint: .leading, endPoint: .trailing)
                        .frame(width: 14)
                        .clipShape(Capsule())
                    Spacer()
                    LinearGradient(colors: [.white.opacity(0.9), second.opacity(0.85), .clear], startPoint: .trailing, endPoint: .leading)
                        .frame(width: 14)
                        .clipShape(Capsule())
                }
                .padding(.vertical, 7)
                .padding(.horizontal, 1)
                .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
            }

            // Tiny MacBook notch accent at top center
            VStack {
                RoundedRectangle(cornerRadius: 2, style: .continuous)
                    .fill(Color.black)
                    .frame(width: 16, height: 4)
                Spacer()
            }
        }
        .frame(height: 52)
        .overlay(
            RoundedRectangle(cornerRadius: 10, style: .continuous)
                .stroke(isSelected ? Color.accentColor : Color.white.opacity(0.10), lineWidth: isSelected ? 2 : 1)
        )
    }
}

// =============================================================================
// Circular Swatch Color Picker Control
// =============================================================================
private struct CircularColorSwatchControl: View {
    let label: String
    @Binding var color: Color

    private let presets: [Color] = [
        Color(red: 0.16, green: 0.80, blue: 0.25),
        Color(red: 0.00, green: 0.48, blue: 1.00),
        Color(red: 0.98, green: 0.18, blue: 0.33),
        Color(red: 0.69, green: 0.32, blue: 0.87),
        Color(red: 1.00, green: 0.58, blue: 0.00),
        Color(red: 0.00, green: 0.84, blue: 0.86)
    ]

    var body: some View {
        HStack(spacing: 10) {
            Text(label)
                .font(.system(size: 12.5, weight: .medium))
                .foregroundStyle(.secondary)
                .frame(width: 72, alignment: .leading)

            HStack(spacing: 7) {
                ForEach(0..<presets.count, id: \.self) { idx in
                    let p = presets[idx]
                    Button {
                        color = p
                    } label: {
                        Circle()
                            .fill(p)
                            .frame(width: 20, height: 20)
                            .overlay(
                                Circle()
                                    .stroke(Color.white.opacity(0.28), lineWidth: 1)
                            )
                    }
                    .buttonStyle(.plain)
                }
            }

            Spacer()

            ColorPicker("", selection: $color, supportsOpacity: false)
                .labelsHidden()
                .frame(width: 28, height: 28)
        }
    }
}

// =============================================================================
// GlowLightControls — Native SwiftUI Beat Glow Settings Panel
// =============================================================================
public struct GlowLightControls: View {
    @ObservedObject public var controller: BeatGlowController

    public init(controller: BeatGlowController) {
        self.controller = controller
    }

    private var previewFirstColor: Color {
        if controller.glowOwnColors { return controller.glowFirst }
        let c = controller.coverPalette.accent
        return Color(red: Double(c.x), green: Double(c.y), blue: Double(c.z))
    }

    private var previewSecondColor: Color {
        if controller.glowOwnColors { return controller.glowSecond }
        let c = controller.coverPalette.colourful
        return Color(red: Double(c.x), green: Double(c.y), blue: Double(c.z))
    }

    public var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                // Header: Master Beat Glow Toggle + Live Preview Button
                HStack(alignment: .center, spacing: 12) {
                    VStack(alignment: .leading, spacing: 3) {
                        HStack(spacing: 7) {
                            Image(systemName: "sparkles")
                                .font(.system(size: 15, weight: .semibold))
                                .foregroundStyle(previewFirstColor)
                            Text("Beat Glow")
                                .font(.system(size: 20, weight: .bold))
                        }
                        Text("Real-time Metal edge lighting around your Mac display")
                            .font(.system(size: 12))
                            .foregroundStyle(.secondary)
                    }

                    Spacer()

                    Button {
                        controller.previewBeatGlow()
                    } label: {
                        HStack(spacing: 5) {
                            Image(systemName: controller.isPreviewing ? "waveform.circle.fill" : "play.fill")
                                .font(.system(size: 11, weight: .semibold))
                            Text(controller.isPreviewing ? "Previewing…" : "Preview")
                                .font(.system(size: 12.5, weight: .semibold))
                        }
                        .padding(.horizontal, 12)
                        .padding(.vertical, 6)
                        .background(Capsule().fill(Color.primary.opacity(0.08)))
                    }
                    .buttonStyle(.plain)

                    Toggle("", isOn: $controller.beatGlow)
                        .toggleStyle(.switch)
                        .labelsHidden()
                }

                // Permission Hint Banner (ONLY shown if user explicitly opted into System-Wide App Audio!)
                if controller.systemAudioCapture && controller.status.deaf && controller.motion == .music {
                    VStack(alignment: .leading, spacing: 8) {
                        HStack(alignment: .top, spacing: 9) {
                            Image(systemName: "ear.trianglebadge.exclamationmark")
                                .font(.system(size: 16, weight: .semibold))
                                .foregroundStyle(.orange)
                            VStack(alignment: .leading, spacing: 3) {
                                Text("System Audio Recording Permission Needed")
                                    .font(.system(size: 13, weight: .semibold))
                                Text("To react to beats, allow QELORA under System Settings → Privacy & Security → Screen & System Audio Recording (System Audio Recording Only).")
                                    .font(.system(size: 11.5))
                                    .foregroundStyle(.secondary)
                                    .fixedSize(horizontal: false, vertical: true)
                            }
                        }
                        HStack(spacing: 8) {
                            Button("Open System Settings") {
                                controller.openAudioCaptureSettings()
                            }
                            .buttonStyle(.borderedProminent)
                            .controlSize(.small)

                            Button("Retry Audio Tap") {
                                controller.retryAudioTap()
                            }
                            .buttonStyle(.bordered)
                            .controlSize(.small)
                        }
                    }
                    .padding(12)
                    .background(
                        RoundedRectangle(cornerRadius: 12, style: .continuous)
                            .fill(Color.orange.opacity(0.12))
                    )
                }

                // 1. Style Picker with Visual Thumbnails
                VStack(alignment: .leading, spacing: 10) {
                    Text("Style")
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(.secondary)

                    LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 8), count: 5), spacing: 8) {
                        ForEach(BeatGlowStyle.allCases) { item in
                            Button {
                                controller.style = item
                            } label: {
                                VStack(spacing: 6) {
                                    BeatGlowStyleThumb(
                                        style: item,
                                        first: previewFirstColor,
                                        second: previewSecondColor,
                                        isSelected: controller.style == item
                                    )
                                    Text(item.title)
                                        .font(.system(size: 11.5, weight: controller.style == item ? .semibold : .medium))
                                        .foregroundStyle(controller.style == item ? .primary : .secondary)
                                }
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }
                .padding(14)
                .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(Color.primary.opacity(0.045)))

                // 2. Motion Mode Segmented Picker (Music vs Steady)
                VStack(alignment: .leading, spacing: 8) {
                    HStack {
                        Text("Motion")
                            .font(.system(size: 13, weight: .semibold))
                            .foregroundStyle(.secondary)
                        Spacer()
                        Picker("", selection: $controller.motion) {
                            ForEach(GlowMotion.allCases) { m in
                                Text(m.title).tag(m)
                            }
                        }
                        .pickerStyle(.segmented)
                        .frame(width: 190)
                    }
                    Text(controller.motion.description)
                        .font(.system(size: 12))
                        .foregroundStyle(.secondary)
                }
                .padding(14)
                .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(Color.primary.opacity(0.045)))

                // 3. Thickness & Brightness Sliders
                VStack(alignment: .leading, spacing: 14) {
                    VStack(alignment: .leading, spacing: 6) {
                        HStack {
                            Text("Thickness")
                                .font(.system(size: 13, weight: .medium))
                            Spacer()
                            Text("\(Int(round(controller.glowThickness * 100)))%")
                                .font(.system(size: 12, weight: .medium).monospacedDigit())
                                .foregroundStyle(.secondary)
                        }
                        Slider(value: $controller.glowThickness, in: 0.15...1.0)
                    }

                    VStack(alignment: .leading, spacing: 6) {
                        HStack {
                            Text("Brightness")
                                .font(.system(size: 13, weight: .medium))
                            Spacer()
                            Text("\(Int(round(controller.glowBrightness * 100)))%")
                                .font(.system(size: 12, weight: .medium).monospacedDigit())
                                .foregroundStyle(.secondary)
                        }
                        Slider(value: $controller.glowBrightness, in: 0.15...1.0)
                    }
                }
                .padding(14)
                .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(Color.primary.opacity(0.045)))

                // 4. Colors (Album Art vs Custom Colors)
                VStack(alignment: .leading, spacing: 12) {
                    Toggle(isOn: $controller.glowOwnColors) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text("Use Custom Colors")
                                .font(.system(size: 13, weight: .medium))
                            Text(controller.glowOwnColors
                                 ? "Pick your own primary & secondary edge glow colors"
                                 : "Automatically matches your currently playing album artwork")
                                .font(.system(size: 11.5))
                                .foregroundStyle(.secondary)
                        }
                    }
                    .toggleStyle(.switch)

                    if controller.glowOwnColors {
                        Divider().opacity(0.35)
                        CircularColorSwatchControl(label: "Primary", color: $controller.glowFirst)
                        CircularColorSwatchControl(label: "Secondary", color: $controller.glowSecond)
                    } else {
                        HStack(spacing: 8) {
                            Text("Active Album Palette:")
                                .font(.system(size: 11.5))
                                .foregroundStyle(.secondary)
                            Circle().fill(previewFirstColor).frame(width: 14, height: 14)
                            Circle().fill(previewSecondColor).frame(width: 14, height: 14)
                            Spacer()
                        }
                    }
                }
                .padding(14)
                .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(Color.primary.opacity(0.045)))

                // 5. Lock Screen Toggle
                Toggle(isOn: $controller.glowOnLock) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("On the Lock Screen")
                            .font(.system(size: 13, weight: .medium))
                        Text("The light keeps going while your Mac is locked")
                            .font(.system(size: 11.5))
                            .foregroundStyle(.secondary)
                    }
                }
                .toggleStyle(.switch)
                .padding(14)
                .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(Color.primary.opacity(0.045)))

                // 6. Optional External System Audio Capture (OFF by default — zero permissions needed!)
                Toggle(isOn: $controller.systemAudioCapture) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Listen to Other Mac Apps")
                            .font(.system(size: 13, weight: .medium))
                        Text("Off: Zero-permission QELORA Music & Shorts beat sync • On: System Audio permission")
                            .font(.system(size: 11.5))
                            .foregroundStyle(.secondary)
                    }
                }
                .toggleStyle(.switch)
                .padding(14)
                .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(Color.primary.opacity(0.045)))
            }
            .padding(.horizontal, 20)
            .padding(.top, 28)
            .padding(.bottom, 22)
        }
        .frame(minWidth: 460, minHeight: 580)
        .background(Color(NSColor.windowBackgroundColor))
    }
}

// =============================================================================
// BeatGlowSettingsWindow — Native macOS Window Hosting SwiftUI Controls
// =============================================================================
public final class BeatGlowSettingsWindow {
    private var panel: NSWindow?
    private let controller: BeatGlowController

    public init(controller: BeatGlowController) {
        self.controller = controller
    }

    public func show(appearance: NSAppearance?) {
        if let existing = panel {
            existing.appearance = appearance
            NSApp.activate(ignoringOtherApps: true)
            existing.makeKeyAndOrderFront(nil)
            return
        }

        let hosting = NSHostingView(rootView: GlowLightControls(controller: controller))
        let win = NSWindow(
            contentRect: NSRect(x: 0, y: 0, width: 490, height: 675),
            styleMask: [.titled, .closable, .miniaturizable, .fullSizeContentView],
            backing: .buffered,
            defer: false
        )
        win.title = "Beat Glow"
        win.titlebarAppearsTransparent = true
        win.isMovableByWindowBackground = true
        win.isReleasedWhenClosed = false
        win.appearance = appearance
        win.contentView = hosting
        win.center()
        NSApp.activate(ignoringOtherApps: true)
        win.makeKeyAndOrderFront(nil)
        self.panel = win
    }

    public func updateAppearance(_ appearance: NSAppearance?) {
        panel?.appearance = appearance
    }
}
