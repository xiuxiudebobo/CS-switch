#!/bin/bash
# Build a macOS .app bundle for CS-switch
# Creates ~/Applications/CS-switch.app that launches the web dashboard on double-click
set -e

APP_DIR="$HOME/Applications/CS-switch.app"
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"

echo "==> creating app bundle"
rm -rf "$APP_DIR"
mkdir -p "$APP_DIR/Contents/MacOS"
mkdir -p "$APP_DIR/Contents/Resources"

# 1. Launcher script
cat > "$APP_DIR/Contents/MacOS/launch.sh" << 'LAUNCHER'
#!/bin/bash
export PATH="$HOME/.local/bin:$HOME/.bun/bin:$PATH"
csswitch ui --port 5274 &
UI_PID=$!
for i in $(seq 1 20); do
  if curl -sS http://127.0.0.1:5274/api/status > /dev/null 2>&1; then
    open http://127.0.0.1:5274
    break
  fi
  sleep 0.5
done
wait $UI_PID
LAUNCHER
chmod +x "$APP_DIR/Contents/MacOS/launch.sh"

# 2. Info.plist
cat > "$APP_DIR/Contents/Info.plist" << 'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>CFBundleName</key>
    <string>CS-switch</string>
    <key>CFBundleDisplayName</key>
    <string>CS-switch</string>
    <key>CFBundleIdentifier</key>
    <string>com.csswitch.app</string>
    <key>CFBundleVersion</key>
    <string>0.1.0</string>
    <key>CFBundleShortVersionString</key>
    <string>0.1.0</string>
    <key>CFBundlePackageType</key>
    <string>APPL</string>
    <key>CFBundleExecutable</key>
    <string>launch.sh</string>
    <key>CFBundleIconFile</key>
    <string>AppIcon</string>
    <key>LSMinimumSystemVersion</key>
    <string>13.0</string>
    <key>LSUIElement</key>
    <true/>
    <key>NSHighResolutionCapable</key>
    <true/>
</dict>
</plist>
PLIST

# 3. Generate icon (Swift)
echo "==> generating icon"
cat > /tmp/make_cs_icon.swift << 'SWIFT'
import Cocoa
let size = NSSize(width: 512, height: 512)
let image = NSImage(size: size)
image.lockFocus()
let bgPath = NSBezierPath(roundedRect: NSRect(x: 0, y: 0, width: 512, height: 512), xRadius: 110, yRadius: 110)
NSColor(srgbRed: 0.85, green: 0.47, blue: 0.34, alpha: 1.0).setFill()
bgPath.fill()
let starPath = NSBezierPath()
let cx = 256.0, cy = 256.0, outerR = 155.0, innerR = 68.0
let points = 5
for i in 0..<(points * 2) {
    let angle = (Double.pi * 2.0 * Double(i)) / Double(points * 2) - Double.pi / 2
    let r = i % 2 == 0 ? outerR : innerR
    let x = cx + r * cos(angle), y = cy + r * sin(angle)
    if i == 0 { starPath.move(to: NSPoint(x: x, y: y)) }
    else { starPath.line(to: NSPoint(x: x, y: y)) }
}
starPath.close()
NSColor.white.setFill()
starPath.fill()
image.unlockFocus()
let iconsetURL = URL(fileURLWithPath: "/tmp/cs_icon.iconset")
try? FileManager.default.createDirectory(at: iconsetURL, withIntermediateDirectories: true)
let sizes: [(Int, String)] = [(16,""), (32,"@2x"), (32,""), (64,"@2x"), (128,""), (256,"@2x"), (256,""), (512,"@2x"), (512,"")]
for (s, suffix) in sizes {
    let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: s * (suffix.contains("@") ? 2 : 1), pixelsHigh: s * (suffix.contains("@") ? 2 : 1), bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 32)!
    rep.size = NSSize(width: s, height: s)
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
    image.draw(in: NSRect(x: 0, y: 0, width: s, height: s))
    NSGraphicsContext.restoreGraphicsState()
    let data = rep.representation(using: .png, properties: [:])!
    try! data.write(to: iconsetURL.appendingPathComponent("icon_\(s)x\(s)\(suffix).png"))
}
let task = Process()
task.launchPath = "/usr/bin/iconutil"
task.arguments = ["-c", "icns", "-o", "/tmp/AppIcon.icns", "/tmp/cs_icon.iconset"]
task.launch()
task.waitUntilExit()
SWIFT
swift /tmp/make_cs_icon.swift 2>&1

cp /tmp/AppIcon.icns "$APP_DIR/Contents/Resources/AppIcon.icns"

# Set folder icon
cat > /tmp/set_cs_icon.swift << 'SWIFT'
import Cocoa
let appPath = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Applications/CS-switch.app").path
if let icon = NSImage(contentsOfFile: "/tmp/AppIcon.icns") {
    try? NSWorkspace.shared.setIcon(icon, forFile: appPath)
    print("icon set")
}
SWIFT
swift /tmp/set_cs_icon.swift 2>&1

# Cleanup
rm -rf /tmp/cs_icon.iconset /tmp/AppIcon.icns /tmp/make_cs_icon.swift /tmp/set_cs_icon.swift

echo "==> done: $APP_DIR"
echo "    Double-click to launch the web dashboard."
echo "    Also available in Spotlight search (Cmd+Space -> CS-switch)."
