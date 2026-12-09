/**
 * Fish Audio S2 / S3 / S3.1 Pro 智能情绪标签分析器 (core/emotion-tagger.mjs)
 *
 * 在发送文本给 TTS 前进行轻量分句与语境情绪分析，
 * 在合适句首自动插入 1~2 个 Fish Audio 官方支持的方括号 [emotion] 标签，
 * 让语音起伏更贴合对话语境，同时避免过度堆砌标签或重复注入。
 */

const EXISTING_TAG_RE = /\[(happy|sad|angry|excited|calm|nervous|confident|surprised|satisfied|delighted|soft|whispering|whisper|chuckling|chuckle|laughing|sighing|sigh|embarrassed|disdainful|sobbing|pause|long pause|[\u4e00-\u9fa5]{1,8})\]/i;

const EMOTION_RULES = [
  {
    tag: 'chuckling',
    patterns: [
      { re: /哈哈|嘿嘿|嘻嘻|哼哼|噗嗤|偷笑|笑死|抓包|调侃|开玩笑|逗你|打趣|hahaha|haha|hehe|lol/gi, weight: 3.2 },
      { re: /小样|坏笑|得意/gi, weight: 2.0 },
    ],
  },
  {
    tag: 'embarrassed',
    patterns: [
      { re: /才没有|才不是|害羞|脸红|扭捏|别看我|别夸|羞死|不好意思啦|哼、/gi, weight: 3.5 },
      { re: /哪有|讨厌啦|笨蛋主人/gi, weight: 2.2 },
    ],
  },
  {
    tag: 'excited',
    patterns: [
      { re: /太棒|大功告成|好耶|撒花|牛逼|绝了|完美|太强了|冲呀|太赞|真棒|惊艳|woohoo|awesome|yay/gi, weight: 3.2 },
      { re: /成功啦|搞定啦|跑通啦|全过啦|通过啦|666/gi, weight: 2.6 },
    ],
  },
  {
    tag: 'confident',
    patterns: [
      { re: /小菜一碟|手到擒来|包在我身上|交给我|本小姐|轻轻松松|当然可以|没问题|稳稳|万无一失/gi, weight: 2.8 },
    ],
  },
  {
    tag: 'surprised',
    patterns: [
      { re: /居然|竟然|没想到|真的吗|天哪|卧槽|我靠|原来如此|哇塞|哇哦|咦|诶[？?！!]|whoa|wow/gi, weight: 3.1 },
    ],
  },
  {
    tag: 'soft',
    patterns: [
      { re: /晚安|早点休息|陪着你|陪着主人|辛苦啦|抱抱|摸摸头|贴贴|放心|别担心|慢慢来|温柔|悄悄|小声|乖|轻声/gi, weight: 3.0 },
      { re: /主人.*(?:呢|哦|呀|吧)[~～]?$/gi, weight: 1.5 },
    ],
  },
  {
    tag: 'sighing',
    patterns: [
      { re: /呜呜|呜…|遗憾|抱歉|对不起|没办法|无奈|可惜|头疼|好累|累了|叹气|委屈|哎呀|唉/gi, weight: 3.1 },
      { re: /失败|报错|超时|卡住|受限|不能/gi, weight: 1.9 },
    ],
  },
  {
    tag: 'angry',
    patterns: [
      { re: /生气|气死|不许|坏蛋|太过分|讨厌死了|哈气/gi, weight: 3.3 },
    ],
  },
  {
    tag: 'nervous',
    patterns: [
      { re: /千万别|注意|小心|警告|严禁|风险|别忘了|有点慌/gi, weight: 2.4 },
    ],
  },
  {
    tag: 'happy',
    patterns: [
      { re: /开心|高兴|欢迎|喜欢|满意|感谢|谢谢|早安|你好|主人好|好嘞|好呀|收到啦|舒服|顺手|丝滑/gi, weight: 2.4 },
    ],
  },
  {
    tag: 'calm',
    patterns: [
      { re: /步骤|配置|目录|参数|接口|安装|说明|提示|默认|版本|路径|文件/gi, weight: 1.4 },
    ],
  },
];

function splitSentences(text) {
  const input = String(text || '').trim();
  if (!input) return [];
  const parts = [];
  let buf = '';
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    buf += ch;
    const isEndPunct = /[。！？!?~～\n]/.test(ch);
    if (isEndPunct) {
      // 吞并连续的结尾标点（例如 "！？"、"~~"、"……"）
      while (i + 1 < input.length && /[。！？!?~～…\s]/.test(input[i + 1])) {
        i += 1;
        buf += input[i];
      }
      const trimmed = buf.trim();
      if (trimmed) parts.push(trimmed);
      buf = '';
    }
  }
  if (buf.trim()) {
    parts.push(buf.trim());
  }
  return parts;
}

