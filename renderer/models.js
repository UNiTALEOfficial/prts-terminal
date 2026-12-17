// 模型名美化 + 模型家族识别（主进程与界面共用）
(function (root) {
  const FAMILIES = [
    // key, 显示名, 匹配, 主题色
    ['anthropic', 'Anthropic', /claude|anthropic/i, '#f4c31b'],
    ['openai', 'OpenAI', /^(gpt|o\d|chatgpt|codex|text-davinci|davinci)|openai/i, '#7fd1b0'],
    ['google', 'Google', /gemini|gemma|palm|bison|google/i, '#7aa8ff'],
    ['deepseek', 'DeepSeek', /deepseek/i, '#5b8cff'],
    ['qwen', '通义千问', /qwen|qwq|qvq|tongyi/i, '#b68cff'],
    ['zhipu', '智谱', /glm|chatglm|zhipu|cogview/i, '#5ac8fa'],
    ['moonshot', '月之暗面', /kimi|moonshot/i, '#e8e8e8'],
    ['xai', 'xAI', /grok|xai/i, '#d0d0d0'],
    ['meta', 'Meta', /llama|meta-/i, '#6aa6ff'],
    ['mistral', 'Mistral', /mistral|mixtral|codestral|pixtral|magistral|devstral/i, '#ff9a3c'],
    ['minimax', 'MiniMax', /minimax|abab/i, '#ff6b8b'],
    ['doubao', '豆包', /doubao|skylark|seed-/i, '#4fd1c5'],
    ['baidu', '文心', /ernie|wenxin/i, '#4f7cff'],
    ['yi', '零一万物', /^yi-/i, '#9be15d'],
    ['hunyuan', '腾讯混元', /hunyuan/i, '#3fb4ff'],
    ['spark', '讯飞星火', /spark/i, '#ff7a45'],
    ['cohere', 'Cohere', /command-r|cohere/i, '#d18cff']
  ];
  function family(id) {
    const s = String(id || '').split('/').pop();
    for (const f of FAMILIES) if (f[2].test(s)) return { key: f[0], name: f[1], color: f[3] };
    for (const f of FAMILIES) if (f[2].test(id)) return { key: f[0], name: f[1], color: f[3] };
    return { key: 'other', name: '其他', color: '#9a9890' };
  }

  const WORD = {
    gpt: 'GPT', glm: 'GLM', chatglm: 'ChatGLM', qwen: 'Qwen', qwq: 'QwQ', qvq: 'QVQ', llama: 'Llama', deepseek: 'DeepSeek',
    claude: 'Claude', gemini: 'Gemini', gemma: 'Gemma', grok: 'Grok', kimi: 'Kimi', moonshot: 'Moonshot', mistral: 'Mistral',
    mixtral: 'Mixtral', codestral: 'Codestral', minimax: 'MiniMax', doubao: 'Doubao', ernie: 'ERNIE', hunyuan: 'Hunyuan',
    yi: 'Yi', vl: 'VL', ocr: 'OCR', tts: 'TTS', r1: 'R1', v3: 'V3', v2: 'V2', k2: 'K2', moe: 'MoE', it: 'IT', hd: 'HD',
    mini: 'mini', nano: 'nano', pro: 'Pro', max: 'Max', plus: 'Plus', turbo: 'Turbo', flash: 'Flash', lite: 'Lite',
    instruct: 'Instruct', chat: 'Chat', coder: 'Coder', code: 'Code', reasoner: 'Reasoner', thinking: 'Thinking',
    preview: 'Preview', exp: 'Exp', latest: '', search: 'Search', high: 'High', low: 'Low', medium: 'Medium', air: 'Air', x: 'X'
  };
  const cap = (w) => (WORD[w.toLowerCase()] !== undefined ? WORD[w.toLowerCase()] : /^\d/.test(w) || /^[a-z]\d+[bmk]$/i.test(w) ? w.toUpperCase() : w.charAt(0).toUpperCase() + w.slice(1));

  /** claude-opus-4-1-20250805 → Claude Opus 4.1；gpt-4o-mini → GPT-4o mini */
  function pretty(id) {
    if (!id) return '';
    let s = String(id).trim();
    const tagBits = [];
    const slash = s.lastIndexOf('/');
    if (slash >= 0) s = s.slice(slash + 1);               // openrouter 风格 vendor/model
    s = s.replace(/:(free|beta|thinking|online|extended|nitro)$/i, (m, t) => { tagBits.push(t); return ''; });
    s = s.replace(/[@-](20\d{2}-?\d{2}-?\d{2}|\d{8}|\d{4})$/, '');   // 日期后缀
    s = s.replace(/-(\d{4}-\d{2}-\d{2})$/, '').replace(/-v\d+:\d+$/, '').replace(/-\d{2}-\d{2}$/, '');
    s = s.replace(/-20\d{6}(?=-|$)/g, '').replace(/-(0[1-9]|1[0-2])\d{2}(?=-|$)/g, '');   // 中间的日期、MMDD
    s = s.replace(/^anthropic\.|^us\.anthropic\./, '');

    let parts = s.split(/[-_\s]+/).filter(Boolean);
    // GPT：gpt-4o-mini → GPT-4o mini（连字符保留在第一个版本号上）
    if (/^gpt$/i.test(parts[0]) && parts[1]) {
      const head = 'GPT-' + parts[1];
      parts = parts.slice(2);
      return join([head].concat(parts.map(cap)), tagBits);
    }
    if (/^o\d/i.test(parts[0])) {            // o3-mini → o3 mini
      return join([parts[0].toLowerCase()].concat(parts.slice(1).map(cap)), tagBits);
    }
    if (/^glm$/i.test(parts[0]) && parts[1]) {   // glm-4.6 → GLM-4.6
      return join(['GLM-' + parts[1].toUpperCase()].concat(parts.slice(2).map(cap)), tagBits);
    }
    // 连续的纯数字合并为版本号：4 1 → 4.1
    const out = [];
    for (const p of parts) {
      const last = out[out.length - 1];
      if (/^\d{1,2}$/.test(p) && last && /^\d+(\.\d+)?$/.test(last) && !last.includes('.')) out[out.length - 1] = last + '.' + p;
      else out.push(p);
    }
    // claude-3-5-sonnet 与 claude-sonnet-4-5 统一成「Claude 家族词 版本」顺序都保留原顺序
    return join(out.map((w) => (/^\d+(\.\d+)?$/.test(w) ? w : cap(w))).filter((w) => w !== ''), tagBits);
  }
  function join(words, tags) {
    let t = words.join(' ').replace(/\s+/g, ' ').trim();
    if (tags.length) t += ' (' + tags.map((x) => cap(x)).join(', ') + ')';
    return t;
  }

  /** 非对话类模型（嵌入、语音、绘图等）不放进选择器 */
  const NON_CHAT = /embed|embedding|tts|whisper|dall-?e|gpt-image|image-|imagen|moderation|rerank|transcribe|speech|audio|realtime|sora|midjourney|^mj[_-]|flux|suno|kling|veo|cogview|cogvideo|stable-diffusion|sdxl|wanx|-video|bge-|m3e|jina|omni-moderation|babbage|davinci-00|ada-00/i;
  function isChat(id) { return !NON_CHAT.test(String(id)); }
  /** Claude Code 内核走 Anthropic Messages 协议：Claude 系原生可用，其余依赖中转转换 */
  function compat(id) { return /claude/i.test(id) ? 'native' : 'relay'; }

  /** 新版 Claude（Opus/Sonnet 4.6 及以后、5.x）支持自适应思考 + effort；其余模型用固定思考预算 */
  function supportsAdaptive(model) {
    const s = String(model || '').toLowerCase();
    if (!/claude/.test(s)) return false;
    const v = s.match(/(?:opus|sonnet|haiku)[-_ ]?(\d{1,2})(?:[-_.](\d{1,2}))?(?!\d)/) || s.match(/claude[-_ ](\d{1,2})(?:[-_.](\d{1,2}))?(?!\d)/);
    if (!v) return false;
    const major = +v[1], minor = v[2] ? +v[2] : 0;
    return major > 4 || (major === 4 && minor >= 6);
  }
  const EFFORTS = [
    ['auto', '自动', 'Auto', '由内核自行决定'],
    ['off', '关', 'Off', '不进行扩展思考，响应最快'],
    ['low', '低', 'Low', '少量思考'],
    ['medium', '中', 'Med', '平衡速度与深度'],
    ['high', '高', 'High', '深入思考'],
    ['xhigh', '超高', 'XHigh', '更深入，耗时和消耗明显增加'],
    ['max', '极限', 'Max', '最大思考深度，最慢也最贵']
  ];
  const BUDGET = { low: 2048, medium: 8192, high: 16384, xhigh: 32000, max: 63999 };
  // 思考能力统一表：主进程 agent.js 与界面共用，避免两处预算漂移
  const THINKING_CAPS = {
    adaptive: { minMajor: 4, minMinor: 6, families: ['opus', 'sonnet', 'haiku'], types: ['adaptive'] },
    fixed: { efforts: { low: 2048, medium: 8192, high: 16384, xhigh: 32000, max: 63999 }, type: 'enabled' },
    disabled: { type: 'disabled' }
  };
  /** 与 agent.js 共用的思考选项生成：固定输入（模型/强度/旧预算）结果完全确定 */
  function thinkingOptions(model, effort, legacyBudget) {
    if (!effort || effort === 'auto') {
      return legacyBudget > 0 ? { thinking: { type: 'enabled', budgetTokens: legacyBudget } } : {};
    }
    if (effort === 'off') return { thinking: { type: 'disabled' } };
    if (supportsAdaptive(model)) return { thinking: { type: 'adaptive' }, effort };
    const tokens = THINKING_CAPS.fixed.efforts[effort];
    return { thinking: { type: 'enabled', budgetTokens: tokens || THINKING_CAPS.fixed.efforts.medium } };
  }

  const api = { pretty, family, isChat, compat, supportsAdaptive, thinkingOptions, EFFORTS, BUDGET, THINKING_CAPS, FAMILIES };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.PRTSModels = api;
})(typeof window !== 'undefined' ? window : globalThis);
