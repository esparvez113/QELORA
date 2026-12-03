import Cocoa
import Metal
import MetalKit
import simd

// =============================================================================
// RimUniforms — Exact 16-byte aligned Metal Uniforms struct `U`
// =============================================================================
public struct RimUniforms {
    public var size: SIMD2<Float> = SIMD2<Float>(1440, 900) // 0..8
    public var corner: Float = 14.0                         // 8..12
    public var stroke: Float = 3.2                          // 12..16

    public var notch: SIMD2<Float> = SIMD2<Float>(0, 0)     // 16..24
    public var notchRound: Float = 10.0                     // 24..28
    public var reach: Float = 18.0                          // 28..32

    public var power: Float = 0.0                           // 32..36
    public var phase: Float = 0.0                           // 36..40
    public var arc: Float = 0.45                            // 40..44
    public var time: Float = 0.0                            // 44..48

    public var first: SIMD4<Float> = SIMD4<Float>(0.55, 0.36, 1.0, 1.0)  // 48..64
    public var second: SIMD4<Float> = SIMD4<Float>(0.10, 0.78, 1.0, 1.0) // 64..80

    public var styleMode: Int32 = 1 // 0=laser(rim), 1=aurora, 2=pulse, 3=corners, 4=sides (80..84)
    public var _pad0: Float = 0     // 84..88
    public var _pad1: Float = 0     // 88..92
    public var _pad2: Float = 0     // 92..96

    public init() {}
}

