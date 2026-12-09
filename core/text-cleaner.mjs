/**
 * 将 Antigravity 聊天回复的 Markdown 清洗为自然口语文本，适合 Fish Audio TTS 朗读。
 */
export function cleanMarkdownForSpeech(rawText, options = {}) {
  const maxChars = Number.isFinite(Number(options.maxChars)) ? Math.max(30, Number(options.maxChars)) : 400;
  const skipCodeBlocks = options.skipCodeBlocks !== false;

  let text = String(rawText || '').replace(/\r\n/g, '\n');
  if (!text.trim()) return '';

  // 移除代码块（```...```）
  if (skipCodeBlocks) {
    text = text.replace(/```[\s\S]*?```/g, ' ');
  } else {
    text = text.replace(/```[^\n]*\n?/g, ' ').replace(/```/g, ' ');
  }

  // 移除 agy-meme 贴纸标记 [表情: ...] 与自定义 HTML / 插件卡片标签
  text = text.replace(/\[表情\s*[:：][^\]]*\]/g, ' ');
  text = text.replace(/<plugin-card\b[^>]*>[\s\S]*?<\/plugin-card>/gi, ' ');
  text = text.replace(/<[^>]+>/g, ' ');

  // 图片 ![alt](url) 直接移除；链接 [label](url) 保留可读文字（但跳过纯路径链接冗余）
  text = text.replace(/!\[[^\]]*\]\([^)]+\)/g, ' ');
  text = text.replace(/\[([^\]]+)\]\((?:file|https?|sidecar|customization|conversation):\/\/[^)]+\)/gi, '$1');
  text = text.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1');

  // 移除裸 URL 和 Windows 长绝对路径
  text = text.replace(/\b(?:https?|file|sidecar|customization):\/\/[^\s<>)\]]+/gi, ' ');
  text = text.replace(/[A-Za-z]:\\(?:[^\s"'`<>|)\]]+\\)+[^\s"'`<>|)\]]*/g, ' ');

  // 移除表格分隔行和竖线
  text = text.replace(/^\s*\|?[-:\s|]+\|?\s*$/gm, ' ');
  text = text.replace(/\|/g, '，');

  // 去除 Markdown 标题、引用、列表符号、加粗/斜体/行内代码反引号
  text = text.replace(/^\s{0,3}#{1,6}\s+/gm, '');
  text = text.replace(/^\s{0,3}>\s*/gm, '');
  text = text.replace(/^\s*[-*+]\s+/gm, '');
  text = text.replace(/^\s*\d+\.\s+/gm, '');
  text = text.replace(/`([^`]+)`/g, '$1');
  text = text.replace(/(\*\*|__|\*|_|~~)/g, '');

  // 将多行规整为自然停顿
  const lines = text
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean);

  let joined = '';
  for (const line of lines) {
    if (!joined) {
      joined = line;
    } else if (/[。！？!?~～….,，；;:：]$/.test(joined)) {
      joined += ` ${line}`;
    } else {
      joined += `。${line}`;
    }
  }

  // 合并连续重复标点与多余空白
  joined = joined
    .replace(/[，,]{2,}/g, '，')
    .replace(/[。]{2,}/g, '。')
    .replace(/\s{2,}/g, ' ')
    .trim();

  if (!joined) return '';
  if (joined.length <= maxChars) return joined;

  // 在句子边界优雅截断
  const slice = joined.slice(0, maxChars);
  const lastBreak = Math.max(
    slice.lastIndexOf('。'),
    slice.lastIndexOf('！'),
    slice.lastIndexOf('？'),
    slice.lastIndexOf('!'),
    slice.lastIndexOf('?'),
    slice.lastIndexOf('~'),
    slice.lastIndexOf('～'),
    slice.lastIndexOf('，'),
  );
  if (lastBreak >= Math.floor(maxChars * 0.55)) {
    return slice.slice(0, lastBreak + 1).trim();
  }
  return `${slice.trim()}……`;
}
