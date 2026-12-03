import Cocoa
import Metal
import MetalKit
import CoreImage
import simd

// =============================================================================
// Exact 16-Byte Aligned Metal Uniform Structs (BackU, WordU, FrontU)
// =============================================================================
public struct BackU {
    public var aspect: Float = 1.6
    public var time: Float = 0
    public var mode: Int32 = 0
    public var alpha: Float = 1.0
    public var width: Float = 1280
    public var height: Float = 800
    public var _pad0: Float = 0
    public var _pad1: Float = 0

    public init() {}
}

public struct WordU {
    public var center: SIMD2<Float> = .zero      // 0..8
    public var halfSize: SIMD2<Float> = .zero    // 8..16
    public var viewport: SIMD2<Float> = .zero    // 16..24
    public var barPad: SIMD2<Float> = .zero      // 24..32
    public var ink: SIMD4<Float> = SIMD4<Float>(1, 1, 1, 1)        // 32..48
    public var barInk: SIMD4<Float> = SIMD4<Float>(1, 1, 1, 0.92)  // 48..64
    public var textRect: SIMD4<Float> = SIMD4<Float>(0, 0, 1, 1)   // 64..80
    public var barText: SIMD4<Float> = SIMD4<Float>(0.06, 0.06, 0.08, 1) // 80..96
    public var shadow: Float = 0.45              // 96..100
    public var alpha: Float = 1.0                // 100..104
    public var bar: Float = 0.0                  // 104..108
    public var corner: Float = 12.0              // 108..112
    public var angle: Float = 0.0                // 112..116
    public var glow: Float = 0.0                 // 116..120
    public var shape: Float = 0.0                // 120..124 (0=glyph, 1=line, 2=ring, 3=star)
    public var stroke: Float = 1.5               // 124..128

    public init() {}
}

public struct FrontU {
    public var aspect: Float = 1.6
    public var lens: Float = -1.0 // < 0 disables 3D bulge lens; >= 0 enables lens strength
    public var centre: Float = 0.5
    public var fill: Float = 0.0  // > 0 reveals album artwork inside rendered typography

    public init() {}
}

