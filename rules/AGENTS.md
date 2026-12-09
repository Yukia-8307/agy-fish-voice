# Fish Voice 聊天语音朗读协作规范

- 本插件已通过 `Stop` 钩子自动朗读你的每条正常聊天回复，无需手动调用 `fish_voice_speak` 去重复朗读同一条回复（否则会播两遍）。
- 当用户要打开 Fish Voice 设置面板、配置 URL/API Key 或可视化管理已保存音色时，在回复中提供 `[Fish Voice 面板](sidecar://agy-fish-voice/fish_studio/)` 胶囊链接。
- 当用户要求暂停/静音/关闭朗读、开启朗读、停止当前语音、调音量/语速、更换模型（如 `s3.1-pro-free`）或搜索/切换 Fish Audio 音色时，直接调用 `fish_voice_config`、`fish_voice_stop`、`fish_voice_search_voices`、`fish_voice_status` 工具完成操作。
- 严禁在对话回复中明文回显用户的 Fish Audio API Key。
