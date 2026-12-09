# agy-fish-voice (Fish Voice · 聊天语音朗读) `v0.6.0`

零依赖 Google Antigravity 原生插件：在每次收到 AI 聊天回复后，自动通过 **Fish Audio API**（默认模型 `s3.1-pro-free`）合成为语音并在本机后台静默播放，内置可视化侧栏设置面板、桌面迷你悬浮小喇叭、全局快捷键、历史音频导出与完整 MCP 工具集。

## 核心特性

- **无感自动朗读**：基于 Antigravity `Stop` 生命周期钩子，触发耗时极低，后台独立进程合成与播放，绝不阻塞聊天界面。
- **可视化侧栏面板（Fish Voice 面板）**：
  - 自定义 **API Base URL**（默认 `https://api.fish.audio`，一键恢复默认）
  - **API Key** 独立保存与脱敏管理（支持自行填写、保存、清空与输入时显示/隐藏，后端不向前端回传明文）
  - 自定义 **模型名**（默认 `s3.1-pro-free`，支持快捷切换 `s3-pro` / `s2-pro` 或手填）
  - **音色 ID（`reference_id`）管理**：下拉快速切换、手动添加、在线搜索 Fish Audio 公共音色库；所有使用过的音色自动持久化收藏、支持原地改名与试听，超过 3 条自动折叠收纳
  - 四大功能卡片右上角均支持独立 **「▴ 收起 / ▾ 展开」** 并自动记忆折叠状态
  - 实时调节音量、语速、单次最大字数、代码块跳过、打断上一条播报与即时试听
- **桌面迷你悬浮小喇叭 + 全局快捷键（Windows）**：
  - 语音播放时自动在角落浮现半透明 **🔊 迷你悬浮小喇叭**（不抢输入焦点、不占 `Alt+Tab`、支持自由拖动并自动记忆位置，播完自动隐身消失）
  - **左键点小喇叭**：暂停 / 继续当前长语音；**右键或点 `✕`**：立即结束关闭
  - **全局快捷键**（默认 `Alt+S`，面板内支持直接按键录制修改）：随时一键暂停/继续或秒停当前语音
- **🕒 历史音频记录（上限 100 条、一键导出） & ✨ 划词即读（`Alt+R`）**：
  - 每次播报自动记入面板「历史音频记录」（严格不超过 100 条，超出自动淘汰最旧记录与缓存；面板超过 3 条自动折叠），点 **「▶ 重播」** 直接播放本地缓存 MP3，**零延迟且不消耗 API 额度**
  - 支持每条 **「⬇ 导出」** 与顶部 **「📦 导出全部」**：自动用台词与时间命名 MP3 导出到 `~/.gemini/agy-fish-voice/exports/` 并在资源管理器中直接定位选中，方便直接拖进聊天软件发给朋友
  - 在聊天窗口或电脑任意位置**选中一段话，按下 `Alt+R`**（可在面板自由改键），自动抓词并立刻朗读（命中历史缓存直接秒播，未命中则即时合成），并自动还原原剪贴板内容
- **自然口语清洗 & ✨ 自动 `[情绪]` 标签分析**：
  - 自动过滤 Markdown 代码块、链接地址、格式符号以及 `[表情: ...]` 贴纸标记
  - 发送给 TTS 前自动分析语境与情绪转折，在合适句首插入 **1～2 个** Fish Audio S3 原生 `[emotion]` 标签（如 `[happy]`、`[chuckling]`、`[soft]`、`[embarrassed]`、`[excited]`、`[confident]`、`[surprised]`、`[sighing]` 等），让声音起伏更自然（面板支持随时开关；若手动写了标签则不重复注入）
- **Windows 系统代理自动识别**：`auto` 模式下零配置自动识别环境变量或 Windows 系统代理，代理未开启时自动回退直连。
- **完整 MCP 控制**：支持通过对话直接调用 `fish_voice_status`、`fish_voice_config`、`fish_voice_speak`、`fish_voice_stop`、`fish_voice_search_voices`。

## 安装方式

前往 [Releases](https://github.com/Yukia-8307/agy-fish-voice/releases) 下载最新 `agy-fish-voice-v0.6.0.zip`（或克隆本仓库），解压到 Antigravity 全局插件目录：

- **Windows**：`%USERPROFILE%\.gemini\config\plugins\agy-fish-voice`
- **macOS / Linux**：`~/.gemini/config/plugins/agy-fish-voice`

启用插件后，在对话中打开 `[Fish Voice 面板](sidecar://agy-fish-voice/fish_studio/)`，填入你自己的 Fish Audio API Key 并点击 **「保存」** 即可使用。

## 隐私与数据目录

所有用户配置（含你的 API Key）、已保存音色列表、导出音频与临时语音缓存均仅保存在本机用户目录 `~/.gemini/agy-fish-voice/` 下，**不会**写入插件源码目录：

- `~/.gemini/agy-fish-voice/config.json`：API URL、API Key、模型、音色与收藏列表
- `~/.gemini/agy-fish-voice/history.json`：历史音频记录（严格上限 100 条）
- `~/.gemini/agy-fish-voice/exports/`：一键导出的 MP3 语音文件目录
- `~/.gemini/agy-fish-voice/last-play.json`：最近一次播报状态与诊断日志
- `~/.gemini/agy-fish-voice/cache/`：本地语音缓存（上限 100 条自动轮转）

## 开源许可证

本项目基于 [MIT License](./LICENSE) 开源。