// =============================================================================
// 3-Pass Metal Shading Language Pipeline (back_f -> word_v/word_f -> front_f)
// =============================================================================
private let kLyricsMetalSource = """
#include <metal_stdlib>
using namespace metal;

struct FullVOut {
    float4 pos [[position]];
    float2 uv;
};

struct WordVOut {
    float4 pos [[position]];
    float2 uv;
    float2 localPt; // Local coordinates in points relative to quad center
};

struct BackU {
    float aspect;
    float time;
    int mode;
    float alpha;
    float width;
    float height;
    float _pad0;
    float _pad1;
};

struct WordU {
    float2 center;
    float2 halfSize;
    float2 viewport;
    float2 barPad;
    float4 ink;
    float4 barInk;
    float4 textRect;
    float4 barText;
    float shadow;
    float alpha;
    float bar;
    float corner;
    float angle;
    float glow;
    float shape;
    float stroke;
};

struct FrontU {
    float aspect;
    float lens;
    float centre;
    float fill;
};

// Hash + smooth value noise + FBM for Liquid Glass & Aura flow
static inline float hash21(float2 p) {
    p = fract(p * float2(234.34, 435.345));
    p += dot(p, p + 34.23);
    return fract(p.x * p.y);
}

static inline float vnoise(float2 p) {
    float2 i = floor(p);
    float2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + float2(1.0, 0.0));
    float c = hash21(i + float2(0.0, 1.0));
    float d = hash21(i + float2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

static inline float fbm(float2 p) {
    float v = 0.0;
    float a = 0.5;
    float2x2 rot = float2x2(0.8, 0.6, -0.6, 0.8);
    for (int i = 0; i < 4; i++) {
        v += a * vnoise(p);
        p = rot * p * 2.02 + float2(13.1, 7.7);
        a *= 0.5;
    }
    return v;
}

static inline float2 aspectCoverUV(float2 uv, float aspect) {
    float2 p = uv - 0.5;
    if (aspect > 1.0) {
        p.y /= aspect;
    } else {
        p.x *= aspect;
    }
    return clamp(p + 0.5, float2(0.002), float2(0.998));
}

static inline float roundedBoxSDF(float2 p, float2 b, float r) {
    float rr = min(r, min(b.x, b.y));
    float2 q = abs(p) - (b - float2(rr));
    return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - rr;
}

// =============================================================================
// Full-Screen Triangle Vertex Shader (shared by Pass 1 Back & Pass 3 Front)
// =============================================================================
vertex FullVOut full_v(uint vid [[vertex_id]]) {
    float2 pos[3] = {
        float2(-1.0, -1.0),
        float2( 3.0, -1.0),
        float2(-1.0,  3.0)
    };
    FullVOut out;
    out.pos = float4(pos[vid], 0.0, 1.0);
    out.uv = pos[vid] * 0.5 + 0.5;
    out.uv.y = 1.0 - out.uv.y;
    return out;
}

// =============================================================================
// PASS 1 — Animated Backdrop Shader (`back_f`)
// Modes: 0=Liquid Glass (cover), 1=Aura, 2=Black, 3=White, 4=Live (transparent)
// =============================================================================
fragment float4 back_f(FullVOut in [[stage_in]],
                       constant BackU &u [[buffer(0)]],
                       texture2d<float> cover [[texture(0)]],
                       texture2d<float> soft [[texture(1)]]) {
    constexpr sampler s(address::clamp_to_edge, filter::linear);

    if (u.mode == 4) {
        return float4(0.0);
    }
    if (u.mode == 2) {
        return float4(0.03, 0.03, 0.04, 1.0) * u.alpha;
    }
    if (u.mode == 3) {
        return float4(0.96, 0.96, 0.97, 1.0) * u.alpha;
    }

    float2 uv = in.uv;
    float2 covUV = aspectCoverUV(uv, max(0.25, u.aspect));
    float T = u.time;

    // Multi-octave drifting flow field
    float2 flowCoord = float2(uv.x * max(u.aspect, 1.0), uv.y) * 2.1;
    float n1 = fbm(flowCoord + float2(T * 0.08, -T * 0.06));
    float n2 = fbm(flowCoord * 1.45 + float2(-T * 0.07 + 4.2, T * 0.09 + 1.9));
    float2 warp = (float2(n1, n2) - 0.5) * 0.14;

    float3 rgb;
    if (u.mode == 0) {
        // Mode 0: Liquid Glass — clear pools slide over blurred album artwork catching luminous edge rims
        float poolMask = smoothstep(0.46, 0.64, n1 * 0.65 + n2 * 0.35);
        float rimBand = smoothstep(0.43, 0.53, n1 * 0.65 + n2 * 0.35) * (1.0 - smoothstep(0.55, 0.66, n1 * 0.65 + n2 * 0.35));

        float3 sharpCol = cover.sample(s, clamp(covUV + warp * 0.45, 0.002, 0.998)).rgb;
        float3 softCol  = soft.sample(s, clamp(covUV + warp * 0.85, 0.002, 0.998)).rgb;

        // Darken softly so white/emissive lyrics pop with cinematic contrast
        rgb = mix(softCol * 0.56, sharpCol * 0.72, poolMask * 0.62);
        // Specular liquid glass rim highlight
        float3 rimTint = mix(softCol, float3(1.0), 0.58);
        rgb += rimTint * rimBand * 0.22;
    } else {
        // Mode 1: Aura — drifting FBM-warped blurred colors with 1.3x saturation boost
        float2 auraUV = clamp(covUV + warp * 1.35, 0.002, 0.998);
        float3 col = soft.sample(s, auraUV).rgb;
        float lum = dot(col, float3(0.299, 0.587, 0.114));
        col = mix(float3(lum), col, 1.3); // 1.3x saturation boost
        rgb = col * 0.64;
    }

    // Subtle corner vignette
    float2 vc = uv - 0.5;
    float vig = 1.0 - dot(vc, vc) * 0.78;
    rgb *= clamp(vig, 0.38, 1.0);

    // Subtle anti-banding film grain
    float grain = (hash21(uv * float2(u.width, u.height) + fract(T * 17.0)) - 0.5) * 0.022;
    rgb = clamp(rgb + grain, 0.0, 1.0);

    return float4(rgb * u.alpha, u.alpha);
}

// =============================================================================
// PASS 2 — Playful Word Layer (`word_v` + `word_f`)
// Renders text glyphs (R=shape, G=halo) & procedural shapes (line/ring/star)
// into offscreen `layer` texture with pill highlight knockout!
// =============================================================================
vertex WordVOut word_v(uint vid [[vertex_id]], constant WordU &u [[buffer(0)]]) {
    float2 corners[4] = {
        float2(-1.0, -1.0),
        float2( 1.0, -1.0),
        float2(-1.0,  1.0),
        float2( 1.0,  1.0)
    };
    float2 c = corners[vid];
    float2 local = c * u.halfSize;

    // Rotate quad around word center by `angle` (radians)
    float cs = cos(u.angle);
    float sn = sin(u.angle);
    float2 rot = float2(local.x * cs - local.y * sn, local.x * sn + local.y * cs);
    float2 screenPt = u.center + rot;

    // Convert top-left points -> Metal NDC (-1..1, +Y up)
    float2 ndc;
    ndc.x = (screenPt.x / max(u.viewport.x, 1.0)) * 2.0 - 1.0;
    ndc.y = 1.0 - (screenPt.y / max(u.viewport.y, 1.0)) * 2.0;

    WordVOut out;
    out.pos = float4(ndc, 0.0, 1.0);
    out.uv = c * 0.5 + 0.5;
    out.localPt = local;
    return out;
}

fragment float4 word_f(WordVOut in [[stage_in]],
                       constant WordU &u [[buffer(0)]],
                       texture2d<float> glyphTex [[texture(0)]]) {
    constexpr sampler s(address::clamp_to_edge, filter::linear);

    if (u.alpha <= 0.001) {
        return float4(0.0);
    }

    // Procedural analytical SDF shapes (`u.shape > 0.5`)
    if (u.shape > 0.5) {
        float2 p = in.localPt;
        float glowW = max(u.glow, 1.5);
        float strokeW = max(u.stroke, 0.6);

        if (u.shape < 1.5) {
            // Shape 1: Glowing constellation line segment along local X axis
            float segHalf = max(1.0, u.halfSize.x - glowW * 1.5);
            float2 q = float2(p.x - clamp(p.x, -segHalf, segHalf), p.y);
            float d = length(q);
            float core = 1.0 - smoothstep(0.0, strokeW, d);
            float halo = exp(-(d * d) / (glowW * glowW)) * 0.68;
            float a = clamp((core + halo) * u.alpha * u.ink.a, 0.0, 1.0);
            float3 rgb = mix(u.ink.rgb, float3(1.0), core * 0.45);
            return float4(rgb * a, a);
        } else if (u.shape < 2.5) {
            // Shape 2: Glowing target reticle ring (just like Stars mode active word reticle!)
            float radius = max(4.0, min(u.halfSize.x, u.halfSize.y) - glowW * 2.0);
            float d = abs(length(p) - radius);
            float core = 1.0 - smoothstep(0.0, strokeW, d);
            float halo = exp(-(d * d) / (glowW * glowW)) * 0.62;
            float a = clamp((core + halo) * u.alpha * u.ink.a, 0.0, 1.0);
            float3 rgb = mix(u.ink.rgb, float3(1.0), core * 0.5);
            return float4(rgb * a, a);
        } else {
            // Shape 3: Celestial 4-point star flare (crisp star node + axial light rays!)
            float r = length(p);
            float starCore = exp(-(r * r) / max(strokeW * strokeW * 2.2, 2.0));
            float rayX = exp(-abs(p.y) / max(strokeW * 0.55, 0.5)) * exp(-abs(p.x) / max(u.halfSize.x * 0.46, 3.0));
            float rayY = exp(-abs(p.x) / max(strokeW * 0.55, 0.5)) * exp(-abs(p.y) / max(u.halfSize.y * 0.46, 3.0));
            float softHalo = exp(-(r * r) / (glowW * glowW * 2.6)) * 0.42;
            float intensity = starCore * 1.15 + (rayX + rayY) * 0.85 + softHalo;
            float a = clamp(intensity * u.alpha * u.ink.a, 0.0, 1.0);
            float3 rgb = mix(u.ink.rgb, float3(1.0), clamp(starCore * 0.85 + (rayX + rayY) * 0.35, 0.0, 1.0));
            return float4(rgb * a, a);
        }
    }

    // Standard Baked Text Glyph (R = crisp text shape, G = soft Gaussian halo/shadow)
    float4 sampleVal = glyphTex.sample(s, in.uv);
    float textMask = sampleVal.r;
    float haloMask = sampleVal.g;

    // Animated rounded pill highlight bar (`u.bar` 0..1) with crisp text knockout
    float barMask = 0.0;
    if (u.bar > 0.005) {
        float2 rectMin = u.textRect.xy;
        float2 rectMax = u.textRect.zw;
        float2 rectCenterUV = (rectMin + rectMax) * 0.5;
        float2 rectHalfPt = ((rectMax - rectMin) * 0.5) * (u.halfSize * 2.0) + u.barPad;
        float2 ptFromRect = (in.uv - rectCenterUV) * (u.halfSize * 2.0);
        float dBar = roundedBoxSDF(ptFromRect, max(rectHalfPt, float2(2.0)), u.corner);
        barMask = (1.0 - smoothstep(-0.75, 0.75, dBar)) * u.bar;
    }

    // Compose Shadow -> Glow -> Pill Bar -> Crisp Text (premultiplied alpha)
    float4 accum = float4(0.0);

    // 1. Soft Drop Shadow from green channel
    if (u.shadow > 0.001) {
        float sa = haloMask * u.shadow * u.alpha * 0.65;
        accum = float4(float3(0.0), sa);
    }

    // 2. Emissive Word Glow from green channel
    if (u.glow > 0.001) {
        float ga = clamp(haloMask * u.glow * u.alpha * 0.82, 0.0, 1.0);
        float3 gCol = mix(u.ink.rgb, float3(1.0), 0.25);
        accum = float4(gCol * ga, ga) + accum * (1.0 - ga);
    }

    // 3. Rounded Pill Highlight Bar
    if (barMask > 0.001) {
        float ba = clamp(barMask * u.barInk.a * u.alpha, 0.0, 1.0);
        accum = float4(u.barInk.rgb * ba, ba) + accum * (1.0 - ba);
    }

    // 4. Crisp Foreground Text (cleanly knocked out to `barText` when pill bar is behind it!)
    if (textMask > 0.001) {
        float3 fgRgb = mix(u.ink.rgb, u.barText.rgb, clamp(barMask, 0.0, 1.0));
        float fgA = clamp(textMask * mix(u.ink.a, u.barText.a, clamp(barMask, 0.0, 1.0)) * u.alpha, 0.0, 1.0);
        accum = float4(fgRgb * fgA, fgA) + accum * (1.0 - fgA);
    }

    return accum;
}

// =============================================================================
// PASS 3 — Optical 3D Bulge Lens & Cover-in-Words Composite (`front_f`)
// =============================================================================
fragment float4 front_f(FullVOut in [[stage_in]],
                        constant FrontU &u [[buffer(0)]],
                        texture2d<float> layer [[texture(0)]],
                        texture2d<float> cover [[texture(1)]]) {
    constexpr sampler s(address::clamp_to_edge, filter::linear);

    float2 uv = in.uv;
    float4 lyricSample;

    if (u.lens >= 0.001) {
        // 3D Optical Glass Bulge / Fish-Eye curvature (`bend = dot(p * float2(0.62, 1.0), ...)`)
        float2 p = uv - float2(0.5, u.centre);
        float2 sp = p * float2(0.62, 1.0);
        float bend = dot(sp, sp);
        float strength = clamp(u.lens, 0.0, 1.5);
        float zoom = 1.0 - strength * (0.24 - bend * 0.92);
        float2 warped = float2(0.5, u.centre) + p * zoom;

        // Real glass chromatic aberration (`apart`) increasing smoothly toward edges
        float2 apart = p * (bend * 0.042 * strength);
        float2 uvR = clamp(warped + apart, 0.0, 1.0);
        float2 uvG = clamp(warped, 0.0, 1.0);
        float2 uvB = clamp(warped - apart, 0.0, 1.0);

        float4 sR = layer.sample(s, uvR);
        float4 sG = layer.sample(s, uvG);
        float4 sB = layer.sample(s, uvB);

        float a = clamp(max(sG.a, (sR.a + sB.a) * 0.5), 0.0, 1.0);
        lyricSample = float4(sR.r, sG.g, sB.b, a);
    } else {
        lyricSample = layer.sample(s, uv);
    }

    // Cover-in-Words (`fill > 0`): use lyric typography alpha as window into album cover!
    if (u.fill > 0.001 && lyricSample.a > 0.001) {
        float2 covUV = aspectCoverUV(uv, max(0.25, u.aspect));
        float3 covCol = cover.sample(s, covUV).rgb;
        // Boost cover brilliance so letters stay vivid and readable
        float lum = dot(covCol, float3(0.299, 0.587, 0.114));
        covCol = clamp(mix(float3(lum), covCol, 1.35) * 1.25 + 0.08, 0.0, 1.0);
        float3 unpremul = lyricSample.rgb / max(lyricSample.a, 0.001);
        float3 mixedRgb = mix(unpremul, covCol, clamp(u.fill, 0.0, 1.0));
        lyricSample = float4(mixedRgb * lyricSample.a, lyricSample.a);
    }

    return lyricSample;
}
"""

