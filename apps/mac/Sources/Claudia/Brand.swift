import AppKit
import SwiftUI

/// Token warna bersama dari `docs/design-tokens.json`.
/// Emas hanya untuk hal yang butuh perhatian pemilik (approval); aksi utama memakai teal.
enum ClaudiaTokens {
    static let space0 = Color(red: 5 / 255, green: 7 / 255, blue: 13 / 255)
    static let space1 = Color(red: 10 / 255, green: 14 / 255, blue: 26 / 255)
    static let space2 = Color(red: 17 / 255, green: 23 / 255, blue: 41 / 255)
    static let space3 = Color(red: 26 / 255, green: 34 / 255, blue: 56 / 255)

    static let textPrimary = Color(red: 232 / 255, green: 236 / 255, blue: 246 / 255)
    static let textSecondary = Color(red: 154 / 255, green: 166 / 255, blue: 194 / 255)
    static let textMuted = Color(red: 126 / 255, green: 139 / 255, blue: 168 / 255)
    static let textOnTeal = Color(red: 4 / 255, green: 22 / 255, blue: 20 / 255)

    static let star = Color(red: 255 / 255, green: 246 / 255, blue: 224 / 255)
    static let teal500 = Color(red: 62 / 255, green: 214 / 255, blue: 196 / 255)
    static let teal300 = Color(red: 142 / 255, green: 233 / 255, blue: 222 / 255)
    static let gold500 = Color(red: 242 / 255, green: 181 / 255, blue: 68 / 255)
    static let gold300 = Color(red: 247 / 255, green: 213 / 255, blue: 140 / 255)

    static let statusOk = Color(red: 74 / 255, green: 222 / 255, blue: 128 / 255)
    static let statusBad = Color(red: 240 / 255, green: 82 / 255, blue: 82 / 255)

    static let panelBg = Color(red: 17 / 255, green: 23 / 255, blue: 41 / 255).opacity(0.76)
    static let panelBorder = Color(red: 160 / 255, green: 180 / 255, blue: 220 / 255).opacity(0.18)
    static let panelHighlight = Color.white.opacity(0.08)
    static let lineFaint = Color(red: 160 / 255, green: 180 / 255, blue: 220 / 255).opacity(0.12)
}

/// Geometri orbit miring (-25°), identik dengan `apps/web/public/logo.svg` (viewBox 64×64).
struct ClaudiaOrbitShape: Shape {
    func path(in rect: CGRect) -> Path {
        let sx = rect.width / 64
        let sy = rect.height / 64
        let ellipse = Path(ellipseIn: CGRect(x: 8, y: 22, width: 48, height: 20))
        let angle = -25 * CGFloat.pi / 180
        let rotate = CGAffineTransform(translationX: 32, y: 32)
            .rotated(by: angle)
            .translatedBy(x: -32, y: -32)
        let scale = CGAffineTransform(scaleX: sx, y: sy)
            .concatenating(CGAffineTransform(translationX: rect.minX, y: rect.minY))
        return ellipse.applying(rotate).applying(scale)
    }
}

/// Geometri bintang 4 titik, identik dengan `apps/web/public/logo.svg` (viewBox 64×64).
struct ClaudiaStarShape: Shape {
    func path(in rect: CGRect) -> Path {
        let sx = rect.width / 64
        let sy = rect.height / 64
        var p = Path()
        p.move(to: CGPoint(x: 32, y: 15))
        p.addCurve(to: CGPoint(x: 48, y: 31), control1: CGPoint(x: 33.3, y: 24.6), control2: CGPoint(x: 38.4, y: 29.7))
        p.addCurve(to: CGPoint(x: 32, y: 47), control1: CGPoint(x: 38.4, y: 32.3), control2: CGPoint(x: 33.3, y: 37.4))
        p.addCurve(to: CGPoint(x: 16, y: 31), control1: CGPoint(x: 30.7, y: 37.4), control2: CGPoint(x: 25.6, y: 32.3))
        p.addCurve(to: CGPoint(x: 32, y: 15), control1: CGPoint(x: 25.6, y: 29.7), control2: CGPoint(x: 30.7, y: 24.6))
        p.closeSubpath()
        let transform = CGAffineTransform(scaleX: sx, y: sy)
            .concatenating(CGAffineTransform(translationX: rect.minX, y: rect.minY))
        return p.applying(transform)
    }
}

