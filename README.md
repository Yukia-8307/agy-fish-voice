# agy-fish-voice (Fish Voice · 聊天语音朗读)

零依赖 Google Antigravity 原生插件：在每次收到 AI 聊天回复后，自动通过 **Fish Audio API**（默认模型 `s3.1-pro-free`）合成为语音并在本机后台静默播放，内置可视化侧栏设置面板与完整 MCP 工具集。

## 核心特性

- **无感自动朗读**：基于 Antigravity `Stop` 生命周期钩子，触发耗时极低，后台独立进程合成与播放，绝不阻塞聊天界面。
- **可视化侧栏面板（Fish Voice 面板）**：
  - 自定义 **API Base URL**（默认 `https://api.fish.audio`，一键恢复默认）
  - **API Key** 独立保存与脱敏管理（支持自行填写、保存、清空与输入时显示/隐藏，后端不向前端回传明文）
  - 自定义 **模型名**（默认 `s3.1-pro-free`，支持快捷切换 `s3-pro` / `s2-pro` 或手填）
  - **音色 ID（`reference_id`）管理**：下拉快速切换、手动添加、在线搜索 Fish Audio 公共音色库；所有使用过的音色自动持久化收藏、支持原地改名与试听，超过 3 条自动折叠收纳
  - 实时调节音量、语速、单次最大字数、代码块跳过、打断上一条播报与即时试听
- **自然口语清洗**：自动过滤 Markdown 代码块、链接地址、格式符号以及 `[表情: ...]` 贴纸标记。
- **Windows 系统代理自动识别**：`auto` 模式下零配置自动识别环境变量或 Windows 系统代理，代理未开启时自动回退直连。
- **完整 MCP 控制**：支持通过对话直接调用 `fish_voice_status`、`fish_voice_config`、`fish_voice_speak`、`fish_voice_stop`、`fish_voice_search_voices`。

## 安装方式

将本仓库克隆或下载解压到 Antigravity 全局插件目录：

- **Windows**：`%USERPROFILE%\.gemini\config\plugins\agy-fish-voice`
- **macOS / Linux**：`~/.gemini/config/plugins/agy-fish-voice`

启用插件后，在对话中打开 `[Fish Voice 面板](sidecar://agy-fish-voice/fish_studio/)`，填入你自己的 Fish Audio API Key 并点击 **「保存」** 即可使用。

## 隐私与数据目录

所有用户配置（含你的 API Key）、已保存音色列表与临时语音缓存均仅保存在本机用户目录 `~/.gemini/agy-fish-voice/` 下，**不会**写入插件源码目录：

- `~/.gemini/agy-fish-voice/config.json`：API URL、API Key、模型、音色与收藏列表
- `~/.gemini/agy-fish-voice/last-play.json`：最近一次播报状态与诊断日志
- `~/.gemini/agy-fish-voice/cache/`：语音缓存（自动轮转保留最近 30 条）
