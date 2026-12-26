// Draws public/icon.svg at every size a Mac icon needs: swift icon.swift <icon.svg> <folder.iconset>
import AppKit
let svg = NSImage(contentsOfFile: CommandLine.arguments[1])!, folder = CommandLine.arguments[2]
for size in [16, 32, 128, 256, 512] { for scale in [1, 2] {
  let px = size * scale, side = Double(px)
  let bitmap = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: px, pixelsHigh: px, bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
  NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: bitmap)
  svg.draw(in: NSRect(x: side * 0.1, y: side * 0.1, width: side * 0.8, height: side * 0.8)) // the margin other Mac icons have
  NSGraphicsContext.current!.flushGraphics()
  try! bitmap.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: "\(folder)/icon_\(size)x\(size)\(scale == 2 ? "@2x" : "").png"))
} }
