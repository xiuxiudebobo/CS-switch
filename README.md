# CS-switch

> 本地多端点配置切换器 + OpenAI 协议适配代理，专为 [cscience](https://github.com/Haleclipse/cscience) 设计。

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)

## 它解决什么问题

[cscience](https://github.com/Haleclipse/cscience) 走 **Anthropic `/v1/messages` 协议**，但很多第三方端点只支持 **OpenAI `/chat/completions` 协议**。CS-switch 做两件事：

1. **一键切换** 多个 API 端点配置（写 `~/.claude-science/byok.env` + 重启 daemon）
2. **协议翻译**：对 OpenAI 协议端点，自动起一个本地翻译代理（`127.0.0.1:5273`），把 Anthropic 请求翻译成 OpenAI 格式转发，响应再翻译回来

支持完整的协议翻译：**流式输出（SSE）、工具调用（tool_use ↔ tool_calls）、图片、system prompt** 等。

## 致谢

本项目基于以下开源项目构建：

- **[cscience](https://github.com/Haleclipse/cscience)** — Claude Science BYOK 运行时，CS-switch 是它的配套端点管理工具
- **[Bun](https://bun.sh)** — JavaScript 运行时与编译工具链

## 安装

### 方式一：DMG 安装包（推荐，无需手动编译）

1. 下载 `CS-switch-installer.dmg`（从 [Releases](../../releases) 页面）
2. 双击挂载 DMG
3. 打开终端：
   ```bash
   cd /Volumes/CS-switch*
   ./install.sh
   ```
4. 重新打开终端，运行 `csswitch ui`

### 方式二：从源码编译

需要先安装 [Bun](https://bun.sh) 和 [cscience](https://github.com/Haleclipse/cscience)：

```bash
git clone https://github.com/xiuxiudebobo/CS-switch.git
cd CS-switch
bun install
bun run build          # 编译成单文件二进制 dist/csswitch
cp dist/csswitch ~/.local/bin/csswitch
```

## 快速开始

```bash
csswitch list          # 查看所有 profile（首次运行自动播种 default）
csswitch ui            # 启动 Web 仪表盘（127.0.0.1:5274）
```

在 Web 仪表盘中：
1. 点「+ 添加」创建你的 API 端点 profile
2. 填写 API Key、Base URL，选择协议（anthropic 直连 / openai 翻译代理）
3. 点「🔍 检测模型」自动获取可用模型，勾选需要的
4. 点「切换」一键激活该 profile

## CLI 命令

```
csswitch list                          列出所有 profile（标记当前激活）
csswitch use <name>                    切换到指定 profile（写 byok.env + 重启 daemon）
csswitch use <name> --no-restart       只改配置不重启 daemon
csswitch show [name]                   显示 profile 详情（默认当前）
csswitch status                        显示 daemon + 代理 + 当前 profile 状态
csswitch add [flags]                   添加 profile
csswitch remove <name>                 删除 profile
csswitch edit <name>                   用 $EDITOR 编辑 profile
csswitch import-cscience [name]        导入当前 byok.env 为一个 profile
csswitch proxy start|stop|status       手动控制翻译代理
csswitch detect [name] [--save name]   检测端点可用模型并（可选）保存到 profile
csswitch ui [--port N]                 启动 Web 仪表盘（默认 5274）
```

### 添加新 profile

```bash
csswitch add \
  --name "我的端点" \
  --protocol openai \
  --key sk-xxxx \
  --url https://api.example.com/v1 \
  --models "model-a:Model A,model-b:Model B" \
  --port 8233
```

`--protocol` 决定走直连（`anthropic`）还是翻译代理（`openai`）。

### 模型自动检测

```bash
# 检测某 profile 的可用模型
csswitch detect julykaoyan

# 也可以用 flag 方式检测任意端点
csswitch detect --url https://api.example.com/v1 --key sk-xxx --protocol openai
```

Web 仪表盘里：编辑/添加 profile 时点「🔍 检测模型」，勾选需要的模型后保存即可。检测时会自动标记最新版本的模型。

## Web 仪表盘

```bash
csswitch ui             # 启动，自动打开浏览器
```

- 表格式展示所有 profile，一键「切换」
- 顶部状态栏：cscience 运行状态、代理状态（直连/翻译）、当前 profile、访问链接
- 添加/编辑/删除 profile 的表单
- 模型检测面板：复选框选择模型，支持手动添加、全选
- 高级设置：max_tokens 上限、剥离工具调用（适配不支持 function calling 的模型）
- Anthropic 风格 UI

## 工作原理

### 切换流程（`csswitch use <name>`）

1. 读 profile 配置
2. 若 daemon 运行中 → `cscience stop`
3. 生成 `~/.claude-science/byok.env`（ANTHROPIC_API_KEY / BASE_URL / OPERON_MODELS）
4. 若 `protocol: openai` → 启动本地翻译代理，byok.env 的 BASE_URL 指向 `http://127.0.0.1:5273`
5. 若 `protocol: anthropic` → 停止翻译代理（如运行中），BASE_URL 写真实端点
6. `cscience serve` 重启 daemon
7. 回读 status 确认成功；失败则回滚到上一个 profile

### 协议翻译代理

翻译代理（`src/proxy/`）把 Anthropic `/v1/messages` 翻译成 OpenAI `/chat/completions`：

- **请求**：system 顶层 → system 消息；`tools.input_schema` → `function.parameters`；`tool_use.input`（对象）→ `arguments`（JSON 字符串）；`tool_result` → `role:tool` 消息；图片 base64 → data URL
- **响应**：`tool_calls` → `tool_use` block；`finish_reason` → `stop_reason`；`prompt_tokens` → `input_tokens`；`reasoning_content` → text block
- **流式**：OpenAI `chat.completion.chunk` → Anthropic 事件序列（`message_start` → `content_block_start/delta/stop` → `message_delta` → `message_stop`），维护状态机正确开关 content block
- **认证**：`x-api-key` → `Authorization: Bearer`
- **兼容性**：自动剥离 `thinking`、`cache_control`、`top_k` 等 Anthropic-only 字段；对未知模型 clamp `max_tokens` 到 8192；可选剥离 tools 适配不支持 function calling 的模型

## 配置路径

| 路径 | 用途 |
|------|------|
| `~/.csswitch-cs/profiles.json` | CS-switch 的 profile 配置 |
| `~/.csswitch-cs/proxy.state.json` | 翻译代理的运行时状态（上游地址+key） |
| `~/.claude-science/byok.env` | cscience 的配置（CS-switch 写入） |

## 技术栈

- [Bun](https://bun.sh) + TypeScript
- `bun build --compile --minify` 打成单文件二进制（~60MB，无外部依赖）
- 前端：原生 HTML/CSS/JS（内嵌进二进制，无框架）

## 开发

```bash
bun run dev            # 直接用 bun 跑源码（开发模式）
bun run typecheck      # 类型检查
bun run build          # 编译二进制
bash scripts/build.sh  # 编译 + 安装到 ~/.local/bin
bash scripts/build-dmg.sh  # 打包 DMG 安装包
```

## License

[MIT](LICENSE)

## 相关项目

- [cscience](https://github.com/Haleclipse/cscience) — Claude Science BYOK 运行时（本项目的前置依赖）
