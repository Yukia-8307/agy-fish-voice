---
name: fish-voice
description: 管理 agy-fish-voice 插件：控制 Antigravity 聊天回复的 Fish Audio 自动语音朗读（默认 s3.1-pro-free），搜索并切换 Fish Audio 音色 reference_id、调节音量/语速、手动试听或静音停止播放。
---

# Fish Voice · 聊天语音朗读技能

本插件通过 Antigravity `Stop` 钩子自动捕获每次正常结束的聊天回复，清洗 Markdown、代码块与表情标签后，在后台静默调用 Fish Audio API（`POST https://api.fish.audio/v1/tts`）合成音频并立即在本机播放。

## 可视化侧栏面板

用户可以在 Antigravity 侧栏直接打开配置面板（支持自填 API URL、API Key、模型、音色 ID、已用音色保存与原地改名、音量语速调节与在线试听）：

```markdown
[Fish Voice 面板](sidecar://agy-fish-voice/fish_studio/)
```

## 配置文件位置

- `~/.gemini/agy-fish-voice/config.json`（存放 API URL、API Key、模型、音色 `referenceId`、已保存音色列表 `savedVoices`、音量、语速与代理模式，与插件代码目录分离）
- `~/.gemini/agy-fish-voice/last-play.json`（最近一次播放状态或错误信息）
- `~/.gemini/agy-fish-voice/cache/`（自动轮转保留最近 30 条 MP3 语音缓存）

## MCP 工具一览

1. `fish_voice_status`：查看开关状态、当前模型、音色、脱敏 API Key、代理检测结果和最近一次播报日志。
2. `fish_voice_config`：修改配置，例如：
   - 开启 / 关闭自动朗读：`{ "enabled": true | false }`
   - 切换模型：`{ "model": "s3.1-pro-free" }`
   - 切换音色：`{ "referenceId": "<音色ID>", "voiceName": "<备注>" }`
   - 调节音量 / 倍速：`{ "volume": 0.9, "speed": 1.0 }`
   - 悬浮小喇叭与全局快捷键：`{ "floatingSpeaker": true, "hotkey": "Alt+S", "hotkeyAction": "pause" | "stop" }`
   - 代理策略：`{ "proxy": "auto" | "none" | "http://127.0.0.1:7897" }`
3. `fish_voice_speak`：立即朗读任意文本（支持临时覆盖 `referenceId` / `model` 进行试听）。
4. `fish_voice_stop`：立即打断并停止当前正在播放的语音。
5. `fish_voice_search_voices`：按关键词和语言搜索 Fish Audio 公开音色库，拿到 `reference_id` 后直接传给 `fish_voice_config` 即可切换声音。