/// Geometri planet kecil di orbit, identik dengan `apps/web/public/logo.svg` (viewBox 64×64).
struct ClaudiaPlanetShape: Shape {
    func path(in rect: CGRect) -> Path {
        let sx = rect.width / 64
        let sy = rect.height / 64
        let circle = Path(ellipseIn: CGRect(x: 53.9 - 3.2, y: 25.6 - 3.2, width: 6.4, height: 6.4))
        let transform = CGAffineTransform(scaleX: sx, y: sy)
            .concatenating(CGAffineTransform(translationX: rect.minX, y: rect.minY))
        return circle.applying(transform)
    }
}

/// Tanda Claudia (bintang `star` + orbit `teal.500` + planet `teal.300`).
struct ClaudiaLogoMark: View {
    var size: CGFloat = 24

    var body: some View {
        ZStack {
            ClaudiaOrbitShape()
                .stroke(ClaudiaTokens.teal500, style: StrokeStyle(lineWidth: max(1.2, 2.5 * size / 64)))
            ClaudiaStarShape()
                .fill(ClaudiaTokens.star)
            ClaudiaPlanetShape()
                .fill(ClaudiaTokens.teal300)
        }
        .frame(width: size, height: size)
        .accessibilityHidden(true)
    }
}

/// Ikon bilah menu 18 pt monokrom (template image) memakai geometri tanda Claudia agar terbaca tajam.
enum ClaudiaMenuBarIcon {
    static let template: NSImage = render(tint: nil)
    static let pendingGold: NSImage = render(tint: NSColor(red: 242 / 255, green: 181 / 255, blue: 68 / 255, alpha: 1))

    private static func render(tint: NSColor?) -> NSImage {
        let size = NSSize(width: 18, height: 18)
        let image = NSImage(size: size, flipped: true) { rect in
            let color = tint ?? NSColor.labelColor
            color.setStroke()
            color.setFill()

            let sx = rect.width / 64
            let sy = rect.height / 64

            // Orbit sedikit ditebalkan (3.8 di skala 64) agar jelas terbaca pada 18 pt.
            if let ctx = NSGraphicsContext.current?.cgContext {
                ctx.saveGState()
                ctx.scaleBy(x: sx, y: sy)

                ctx.saveGState()
                ctx.translateBy(x: 32, y: 32)
                ctx.rotate(by: -25 * .pi / 180)
                ctx.translateBy(x: -32, y: -32)
                ctx.setLineWidth(3.8)
                ctx.strokeEllipse(in: CGRect(x: 8, y: 22, width: 48, height: 20))
                ctx.restoreGState()

                let star = CGMutablePath()
                star.move(to: CGPoint(x: 32, y: 15))
                star.addCurve(to: CGPoint(x: 48, y: 31), control1: CGPoint(x: 33.3, y: 24.6), control2: CGPoint(x: 38.4, y: 29.7))
                star.addCurve(to: CGPoint(x: 32, y: 47), control1: CGPoint(x: 38.4, y: 32.3), control2: CGPoint(x: 33.3, y: 37.4))
                star.addCurve(to: CGPoint(x: 16, y: 31), control1: CGPoint(x: 30.7, y: 37.4), control2: CGPoint(x: 25.6, y: 32.3))
                star.addCurve(to: CGPoint(x: 32, y: 15), control1: CGPoint(x: 25.6, y: 29.7), control2: CGPoint(x: 30.7, y: 24.6))
                star.closeSubpath()
                ctx.addPath(star)
                ctx.fillPath()

                ctx.fillEllipse(in: CGRect(x: 53.9 - 4.0, y: 25.6 - 4.0, width: 8.0, height: 8.0))
                ctx.restoreGState()
            }
            return true
        }
        image.isTemplate = (tint == nil)
        return image
    }
}
