#!/bin/bash
# CS-switch + cscience installer for macOS (arm64)
# Usage: ./install.sh

set -e

BOLD="\033[1m"
GREEN="\033[32m"
RED="\033[31m"
RESET="\033[0m"

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"

echo -e "${BOLD}CS-switch + cscience 安装程序${RESET}"
echo "================================"
echo ""

# --- 1. Install bun ---
echo -e "${BOLD}[1/5]${RESET} 安装 Bun 运行时..."
BUN_DIR="$HOME/.bun/bin"
mkdir -p "$BUN_DIR"
cp "$SCRIPT_DIR/bun" "$BUN_DIR/bun"
chmod +x "$BUN_DIR/bun"

# Add to PATH if not already there
if ! echo "$PATH" | grep -q "$BUN_DIR"; then
  SHELL_RC="$HOME/.zshrc"
  [ -f "$HOME/.bashrc" ] && SHELL_RC="$HOME/.bashrc"
  echo 'export PATH="$HOME/.bun/bin:$PATH"' >> "$SHELL_RC"
  echo -e "  ${GREEN}✓${RESET} 已添加 bun 到 PATH (写入 $SHELL_RC)"
else
  echo -e "  ${GREEN}✓${RESET} bun 已在 PATH 中"
fi

export PATH="$BUN_DIR:$PATH"
echo -e "  ${GREEN}✓${RESET} Bun $(bun --version) 已安装"

# --- 2. Install cscience ---
echo ""
echo -e "${BOLD}[2/5]${RESET} 安装 cscience..."
CSCIENCE_DIR="$HOME/.bun/install/global/node_modules/@cometix"
mkdir -p "$CSCIENCE_DIR"
rm -rf "$CSCIENCE_DIR/cscience"
cp -r "$SCRIPT_DIR/cscience" "$CSCIENCE_DIR/cscience"

# Create the cscience wrapper script
cat > "$BUN_DIR/cscience" << 'WRAPPER'
#!/usr/bin/env bash
exec bun "$HOME/.bun/install/global/node_modules/@cometix/cscience/bin/claude-science.mjs" "$@"
WRAPPER
chmod +x "$BUN_DIR/cscience"
echo -e "  ${GREEN}✓${RESET} cscience 已安装"

# --- 3. Install csswitch ---
echo ""
echo -e "${BOLD}[3/5]${RESET} 安装 csswitch..."
LOCAL_BIN="$HOME/.local/bin"
mkdir -p "$LOCAL_BIN"
cp "$SCRIPT_DIR/csswitch" "$LOCAL_BIN/csswitch"
chmod +x "$LOCAL_BIN/csswitch"

# Add to PATH if not already there
if ! echo "$PATH" | grep -q "$LOCAL_BIN"; then
  SHELL_RC="$HOME/.zshrc"
  [ -f "$HOME/.bashrc" ] && SHELL_RC="$HOME/.bashrc"
  echo 'export PATH="$HOME/.local/bin:$PATH"' >> "$SHELL_RC"
  echo -e "  ${GREEN}✓${RESET} 已添加 csswitch 到 PATH (写入 $SHELL_RC)"
else
  echo -e "  ${GREEN}✓${RESET} csswitch 已在 PATH 中"
fi

echo -e "  ${GREEN}✓${RESET} csswitch 已安装到 $LOCAL_BIN/csswitch"

# --- 4. Create macOS .app bundle ---
echo ""
echo -e "${BOLD}[4/5]${RESET} 创建应用程序..."
APP_DIR="$HOME/Applications/CS-switch.app"
rm -rf "$APP_DIR"
mkdir -p "$APP_DIR/Contents/MacOS"
mkdir -p "$APP_DIR/Contents/Resources"

# Launcher script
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

# Info.plist
cat > "$APP_DIR/Contents/Info.plist" << 'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>CFBundleName</key><string>CS-switch</string>
    <key>CFBundleDisplayName</key><string>CS-switch</string>
    <key>CFBundleIdentifier</key><string>com.csswitch.app</string>
    <key>CFBundleVersion</key><string>0.1.0</string>
    <key>CFBundleShortVersionString</key><string>0.1.0</string>
    <key>CFBundlePackageType</key><string>APPL</string>
    <key>CFBundleExecutable</key><string>launch.sh</string>
    <key>CFBundleIconFile</key><string>AppIcon</string>
    <key>LSMinimumSystemVersion</key><string>13.0</string>
    <key>LSUIElement</key><true/>
    <key>NSHighResolutionCapable</key><true/>
