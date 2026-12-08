// Renders design/*.svg into the PNG icons the extension and the app ship.
//   swift scripts/render-icons.swift        (run from the repository root)
// WebKit does the drawing, so the result is what Safari itself would paint.
import Cocoa
import WebKit

struct Job { let svg: String; let out: String; let size: Int; let inset: Double }

var jobs: [Job] = []
for s in [16, 32, 48, 128, 256, 512] { jobs.append(Job(svg: "design/icon.svg", out: "src/icons/icon-\(s).png", size: s, inset: 0)) }
for s in [16, 19, 32, 38, 48, 72] { jobs.append(Job(svg: "design/toolbar.svg", out: "src/icons/toolbar-\(s).png", size: s, inset: 0)) }
// The macOS app icon sits on Apple's grid: the tile is 824 of 1024, centered.
let appIconSet = "safari/plume/plume/Assets.xcassets/AppIcon.appiconset"
for (points, scale) in [(16, 1), (16, 2), (32, 1), (32, 2), (128, 1), (128, 2), (256, 1), (256, 2), (512, 1), (512, 2)] {
  jobs.append(Job(svg: "design/icon.svg", out: "\(appIconSet)/mac-icon-\(points)@\(scale)x.png", size: points * scale, inset: 100.0 / 1024.0))
}
// The picture on the app's own window.
jobs.append(Job(svg: "design/icon.svg", out: "safari/plume/plume/Resources/Icon.png", size: 256, inset: 0))

let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let web = WKWebView(frame: NSRect(x: 0, y: 0, width: 1024, height: 1024))
web.setValue(false, forKey: "drawsBackground")
let window = NSWindow(contentRect: web.frame, styleMask: [.borderless], backing: .buffered, defer: false)
window.isOpaque = false
window.backgroundColor = .clear
window.alphaValue = 0.01
window.ignoresMouseEvents = true
window.contentView = web
window.orderFrontRegardless()

func render(_ index: Int) {
  guard index < jobs.count else { print("rendered \(jobs.count) icons"); exit(0) }
  let job = jobs[index]
  guard let svg = try? String(contentsOfFile: job.svg, encoding: .utf8) else { print("missing \(job.svg)"); exit(1) }
  let pad = Double(job.size) * job.inset
  let inner = Double(job.size) - 2 * pad
  let html = "<!doctype html><html><body style='margin:0;background:transparent'><div style='width:\(job.size)px;height:\(job.size)px;padding:\(pad)px;box-sizing:border-box'><div style='width:\(inner)px;height:\(inner)px'>\(svg.replacingOccurrences(of: "<svg ", with: "<svg width='100%' height='100%' style='display:block' "))</div></div></body></html>"
  web.loadHTMLString(html, baseURL: nil)
  DispatchQueue.main.asyncAfter(deadline: .now() + 0.35) {
    let config = WKSnapshotConfiguration()
    config.rect = CGRect(x: 0, y: 0, width: job.size, height: job.size)
    web.takeSnapshot(with: config) { image, _ in
      guard let image = image else { print("snapshot failed for \(job.out)"); exit(1) }
      // Exact pixel size, whatever the display's scale factor.
      let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: job.size, pixelsHigh: job.size, bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
      rep.size = NSSize(width: job.size, height: job.size)
      NSGraphicsContext.saveGraphicsState()
      NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
      NSGraphicsContext.current?.imageInterpolation = .high
      image.draw(in: NSRect(x: 0, y: 0, width: job.size, height: job.size))
      NSGraphicsContext.restoreGraphicsState()
      let url = URL(fileURLWithPath: job.out)
      try? FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
      try? rep.representation(using: .png, properties: [:])?.write(to: url)
      render(index + 1)
    }
  }
}
render(0)
app.run()