// =============================================================================
// Glyph — Rasterized Word Texture (R = crisp text shape, G = soft halo/shadow)
// =============================================================================
public struct Glyph {
    public let texture: MTLTexture
    public let half: SIMD2<Float>        // Half size in logical points
    public let textRect: SIMD4<Float>    // Normalized UV bounds of tight text inside padded texture
    public let textWidth: Float          // Tight word width in logical points
    public let textHeight: Float         // Tight word height in logical points
}

public final class GlyphAtlas {
    private struct CacheKey: Hashable {
        let text: String
        let fontSizeBucket: Int
        let bold: Bool
        let mono: Bool
    }

    private let device: MTLDevice
    private var cache: [CacheKey: Glyph] = [:]
    private var lruKeys: [CacheKey] = []
    private let maxEntries = 360
    public let dummyTexture: MTLTexture

    public init(device: MTLDevice) {
        self.device = device
        let td = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: .rgba8Unorm, width: 2, height: 2, mipmapped: false)
        td.usage = [.shaderRead]
        let tex = device.makeTexture(descriptor: td)!
        var white: [UInt8] = [255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255]
        tex.replace(region: MTLRegionMake2D(0, 0, 2, 2), mipmapLevel: 0, withBytes: &white, bytesPerRow: 8)
        self.dummyTexture = tex
    }

    public func clear() {
        cache.removeAll()
        lruKeys.removeAll()
    }

    public func glyph(for text: String, fontSize: CGFloat, bold: Bool = true, mono: Bool = false) -> Glyph {
        let bucket = max(12, Int(round(fontSize / 2.0) * 2))
        let key = CacheKey(text: text, fontSizeBucket: bucket, bold: bold, mono: mono)
        if let hit = cache[key] { return hit }

        let built = bakeGlyph(text: text, fontSize: CGFloat(bucket), bold: bold, mono: mono)
        cache[key] = built
        lruKeys.append(key)
        if lruKeys.count > maxEntries {
            let evict = lruKeys.removeFirst()
            cache.removeValue(forKey: evict)
        }
        return built
    }

    private func bakeGlyph(text: String, fontSize: CGFloat, bold: Bool, mono: Bool) -> Glyph {
        let scale: CGFloat = 2.0
        let font: NSFont
        if mono {
            font = NSFont.monospacedSystemFont(ofSize: fontSize, weight: bold ? .semibold : .regular)
        } else {
            font = NSFont.systemFont(ofSize: fontSize, weight: bold ? .bold : .semibold)
        }
        let attrs: [NSAttributedString.Key: Any] = [
            .font: font,
            .foregroundColor: NSColor.white
        ]
        let attrStr = NSAttributedString(string: text.isEmpty ? " " : text, attributes: attrs)
        let measured = attrStr.size()
        let padPt: CGFloat = max(14.0, fontSize * 0.42)
        let totalW = ceil(measured.width + padPt * 2)
        let totalH = ceil(measured.height + padPt * 2)

        let pxW = max(8, Int(totalW * scale))
        let pxH = max(8, Int(totalH * scale))

        // 1. Rasterize crisp grayscale text mask
        var sharpBuf = [UInt8](repeating: 0, count: pxW * pxH)
        let grayCS = CGColorSpaceCreateDeviceGray()
        if let ctx = CGContext(
            data: &sharpBuf,
            width: pxW,
            height: pxH,
            bitsPerComponent: 8,
            bytesPerRow: pxW,
            space: grayCS,
            bitmapInfo: CGImageAlphaInfo.none.rawValue
        ) {
            ctx.setAllowsAntialiasing(true)
            ctx.setShouldAntialias(true)
            ctx.setAllowsFontSmoothing(true)
            ctx.scaleBy(x: scale, y: scale)
            NSGraphicsContext.saveGraphicsState()
            NSGraphicsContext.current = NSGraphicsContext(cgContext: ctx, flipped: false)
            attrStr.draw(at: NSPoint(x: padPt, y: padPt))
            NSGraphicsContext.restoreGraphicsState()
        }

        // 2. Fast 2-pass separable box blur on `sharpBuf` -> soft halo/shadow stored in Green channel!
        let blurRadius = max(4, Int(round(fontSize * 0.16 * scale)))
        let haloBuf = fastSeparableBlur(src: sharpBuf, width: pxW, height: pxH, radius: blurRadius)

        // 3. Pack R = crisp text shape, G = soft halo/shadow, B = 0, A = 255
        // CGContext memory row 0 is already top-left aligned for Metal UV (0,0) = top-left!
        var rgba = [UInt8](repeating: 0, count: pxW * pxH * 4)
        for y in 0..<pxH {
            let srcRow = y * pxW
            let dstRow = y * pxW * 4
            for x in 0..<pxW {
                let d = dstRow + x * 4
                rgba[d] = sharpBuf[srcRow + x]
                rgba[d + 1] = haloBuf[srcRow + x]
                rgba[d + 2] = 0
                rgba[d + 3] = 255
            }
        }

        let td = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: .rgba8Unorm, width: pxW, height: pxH, mipmapped: false)
        td.usage = [.shaderRead]
        let tex = device.makeTexture(descriptor: td) ?? dummyTexture
        tex.replace(region: MTLRegionMake2D(0, 0, pxW, pxH), mipmapLevel: 0, withBytes: &rgba, bytesPerRow: pxW * 4)

        let minU = Float(padPt / totalW)
        let minV = Float(padPt / totalH)
        let maxU = Float((totalW - padPt) / totalW)
        let maxV = Float((totalH - padPt) / totalH)

        return Glyph(
            texture: tex,
            half: SIMD2<Float>(Float(totalW * 0.5), Float(totalH * 0.5)),
            textRect: SIMD4<Float>(minU, minV, maxU, maxV),
            textWidth: Float(measured.width),
            textHeight: Float(measured.height)
        )
    }

    private func fastSeparableBlur(src: [UInt8], width: Int, height: Int, radius: Int) -> [UInt8] {
        let r = max(1, min(radius, 24))
        var tmp = [UInt8](repeating: 0, count: width * height)
        var dst = [UInt8](repeating: 0, count: width * height)
        let invSpan = 1.0 / Float(2 * r + 1)

        // Pass 1: Horizontal + Pass 2: Vertical (run twice for near-Gaussian smoothness)
        var input = src
        for _ in 0..<2 {
            // Horizontal
            for y in 0..<height {
                let row = y * width
                var sum: Int = 0
                for k in -r...r {
                    sum += Int(input[row + max(0, min(width - 1, k))])
                }
                for x in 0..<width {
                    tmp[row + x] = UInt8(min(255, Int(Float(sum) * invSpan)))
                    let outIdx = max(0, x - r)
                    let inIdx = min(width - 1, x + r + 1)
                    sum += Int(input[row + inIdx]) - Int(input[row + outIdx])
                }
            }
            // Vertical
            for x in 0..<width {
                var sum: Int = 0
                for k in -r...r {
                    sum += Int(tmp[max(0, min(height - 1, k)) * width + x])
                }
                for y in 0..<height {
                    dst[y * width + x] = UInt8(min(255, Int(Float(sum) * invSpan)))
                    let outIdx = max(0, y - r)
                    let inIdx = min(height - 1, y + r + 1)
                    sum += Int(tmp[inIdx * width + x]) - Int(tmp[outIdx * width + x])
                }
            }
            input = dst
        }
        return dst
    }
}