// =============================================================================
// Unified 5-Style Aesthetic Metal Beat Glow Shader (`rim_v` + `rim_f`)
// Modes:
//   0 = Laser Rim   — Razor-sharp circular orbital laser hugging edges & notch
//   1 = Aurora      — Iridescent Apple-Intelligence / Northern Lights liquid silk prism
//   2 = Pulse       — Velvety Ambilight breathing perimeter halo
//   3 = Corners     — Dreamy radial liquid-light corner orbs
//   4 = Sides       — Sleek tapered studio neon light arcs along left & right edges
// =============================================================================
private let kGlowRimMetalSource = """
#include <metal_stdlib>
using namespace metal;

struct VOut {
    float4 pos [[position]];
    float2 uv;
};

struct U {
    float2 size;
    float corner;
    float stroke;

    float2 notch;
    float notchRound;
    float reach;

    float power;
    float phase;
    float arc;
    float time;

    float4 first;
    float4 second;

    int styleMode;
    float _pad0;
    float _pad1;
    float _pad2;
};

static inline float boxSDF(float2 p, float2 halfExtents, float radius) {
    float r = min(radius, min(halfExtents.x, halfExtents.y));
    float2 q = abs(p) - (halfExtents - float2(r));
    return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}

static inline float softMin(float a, float b, float k) {
    float kk = max(k, 0.0001);
    float h = clamp(0.5 + 0.5 * (b - a) / kk, 0.0, 1.0);
    return mix(b, a, h) - kk * h * (1.0 - h);
}

static inline float softMax(float a, float b, float k) {
    return -softMin(-a, -b, k);
}

// Strictly 1-periodic iridescent cosine palette (zero seam at t=0/1 wrap, Apple Intelligence prism!)
static inline float3 iridescentColor(float3 c1, float3 c2, float t) {
    float tau = 6.2831853;
    float a = t * tau;
    float3 prism = clamp(float3(
        0.58 + 0.42 * sin(a + 0.35),
        0.42 + 0.48 * sin(a + 2.25),
        0.70 + 0.30 * sin(a + 4.25)
    ), 0.0, 1.0);
    float w1 = 0.5 + 0.5 * sin(a);
    float w2 = 0.5 + 0.5 * cos(a * 2.0 - 0.8);
    return mix(mix(c1, c2, w1), prism, 0.44 * w2 + 0.14);
}

// Full-screen triangle via vertex_id (uv from 0..1)
vertex VOut rim_v(uint vid [[vertex_id]]) {
    float2 pos[3] = {
        float2(-1.0, -1.0),
        float2( 3.0, -1.0),
        float2(-1.0,  3.0)
    };
    VOut out;
    out.pos = float4(pos[vid], 0.0, 1.0);
    out.uv = pos[vid] * 0.5 + 0.5;
    out.uv.y = 1.0 - out.uv.y;
    return out;
}

fragment float4 rim_f(VOut in [[stage_in]], constant U &u [[buffer(0)]]) {
    if (u.power <= 0.0005) {
        return float4(0.0);
    }

    float2 size = max(u.size, float2(1.0));
    float2 pt = in.uv * size;
    float2 halfS = size * 0.5;
    float2 p = pt - halfS;

    // 1. Screen rounded box SDF + corner seam-free soft edge distance
    float screen = boxSDF(p, halfS, u.corner);
    float2 edges = halfS - abs(p);
    float kCorner = max(u.corner * 1.45, 18.0);
    float soft = softMin(edges.x, edges.y, kCorner);
    float inside = max(-screen, 0.0);

    // 2. MacBook Notch union with smooth rounded top-edge fillet (strictly transparent inside notch!)
    float boundarySDF = screen;
    if (u.notch.x > 0.5 && u.notch.y > 0.5) {
        float2 nHalf = float2(u.notch.x * 0.5, u.notch.y);
        float2 nCenter = float2(0.0, -halfS.y);
        float notchSDF = boxSDF(p - nCenter, nHalf, u.notchRound);
        float join = max(u.notchRound * 1.3, 4.0);
        boundarySDF = softMax(screen, -notchSDF, join);
        if (boundarySDF > 0.5) {
            return float4(0.0);
        }
        inside = max(-boundarySDF, 0.0);
        soft = softMin(soft, max(notchSDF, 0.0), join);
    } else if (boundarySDF > 0.5) {
        return float4(0.0);
    }

    float dist = mix(inside, soft, 0.32);

    // 3. Normalized clockwise perimeter coordinate `along` (0..1 starting from top-left)
    float w = size.x;
    float h = size.y;
    float perim = 2.0 * (w + h);
    float dTop = pt.y;
    float dRight = w - pt.x;
    float dBottom = h - pt.y;
    float dLeft = pt.x;
    float minD = min(min(dTop, dRight), min(dBottom, dLeft));

    float along = 0.0;
    if (minD == dTop) {
        along = pt.x / perim;
    } else if (minD == dRight) {
        along = (w + pt.y) / perim;
    } else if (minD == dBottom) {
        along = (w + h + (w - pt.x)) / perim;
    } else {
        along = (2.0 * w + h + (h - pt.y)) / perim;
    }

    float turn = along * 6.2831853;
    float T = u.time;
    float waves = 0.5 * sin(turn * 3.0 + T * 2.3)
                + 0.3 * sin(turn * 7.0 - T * 3.4 + 1.3)
                + 0.2 * sin(turn * 13.0 + T * 5.1 + 4.0);

    // =========================================================================
    // STYLE 1: AURORA — Aesthetic Iridescent Liquid Prism Silk (Apple Intelligence Feel!)
    // =========================================================================
    if (u.styleMode == 1) {
        // Dual counter-orbiting silk waves with harmonic color dispersion
        float prismPhase = fract(along - u.phase * 0.85 + 0.045 * sin(turn * 2.0 + T * 1.6));
        float3 col = iridescentColor(u.first.rgb, u.second.rgb, prismPhase);

        // Two overlapping luminous silk filaments undulating smoothly
        float waveA = 0.55 + 0.45 * sin(turn * 2.0 - u.phase * 6.28318 + T * 1.4);
        float waveB = 0.55 + 0.45 * cos(turn * 5.0 + u.phase * 6.28318 * 1.3 - T * 1.9);
        float silkMod = 0.58 + 0.42 * (waveA * 0.62 + waveB * 0.38);

        float silkStroke = max(1.8, u.stroke * (1.25 + 0.35 * waves));
        float silkReach = max(10.0, u.reach * (1.75 + 0.38 * waves));

        float rimLine = 1.0 - smoothstep(0.0, silkStroke, dist);
        float innerSilk = exp(-dist / max(silkReach * 0.38, 3.0));
        float softMist = exp(-dist / max(silkReach * 1.05, 8.0));

        float energy = (rimLine * 0.92 + innerSilk * 0.58 + softMist * 0.22) * silkMod * u.power;
        float alpha = clamp(energy, 0.0, 1.0);
        // Pearlescent white-kissed edge highlight
        float3 rgb = mix(col, float3(1.0), clamp(rimLine * 0.38 * silkMod, 0.0, 0.52));
        return float4(rgb * alpha, alpha);
    }

    // =========================================================================
    // STYLE 2: PULSE — Soft Velvety Ambilight Breathing Perimeter Halo
    // =========================================================================
    if (u.styleMode == 2) {
        float angle = atan2(p.y, p.x) + u.phase * 6.2831853;
        float3 col = mix(u.first.rgb, u.second.rgb, 0.5 + 0.5 * sin(angle));
        float breath = 0.72 + 0.28 * sin(turn * 2.0 + T * 1.2);
        float haloReach = max(18.0, u.reach * 2.6);
        float innerGlow = exp(-dist / max(haloReach * 0.36, 6.0));
        float outerGlow = exp(-dist / max(haloReach * 1.10, 16.0));
        float softEdge = 1.0 - smoothstep(0.0, max(2.2, u.stroke * 0.9), dist);

        float energy = (softEdge * 0.42 + innerGlow * 0.56 + outerGlow * 0.24) * breath * u.power;
        float alpha = clamp(energy, 0.0, 0.92);
        float3 rgb = mix(col, float3(1.0), softEdge * 0.16);
        return float4(rgb * alpha, alpha);
    }

    // =========================================================================
    // STYLE 3: CORNERS — Dreamy Liquid-Light Diagonal Corner Orbs
    // =========================================================================
    if (u.styleMode == 3) {
        float2 normP = p / halfS; // -1..1
        float2 cTL = float2(-1.0, -1.0);
        float2 cTR = float2( 1.0, -1.0);
        float2 cBR = float2( 1.0,  1.0);
        float2 cBL = float2(-1.0,  1.0);
        float aspect = w / max(h, 1.0);
        float2 sc = float2(aspect, 1.0);

        float radius = 0.55 + clamp(u.reach / 90.0, 0.0, 0.45);
        float gTL = exp(-dot((normP - cTL) * sc, (normP - cTL) * sc) / (radius * radius * 0.55));
        float gTR = exp(-dot((normP - cTR) * sc, (normP - cTR) * sc) / (radius * radius * 0.55));
        float gBR = exp(-dot((normP - cBR) * sc, (normP - cBR) * sc) / (radius * radius * 0.55));
        float gBL = exp(-dot((normP - cBL) * sc, (normP - cBL) * sc) / (radius * radius * 0.55));

        float orbitA = 0.65 + 0.35 * sin(u.phase * 6.28318);
        float orbitB = 0.65 + 0.35 * cos(u.phase * 6.28318);
        float wA = (gTL + gBR) * orbitA;
        float wB = (gTR + gBL) * orbitB;
        float total = clamp((wA + wB) * 0.88 * u.power, 0.0, 0.95);
        float3 rgb = mix(u.first.rgb, u.second.rgb, clamp(wB / max(wA + wB, 0.001), 0.0, 1.0));
        // Subtle crisp corner bezel kiss
        float rimKiss = (1.0 - smoothstep(0.0, u.stroke * 1.3, dist)) * total * 0.32;
        rgb = mix(rgb, float3(1.0), rimKiss);
        return float4(rgb * total, total);
    }

    // =========================================================================
    // STYLE 4: SIDES — Sleek Tapered Neon Studio Prism Bars (Left & Right Edges)
    // =========================================================================
    if (u.styleMode == 4) {
        // Taper gracefully toward top & bottom so bars float like glowing studio light tubes!
        float vNorm = abs(p.y / max(halfS.y, 1.0)); // 0 at vertical center, 1 at top/bottom
        float vTaper = 1.0 - smoothstep(0.45, 0.96, vNorm);
        float dSide = min(dLeft, dRight);
        float isRight = step(dRight, dLeft);

        float barStroke = max(2.0, u.stroke * 1.15);
        float barReach = max(12.0, u.reach * 1.9);
        float core = 1.0 - smoothstep(0.0, barStroke, dSide);
        float bloom = exp(-dSide / max(barReach * 0.42, 4.0));
        float mist = exp(-dSide / max(barReach * 1.15, 10.0));

        float pulseSlide = 0.72 + 0.28 * sin(in.uv.y * 6.28318 + u.phase * 6.28318 * (isRight > 0.5 ? -1.0 : 1.0));
        float energy = (core * 1.05 + bloom * 0.58 + mist * 0.20) * vTaper * pulseSlide * u.power;
        float alpha = clamp(energy, 0.0, 1.0);
        float3 col = mix(u.first.rgb, u.second.rgb, isRight);
        float3 rgb = mix(col, float3(1.0), clamp(core * 0.45 * vTaper, 0.0, 0.6));
        return float4(rgb * alpha, alpha);
    }

    // =========================================================================
    // STYLE 0: LASER RIM — Crisp Circular Orbital Laser Filament (Hugging Notch!)
    // =========================================================================
    float taper = 1.0;
    float baseRim = 0.0;
    float3 baseColor;
    if (u.arc < 0.999) {
        float rel = fract(u.phase - along);
        float headSharp = smoothstep(0.0, min(0.035, u.arc * 0.14), rel);
        float tailFade = 1.0 - smoothstep(min(0.05, u.arc * 0.16), u.arc, rel);
        float comet = headSharp * tailFade;
        float rel2 = fract(u.phase + 0.5 - along);
        float comet2 = smoothstep(0.0, 0.04, rel2) * (1.0 - smoothstep(0.06, u.arc * 0.55, rel2)) * 0.38;
        taper = clamp(comet + comet2, 0.0, 1.0);
        baseRim = 0.22;
        float blendT = clamp(rel / max(u.arc, 0.001), 0.0, 1.0);
        baseColor = mix(u.first.rgb, u.second.rgb, blendT);
    } else {
        float angle = atan2(p.y, p.x) + u.phase * 6.2831853;
        baseColor = mix(u.first.rgb, u.second.rgb, 0.5 + 0.5 * sin(angle));
    }

    float dynStroke = max(1.1, u.stroke * (1.0 + 0.16 * waves));
    float dynReach = max(3.5, u.reach * (1.0 + 0.14 * waves));

    float line = 1.0 - smoothstep(0.0, dynStroke, dist);
    float laserCore = 1.0 - smoothstep(0.0, max(0.9, dynStroke * 0.52), dist);
    float nearGlow = exp(-dist / max(dynReach * 0.28, 1.8));
    float farGlow = exp(-dist / max(dynReach * 0.72, 4.0));

    float beamWeight = max(baseRim, taper);
    float energy = (laserCore * 1.15 * beamWeight
                  + line * 0.72 * beamWeight
                  + nearGlow * 0.34 * taper
                  + farGlow * 0.11 * taper) * u.power;
    float alpha = clamp(energy, 0.0, 1.0);
    float coreWhite = clamp(laserCore * (0.36 + 0.34 * taper), 0.0, 0.72);
    float3 rgb = mix(baseColor, float3(1.0), coreWhite);
    return float4(rgb * alpha, alpha);
}
"""

