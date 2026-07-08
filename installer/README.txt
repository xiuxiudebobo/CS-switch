csswitch + cscience 安装包
==========================

本包包含：
  - csswitch    端点切换器 + Web 仪表盘（独立二进制）
  - bun         Bun 运行时（cscience 依赖）
  - cscience    Claude Science BYOK 运行时
  - install.sh  一键安装脚本

系统要求：
  - macOS (Apple Silicon / arm64)
  - macOS 13.0 或更高版本

安装方法：
  1. 双击挂载 DMG
  2. 打开终端，进入挂载目录：
     cd /Volumes/csswitch*
  3. 运行安装脚本：
     ./install.sh
  4. 按提示完成安装

安装后使用：
  - 重新打开终端
  - 运行: csswitch ui
  - 浏览器打开: http://127.0.0.1:5274
  - 在 Web 界面中添加 API 端点、检测模型、一键切换