// =============================================================================
// RenderDrawItem — Single Quad Submitted to Pass 2 (`wordPipe`)
// =============================================================================
public struct LyricsDrawItem {
    public var uniforms: WordU
    public var texture: MTLTexture
}

// =============================================================================
// LyricsEngine — 3-Pass Metal Pipeline (`backPipe` -> `wordPipe` -> `frontPipe`)
// =============================================================================
public final class LyricsEngine: NSObject, MTKViewDelegate {
    public let device: MTLDevice
    private let commandQueue: MTLCommandQueue
    public let atlas: GlyphAtlas

    private var backPipe: MTLRenderPipelineState?
    private var wordPipe: MTLRenderPipelineState?
    private var frontPipe: MTLRenderPipelineState?

    private var layerTexture: MTLTexture?
    private var coverTexture: MTLTexture
    private var softCoverTexture: MTLTexture

    public let settings: LyricsSettings
    public let clock = WordClock()
    private let ciContext = CIContext(options: [.useSoftwareRenderer: false])

    public private(set) var lines: [LyricLine] = []
    public private(set) var words: [LyricWord] = []
    public private(set) var status: LyricsStatus = .none
    public var onStatusChange: ((LyricsStatus) -> Void)?

    // Live audio reactivity fed from BeatListener (optional bonus punch!)
    public var beatStrengthProvider: (() -> Float)?

