#!/bin/bash
# csswitch + cscience installer for macOS (arm64)
# Usage: ./install.sh

set -e

BOLD="\033[1m"
GREEN="\033[32m"
RED="\033[31m"
RESET="\033[0m"

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"

echo -e "${BOLD}csswitch + cscience 安装程序${RESET}"
echo "================================"
echo ""

# --- 1. Install bun ---
echo -e "${BOLD}[1/4]${RESET} 安装 Bun 运行时..."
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
echo -e "${BOLD}[2/4]${RESET} 安装 cscience..."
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
echo -e "${BOLD}[3/4]${RESET} 安装 csswitch..."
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

# --- 4. Verify ---
echo ""
echo -e "${BOLD}[4/4]${RESET} 验证安装..."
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

echo ""
echo -e "${BOLD}安装完成！${RESET}"
echo ""
echo "下一步："
echo "  1. 重新打开终端（或运行: source ~/.zshrc）"
echo "  2. 运行: csswitch ui"
echo "  3. 在浏览器中打开 http://127.0.0.1:5274"
echo "  4. 在 Web 界面中添加你的 API 端点和模型"
echo ""
