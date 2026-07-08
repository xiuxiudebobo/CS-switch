CS-switch 安装包
================

本包包含：
  - CS-switch    端点切换器 + Web 仪表盘（独立二进制）
  - bun          Bun 运行时（cscience 依赖）
  - cscience     Claude Science BYOK 运行时
  - install.sh   一键安装脚本

系统要求：
  - macOS (Apple Silicon / arm64)
  - macOS 13.0 或更高版本

安装方法：
  1. 双击挂载 DMG
  2. 打开终端，进入挂载目录：
     cd /Volumes/CS-switch
  3. 运行安装脚本：
     ./install.sh
  4. 按提示完成安装

安装后会自动创建：
  - ~/.bun/bin/bun              Bun 运行时
  - ~/.bun/bin/cscience         cscience 命令
  - ~/.local/bin/csswitch       CS-switch 命令
  - ~/Applications/CS-switch.app  macOS 应用（双击或 Spotlight 打开）

使用方式：
  - Spotlight 搜索 CS-switch，回车打开
  - 或双击 ~/Applications/CS-switch.app
  - 或终端运行: csswitch ui

首次使用：
  1. 打开应用后，浏览器自动跳转到仪表盘
  2. 点「+ 添加」创建 API 端点
  3. 填写 API Key 和 Base URL，点「🔍 检测模型」
  4. 勾选模型，保存，点「切换」激活