    private var lastFrameTime: CFAbsoluteTime = CFAbsoluteTimeGetCurrent()
    private var animTime: Float = 0
    private var lastArtworkURL: String = ""

    public init?(mtkView: MTKView, settings: LyricsSettings) {
        guard let dev = mtkView.device ?? MTLCreateSystemDefaultDevice(),
              let queue = dev.makeCommandQueue() else {
            return nil
        }
        self.device = dev
        self.commandQueue = queue
        self.atlas = GlyphAtlas(device: dev)
        self.settings = settings
        let fallback = Self.makeGradientFallbackTexture(device: dev)
        self.coverTexture = fallback
        self.softCoverTexture = fallback
        super.init()

        mtkView.device = dev
        mtkView.colorPixelFormat = .bgra8Unorm
        mtkView.framebufferOnly = true
        mtkView.clearColor = MTLClearColor(red: 0, green: 0, blue: 0, alpha: 0)
        mtkView.layer?.isOpaque = false
        mtkView.layer?.backgroundColor = NSColor.clear.cgColor
        mtkView.preferredFramesPerSecond = 120
        mtkView.enableSetNeedsDisplay = false
        mtkView.isPaused = false

        buildPipelines(pixelFormat: mtkView.colorPixelFormat)
        mtkView.delegate = self
    }