function scoreSentence(sentence) {
  const s = String(sentence || '').trim();
  const scores = {};
  for (const rule of EMOTION_RULES) {
    let total = 0;
    for (const p of rule.patterns) {
      p.re.lastIndex = 0;
      const matches = s.match(p.re);
      if (matches && matches.length > 0) {
        total += p.weight * Math.min(2, matches.length);
      }
    }
    if (total > 0) {
      scores[rule.tag] = total;
    }
  }

  // 标点语气微调
  if (/[！!]/.test(s)) {
    if (scores.excited) scores.excited += 0.7;
    if (scores.happy) scores.happy += 0.5;
    if (scores.angry) scores.angry += 0.6;
    if (scores.surprised) scores.surprised += 0.5;
  }
  if (/[~～]/.test(s)) {
    scores.soft = (scores.soft || 0) + 0.6;
    scores.happy = (scores.happy || 0) + 0.5;
  }
  if (/[？?]/.test(s) && !scores.angry && !scores.surprised) {
    scores.soft = (scores.soft || 0) + 0.4;
  }

  let bestTag = null;
  let bestScore = 0;
  for (const [tag, val] of Object.entries(scores)) {
    if (val > bestScore) {
      bestScore = val;
      bestTag = tag;
    }
  }
  return { tag: bestTag, score: bestScore, scores };
}

function inferFallbackTag(sentence) {
  const s = String(sentence || '');
  if (/[！!]/.test(s)) return 'happy';
  if (/[~～]/.test(s)) return 'soft';
  if (/[？?]/.test(s)) return 'soft';
  return 'calm';
}

/**
 * 为清洗后的口语文本注入 1~2 个合适位置的 [emotion] 标签。
 *
 * @param {string} text
 * @param {{ enabled?: boolean, maxTags?: number }} [options]
 * @returns {{ text: string, tags: string[], modified: boolean }}
 */
export function annotateEmotionTags(text, { enabled = true, maxTags = 2 } = {}) {
  const raw = String(text || '').trim();
  if (!raw || !enabled) {
    return { text: raw, tags: [], modified: false };
  }
  // 用户或上游已手动写了情绪标签时，尊重原文不重复注入
  if (EXISTING_TAG_RE.test(raw)) {
    const existing = raw.match(new RegExp(EXISTING_TAG_RE.source, 'gi')) || [];
    return { text: raw, tags: existing, modified: false };
  }

  const sentences = splitSentences(raw);
  if (sentences.length === 0) {
    return { text: raw, tags: [], modified: false };
  }

  const analyzed = sentences.map((s, idx) => ({
    idx,
    text: s,
    ...scoreSentence(s),
  }));

  const limit = Math.max(1, Math.min(2, Number(maxTags) || 2));
  const placements = new Map();

  // 1) 首句：设定整体基调（优先高分情绪，否则根据标点给出自然默认语气）
  const first = analyzed[0];
  let firstTag = first.score >= 1.2 ? first.tag : null;
  if (!firstTag) {
    // 若首句很短或偏中性，参考全局最强情绪作为开头基调
    const globalBest = [...analyzed].sort((a, b) => b.score - a.score)[0];
    if (globalBest && globalBest.score >= 2.2 && sentences.length === 1) {
      firstTag = globalBest.tag;
    } else {
      firstTag = inferFallbackTag(first.text);
    }
  }
  placements.set(0, firstTag);

  // 2) 若有多个句子且允许最多 2 个标签：挑选一个情绪转折点或高表现力句子注入第二个标签
  if (limit >= 2 && sentences.length >= 2 && raw.length >= 26) {
    let secondChoice = null;
    for (let i = 1; i < analyzed.length; i += 1) {
      const cur = analyzed[i];
      if (!cur.tag || cur.tag === firstTag) continue;
      if (cur.score < 1.8) continue;
      if (!secondChoice || cur.score > secondChoice.score) {
        secondChoice = cur;
      }
    }

    // 若没有强转折但文本较长（>=3 句）且尾句带明显互动/收尾语气，给尾句加柔和或欢快收尾
    if (!secondChoice && sentences.length >= 3 && raw.length >= 55) {
      const last = analyzed[analyzed.length - 1];
      const tailTag = last.tag && last.tag !== firstTag
        ? last.tag
        : (/[~～？?]/.test(last.text) && firstTag !== 'soft'
          ? 'soft'
          : (/[！!]/.test(last.text) && firstTag !== 'happy' ? 'happy' : null));
      if (tailTag && tailTag !== firstTag && tailTag !== 'calm') {
        secondChoice = { idx: last.idx, tag: tailTag };
      }
    }

    if (secondChoice) {
      placements.set(secondChoice.idx, secondChoice.tag);
    }
  }

  const tags = [];
  const out = sentences.map((s, idx) => {
    const tag = placements.get(idx);
    if (tag) {
      tags.push(`[${tag}]`);
      return `[${tag}] ${s}`;
    }
    return s;
  });

  return {
    text: out.join(' '),
    tags,
    modified: tags.length > 0,
  };
}