// =============================================================================
// GlowRimRenderer — Compiles Metal Pipeline & Renders All 5 Beat Glow Styles
// =============================================================================
public final class GlowRimRenderer: NSObject, MTKViewDelegate {
    private let device: MTLDevice
    private let commandQueue: MTLCommandQueue
    private var pipelineState: MTLRenderPipelineState?
    public var uniforms = RimUniforms()
    public var onFrameTick: ((Double) -> Void)?
    private var lastFrameTime: CFAbsoluteTime = CFAbsoluteTimeGetCurrent()

    public init?(mtkView: MTKView) {
        guard let dev = mtkView.device ?? MTLCreateSystemDefaultDevice(),
              let queue = dev.makeCommandQueue() else {
            return nil
        }
        self.device = dev
        self.commandQueue = queue
        super.init()

        mtkView.device = dev
        mtkView.colorPixelFormat = .bgra8Unorm
        mtkView.framebufferOnly = true
        mtkView.clearColor = MTLClearColor(red: 0, green: 0, blue: 0, alpha: 0)
        mtkView.layer?.isOpaque = false
        mtkView.layer?.backgroundColor = NSColor.clear.cgColor
        mtkView.preferredFramesPerSecond = 120
        mtkView.enableSetNeedsDisplay = false
        mtkView.isPaused = true

        buildPipeline(pixelFormat: mtkView.colorPixelFormat)
        mtkView.delegate = self
    }