    private func buildPipelines(pixelFormat: MTLPixelFormat) {
        do {
            let lib = try device.makeLibrary(source: kLyricsMetalSource, options: nil)
            guard let fullV = lib.makeFunction(name: "full_v"),
                  let backF = lib.makeFunction(name: "back_f"),
                  let wordV = lib.makeFunction(name: "word_v"),
                  let wordF = lib.makeFunction(name: "word_f"),
                  let frontF = lib.makeFunction(name: "front_f") else {
                return
            }

            // Pass 1: Backdrop
            let backDesc = MTLRenderPipelineDescriptor()
            backDesc.vertexFunction = fullV
            backDesc.fragmentFunction = backF
            backDesc.colorAttachments[0]?.pixelFormat = pixelFormat
            backPipe = try device.makeRenderPipelineState(descriptor: backDesc)

            // Pass 2: Offscreen Playful Word Layer (premultiplied alpha)
            let wordDesc = MTLRenderPipelineDescriptor()
            wordDesc.vertexFunction = wordV
            wordDesc.fragmentFunction = wordF
            if let att = wordDesc.colorAttachments[0] {
                att.pixelFormat = pixelFormat
                att.isBlendingEnabled = true
                att.sourceRGBBlendFactor = .one
                att.destinationRGBBlendFactor = .oneMinusSourceAlpha
                att.sourceAlphaBlendFactor = .one
                att.destinationAlphaBlendFactor = .oneMinusSourceAlpha
            }
            wordPipe = try device.makeRenderPipelineState(descriptor: wordDesc)

            // Pass 3: Front Optical Lens & Cover-in-Words Composite over Backdrop
            let frontDesc = MTLRenderPipelineDescriptor()
            frontDesc.vertexFunction = fullV
            frontDesc.fragmentFunction = frontF
            if let att = frontDesc.colorAttachments[0] {
                att.pixelFormat = pixelFormat
                att.isBlendingEnabled = true
                att.sourceRGBBlendFactor = .one
                att.destinationRGBBlendFactor = .oneMinusSourceAlpha
                att.sourceAlphaBlendFactor = .one
                att.destinationAlphaBlendFactor = .oneMinusSourceAlpha
            }
            frontPipe = try device.makeRenderPipelineState(descriptor: frontDesc)
        } catch {
            print("[LyricsEngine] Metal shader compile error: \(error)")
        }
    }

