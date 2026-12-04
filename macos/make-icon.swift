// Draws the 1024 px app icon (macOS grid: 824 px rounded square, soft shadow) to the PNG path given as argument.
import AppKit

let out = CommandLine.arguments[1]
let size = 1024
let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: size, pixelsHigh: size, bitsPerSample: 8, samplesPerPixel: 4,
                           hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
NSGraphicsContext.saveGraphicsState()
NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)

let body = NSRect(x: 100, y: 100, width: 824, height: 824)
let shape = NSBezierPath(roundedRect: body, xRadius: 185, yRadius: 185)

// Shadow under the tile.
NSGraphicsContext.saveGraphicsState()
let shadow = NSShadow()
shadow.shadowColor = NSColor.black.withAlphaComponent(0.28)
shadow.shadowBlurRadius = 28
shadow.shadowOffset = NSSize(width: 0, height: -12)
shadow.set()
NSColor(srgbRed: 0.36, green: 0.36, blue: 0.84, alpha: 1).setFill()
shape.fill()
NSGraphicsContext.restoreGraphicsState()

// Indigo gradient, lighter at the top.
NSGraphicsContext.saveGraphicsState()
shape.addClip()
NSGradient(colors: [
  NSColor(srgbRed: 0.53, green: 0.53, blue: 0.98, alpha: 1),
  NSColor(srgbRed: 0.33, green: 0.31, blue: 0.82, alpha: 1),
  NSColor(srgbRed: 0.22, green: 0.20, blue: 0.62, alpha: 1),
])!.draw(in: body, angle: -90)
// Soft highlight in the upper half.
NSGradient(colors: [NSColor.white.withAlphaComponent(0.18), NSColor.white.withAlphaComponent(0)])!
  .draw(in: NSRect(x: 100, y: 512, width: 824, height: 412), angle: -90)

// Teal progress arc (the "tracker" part) around the symbol.
let center = NSPoint(x: 512, y: 500)
let track = NSBezierPath()
track.appendArc(withCenter: center, radius: 286, startAngle: 0, endAngle: 360)
track.lineWidth = 44
NSColor.white.withAlphaComponent(0.16).setStroke()
track.stroke()
let arc = NSBezierPath()
arc.appendArc(withCenter: center, radius: 286, startAngle: 90, endAngle: 90 - 250, clockwise: true)
arc.lineWidth = 44
arc.lineCapStyle = .round
NSColor(srgbRed: 0.18, green: 0.86, blue: 0.76, alpha: 1).setStroke()
arc.stroke()

// Graduation cap symbol, white.
let cfg = NSImage.SymbolConfiguration(pointSize: 300, weight: .semibold)
if let sym = NSImage(systemSymbolName: "graduationcap.fill", accessibilityDescription: nil)?.withSymbolConfiguration(cfg) {
  let tinted = NSImage(size: sym.size, flipped: false) { r in
    sym.draw(in: r)
    NSColor.white.set()
    r.fill(using: .sourceAtop)
    return true
  }
  let w: CGFloat = 370
  let h = w * tinted.size.height / tinted.size.width
  tinted.draw(in: NSRect(x: center.x - w / 2, y: center.y - h / 2 + 6, width: w, height: h))
}
NSGraphicsContext.restoreGraphicsState()

NSGraphicsContext.restoreGraphicsState()
try! rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: out))