    private func buildPipeline(pixelFormat: MTLPixelFormat) {
        do {
            let library = try device.makeLibrary(source: kGlowRimMetalSource, options: nil)
            guard let vFn = library.makeFunction(name: "rim_v"),
                  let fFn = library.makeFunction(name: "rim_f") else {
                return
            }
            let desc = MTLRenderPipelineDescriptor()
            desc.vertexFunction = vFn
            desc.fragmentFunction = fFn
            if let att = desc.colorAttachments[0] {
                att.pixelFormat = pixelFormat
                att.isBlendingEnabled = true
                att.sourceRGBBlendFactor = .one
                att.destinationRGBBlendFactor = .oneMinusSourceAlpha
                att.rgbBlendOperation = .add
                att.sourceAlphaBlendFactor = .one
                att.destinationAlphaBlendFactor = .oneMinusSourceAlpha
                att.alphaBlendOperation = .add
            }
            pipelineState = try device.makeRenderPipelineState(descriptor: desc)
        } catch {
            print("[BeatGlow] Metal pipeline compile error: \(error)")
        }
    }

    public func mtkView(_ view: MTKView, drawableSizeWillChange size: CGSize) {
        let scale = view.window?.backingScaleFactor ?? NSScreen.main?.backingScaleFactor ?? 2.0
        uniforms.size = SIMD2<Float>(Float(size.width / scale), Float(size.height / scale))
    }