    private func ensureLayerTexture(width: Int, height: Int, pixelFormat: MTLPixelFormat) {
        let w = max(1, width)
        let h = max(1, height)
        if let existing = layerTexture, existing.width == w && existing.height == h {
            return
        }
        let td = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: pixelFormat, width: w, height: h, mipmapped: false)
        td.usage = [.renderTarget, .shaderRead]
        td.storageMode = .private
        layerTexture = device.makeTexture(descriptor: td)
    }

    public func resetForNewTrack(artworkURL: String?, startPosition: Double = 0, isPlaying: Bool = false) {
        self.lines = []
        self.words = []
        self.status = .loading
        self.clock.reset(position: startPosition, isPlaying: isPlaying)
        if let art = artworkURL, !art.isEmpty {
            updateCoverArtwork(urlString: art)
        }
        onStatusChange?(.loading)
    }

    public func setLyrics(syncedRaw: String?, plainRaw: String?, instrumental: Bool = false, trackDuration: Double = 210.0) {
        if instrumental {
            self.lines = []
            self.words = []
            self.status = .instrumental
            onStatusChange?(.instrumental)
            return
        }
        let parsed = WordTiming.parse(syncedRaw: syncedRaw, plainRaw: plainRaw, trackDuration: trackDuration)
        self.lines = parsed.lines
        self.words = parsed.words
        self.status = parsed.status
        self.clock.markNeedsScrollSnap()
        onStatusChange?(parsed.status)
    }

    public func setStatus(_ newStatus: LyricsStatus) {
        self.status = newStatus
        if newStatus == .loading || newStatus == .none || newStatus == .notFound || newStatus == .unavailable {
            self.lines = []
            self.words = []
        }
        onStatusChange?(newStatus)
    }

    public func updateCoverArtwork(urlString: String?) {
        guard let raw = urlString, !raw.isEmpty, raw != lastArtworkURL,
              let url = URL(string: raw) else { return }
        lastArtworkURL = raw
        URLSession.shared.dataTask(with: url) { [weak self] data, _, _ in
            guard let self = self, let data = data, let img = NSImage(data: data) else { return }
            let pair = self.buildCoverTextures(from: img)
            DispatchQueue.main.async {
                if let pair = pair {
                    self.coverTexture = pair.sharp
                    self.softCoverTexture = pair.soft
                }
            }
        }.resume()
    }

    public func updateCoverImage(_ img: NSImage) {
        if let pair = buildCoverTextures(from: img) {
            self.coverTexture = pair.sharp
            self.softCoverTexture = pair.soft
        }
    }

    private func buildCoverTextures(from img: NSImage) -> (sharp: MTLTexture, soft: MTLTexture)? {
        guard let cg = img.cgImage(forProposedRect: nil, context: nil, hints: nil) else { return nil }
        guard let sharp = cgImageToTexture(cg, maxDim: 512) else { return nil }

        // Build silky Gaussian blurred soft cover texture via CoreImage
        let ci = CIImage(cgImage: cg)
        let clamped = ci.clampedToExtent()
        let blurred = clamped.applyingGaussianBlur(sigma: 24.0).cropped(to: ci.extent)
        if let softCG = ciContext.createCGImage(blurred, from: ci.extent),
           let softTex = cgImageToTexture(softCG, maxDim: 256) {
            return (sharp, softTex)
        }
        return (sharp, sharp)
    }

    private func cgImageToTexture(_ cg: CGImage, maxDim: Int) -> MTLTexture? {
        let w = min(maxDim, max(32, cg.width))
        let h = min(maxDim, max(32, cg.height))
        var pixels = [UInt8](repeating: 0, count: w * h * 4)
        let cs = CGColorSpaceCreateDeviceRGB()
        guard let ctx = CGContext(
            data: &pixels, width: w, height: h,
            bitsPerComponent: 8, bytesPerRow: w * 4,
            space: cs,
            bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
        ) else { return nil }
        ctx.interpolationQuality = .high
        ctx.draw(cg, in: CGRect(x: 0, y: 0, width: w, height: h))

        let td = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: .rgba8Unorm, width: w, height: h, mipmapped: false)
        td.usage = [.shaderRead]
        guard let tex = device.makeTexture(descriptor: td) else { return nil }
        tex.replace(region: MTLRegionMake2D(0, 0, w, h), mipmapLevel: 0, withBytes: &pixels, bytesPerRow: w * 4)
        return tex
    }

    private static func makeGradientFallbackTexture(device: MTLDevice) -> MTLTexture {
        let w = 128, h = 128
        var px = [UInt8](repeating: 255, count: w * h * 4)
        for y in 0..<h {
            for x in 0..<w {
                let fx = Float(x) / Float(w)
                let fy = Float(y) / Float(h)
                let idx = (y * w + x) * 4
                px[idx]     = UInt8(min(255, Int((0.18 + 0.36 * fx + 0.14 * (1 - fy)) * 255)))
                px[idx + 1] = UInt8(min(255, Int((0.10 + 0.18 * (1 - fx) + 0.20 * fy) * 255)))
                px[idx + 2] = UInt8(min(255, Int((0.36 + 0.42 * fy) * 255)))
                px[idx + 3] = 255
            }
        }
        let td = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: .rgba8Unorm, width: w, height: h, mipmapped: false)
        td.usage = [.shaderRead]
        let tex = device.makeTexture(descriptor: td)!
        tex.replace(region: MTLRegionMake2D(0, 0, w, h), mipmapLevel: 0, withBytes: &px, bytesPerRow: w * 4)
        return tex
    }

    // =========================================================================
    // MTKViewDelegate — Execute 3-Pass Metal Pipeline at 60–120 fps
    // =========================================================================
    public func mtkView(_ view: MTKView, drawableSizeWillChange size: CGSize) {
        ensureLayerTexture(width: Int(size.width), height: Int(size.height), pixelFormat: view.colorPixelFormat)
    }

    public func draw(in view: MTKView) {
        let now = CFAbsoluteTimeGetCurrent()
        let dt = min(0.05, max(0.001, now - lastFrameTime))
        lastFrameTime = now
        animTime += Float(dt)

        guard let backPipe = backPipe, let wordPipe = wordPipe, let frontPipe = frontPipe,
              let screenRPD = view.currentRenderPassDescriptor,
              let drawable = view.currentDrawable,
              let cmdBuf = commandQueue.makeCommandBuffer() else {
            return
        }

        let drawW = Int(view.drawableSize.width)
        let drawH = Int(view.drawableSize.height)
        guard drawW > 0 && drawH > 0 else { return }
        ensureLayerTexture(width: drawW, height: drawH, pixelFormat: view.colorPixelFormat)
        guard let offscreenLayer = layerTexture else { return }

        let viewport = SIMD2<Float>(Float(max(1, view.bounds.width)), Float(max(1, view.bounds.height)))
        let clockState = clock.evaluate(lines: lines, words: words, lead: settings.lead, dt: dt)
        let beatPunch = beatStrengthProvider?() ?? 0

        // Build playful draw list for active LyricsStyle via LyricsScene!
        let drawItems = LyricsScene.build(
            style: settings.style,
            lines: lines,
            words: words,
            clock: clockState,
            viewport: viewport,
            time: animTime,
            beat: beatPunch,
            settings: settings,
            atlas: atlas,
            status: status
        )

        // PASS 2 (Rendered first into offscreen `layerTexture` so Pass 3 can sample it!)
        let layerRPD = MTLRenderPassDescriptor()
        layerRPD.colorAttachments[0].texture = offscreenLayer
        layerRPD.colorAttachments[0].loadAction = .clear
        layerRPD.colorAttachments[0].storeAction = .store
        layerRPD.colorAttachments[0].clearColor = MTLClearColor(red: 0, green: 0, blue: 0, alpha: 0)

        if let wordEnc = cmdBuf.makeRenderCommandEncoder(descriptor: layerRPD) {
            wordEnc.setRenderPipelineState(wordPipe)
            for item in drawItems {
                var u = item.uniforms
                wordEnc.setVertexBytes(&u, length: MemoryLayout<WordU>.stride, index: 0)
                wordEnc.setFragmentBytes(&u, length: MemoryLayout<WordU>.stride, index: 0)
                wordEnc.setFragmentTexture(item.texture, index: 0)
                wordEnc.drawPrimitives(type: .triangleStrip, vertexStart: 0, vertexCount: 4)
            }
            wordEnc.endEncoding()
        }

        // PASS 1 (Backdrop) + PASS 3 (Optical Lens & Cover-in-Words Composite) onto Screen
        if let screenEnc = cmdBuf.makeRenderCommandEncoder(descriptor: screenRPD) {
            // Pass 1: BackU
            var backU = BackU()
            backU.aspect = viewport.x / max(1, viewport.y)
            backU.time = animTime
            backU.mode = settings.backdrop.shaderMode
            backU.alpha = 1.0
            backU.width = Float(drawW)
            backU.height = Float(drawH)

            screenEnc.setRenderPipelineState(backPipe)
            screenEnc.setFragmentBytes(&backU, length: MemoryLayout<BackU>.stride, index: 0)
            screenEnc.setFragmentTexture(coverTexture, index: 0)
            screenEnc.setFragmentTexture(softCoverTexture, index: 1)
            screenEnc.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: 3)

            // Pass 3: FrontU (3D Bulge Lens + Chromatic Aberration + Cover-in-Words)
            var frontU = FrontU()
            frontU.aspect = viewport.x / max(1, viewport.y)
            let useLens = (settings.style == .lens) || settings.bulge
            frontU.lens = useLens ? (settings.style == .lens ? 0.92 : 0.62) : -1.0
            frontU.centre = 0.5
            frontU.fill = settings.coverInWords ? 0.92 : 0.0

            screenEnc.setRenderPipelineState(frontPipe)
            screenEnc.setFragmentBytes(&frontU, length: MemoryLayout<FrontU>.stride, index: 0)
            screenEnc.setFragmentTexture(offscreenLayer, index: 0)
            screenEnc.setFragmentTexture(coverTexture, index: 1)
            screenEnc.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: 3)

            screenEnc.endEncoding()
        }

        cmdBuf.present(drawable)
        cmdBuf.commit()
    }
}

// =============================================================================
// LyricsMetalView — SwiftUI-Compatible Full-Bleed MTKView Wrapper
// =============================================================================
public final class LyricsMTKView: MTKView {
    public private(set) var engine: LyricsEngine?

    public init(frame: NSRect, settings: LyricsSettings) {
        let dev = MTLCreateSystemDefaultDevice()
        super.init(frame: frame, device: dev)
        wantsLayer = true
        layer?.isOpaque = false
        layer?.backgroundColor = NSColor.clear.cgColor
        self.engine = LyricsEngine(mtkView: self, settings: settings)
    }

    required init(coder: NSCoder) {
        fatalError("init(coder:) not supported")
    }

    public override var isOpaque: Bool { false }
}