</dict>
</plist>
PLIST

# Generate icon (Claude-style coral 4-point starburst, matching web SVG)
cat > /tmp/make_cs_icon.swift << 'SWIFT'
import Cocoa
let size = NSSize(width: 1024, height: 1024)
let image = NSImage(size: size)
image.lockFocus()
// Coral rounded square background
let bgPath = NSBezierPath(roundedRect: NSRect(x: 0, y: 0, width: 1024, height: 1024), xRadius: 225, yRadius: 225)
NSColor(srgbRed: 0.851, green: 0.467, blue: 0.341, alpha: 1.0).setFill()
bgPath.fill()
// 4-point starburst (matching web SVG)
let starPath = NSBezierPath()
let cx = 512.0, cy = 512.0, outerR = 340.0, innerR = 90.0
for i in 0..<8 {
    let angle = (Double.pi * 2.0 * Double(i)) / 8.0 - Double.pi / 2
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
let sizes: [(Int, String)] = [(16,""), (32,"@2x"), (32,""), (64,"@2x"), (128,""), (256,"@2x"), (256,""), (512,"@2x"), (512,""), (1024,"@2x")]
for (s, suffix) in sizes {
    let actual = s * (suffix.contains("@") ? 2 : 1)
    let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: actual, pixelsHigh: actual, bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 32)!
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
swift /tmp/make_cs_icon.swift 2>&1 || echo "  (icon generation skipped, using default)"
if [ -f /tmp/AppIcon.icns ]; then
    cp /tmp/AppIcon.icns "$APP_DIR/Contents/Resources/AppIcon.icns"
    cat > /tmp/set_cs_icon.swift << 'SWIFT2'
import Cocoa
let p = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Applications/CS-switch.app").path
if let i = NSImage(contentsOfFile: "/tmp/AppIcon.icns") { try? NSWorkspace.shared.setIcon(i, forFile: p) }
SWIFT2
    swift /tmp/set_cs_icon.swift 2>&1 || true
    rm -rf /tmp/cs_icon.iconset /tmp/AppIcon.icns /tmp/make_cs_icon.swift /tmp/set_cs_icon.swift
fi

echo -e "  ${GREEN}✓${RESET} 应用已创建: $APP_DIR"
echo -e "  ${GREEN}✓${RESET} 可在 Spotlight 搜索 CS-switch，或双击应用打开"

# --- 5. Verify ---
echo ""
echo -e "${BOLD}[5/5]${RESET} 验证安装..."
export PATH="$BUN_DIR:$LOCAL_BIN:$PATH"

if bun --version > /dev/null 2>&1; then
  echo -e "  ${GREEN}✓${RESET} Bun: $(bun --version)"
else
  echo -e "  ${RED}✗${RESET} Bun 验证失败"
fi

if cscience --version > /dev/null 2>&1 || cscience status > /dev/null 2>&1; then
  echo -e "  ${GREEN}✓${RESET} cscience: 可用"
else
  echo -e "  ${GREEN}✓${RESET} cscience: 已安装 (需要配置 byok.env 后使用)"
fi

if csswitch list > /dev/null 2>&1; then
  echo -e "  ${GREEN}✓${RESET} csswitch: 可用"
else
  echo -e "  ${RED}✗${RESET} csswitch 验证失败"
fi

if [ -d "$APP_DIR" ]; then
  echo -e "  ${GREEN}✓${RESET} 应用程序: 已创建"
fi

echo ""
echo -e "${BOLD}安装完成！${RESET}"
echo ""
echo "使用方式："
echo "  方式一：Spotlight 搜索 CS-switch，回车打开"
echo "  方式二：双击 ~/Applications/CS-switch.app"
echo "  方式三：终端运行 csswitch ui"
echo ""
echo "首次使用："
echo "  1. 打开应用后，浏览器自动跳转到仪表盘"
echo "  2. 点「+ 添加」创建 API 端点"
echo "  3. 填写 API Key 和 Base URL，点「🔍 检测模型」"
echo "  4. 勾选模型，保存，点「切换」激活"
echo ""