    public func draw(in view: MTKView) {
        let now = CFAbsoluteTimeGetCurrent()
        let dt = min(0.05, max(0.001, now - lastFrameTime))
        lastFrameTime = now

        onFrameTick?(dt)

        guard let pipeline = pipelineState,
              let rpd = view.currentRenderPassDescriptor,
              let drawable = view.currentDrawable,
              let cmdBuf = commandQueue.makeCommandBuffer(),
              let encoder = cmdBuf.makeRenderCommandEncoder(descriptor: rpd) else {
            return
        }

        let bounds = view.bounds
        if bounds.width > 1 && bounds.height > 1 {
            uniforms.size = SIMD2<Float>(Float(bounds.width), Float(bounds.height))
        }

        encoder.setRenderPipelineState(pipeline)
        var u = uniforms
        encoder.setFragmentBytes(&u, length: MemoryLayout<RimUniforms>.stride, index: 0)
        encoder.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: 3)
        encoder.endEncoding()

        cmdBuf.present(drawable)
        cmdBuf.commit()
    }
}

// =============================================================================
// GlowRimView — Transparent Premultiplied Full-Screen Metal MTKView
// =============================================================================
public final class GlowRimView: MTKView {
    public private(set) var renderer: GlowRimRenderer?

    public init(frame: NSRect) {
        let dev = MTLCreateSystemDefaultDevice()
        super.init(frame: frame, device: dev)
        wantsLayer = true
        layer?.isOpaque = false
        layer?.backgroundColor = NSColor.clear.cgColor
        renderer = GlowRimRenderer(mtkView: self)
    }

    required init(coder: NSCoder) {
        fatalError("init(coder:) not supported")
    }

    public override var isOpaque: Bool { false }
    public override func hitTest(_ point: NSPoint) -> NSView? { nil }
}
