// 产生物（Artifact / 文档详情 / 可预览代码小窗）识别、解析与安全预览封装。

export const CODE_ARTIFACT_MIN_LINES = 28;
export const HTML_ARTIFACT_MIN_LINES = 6;
export const MARKDOWN_ARTIFACT_MIN_LINES = 8;

const HTML_LANGS = new Set(['html', 'htm']);
const SVG_LANGS = new Set(['svg']);
const MARKDOWN_LANGS = new Set(['markdown', 'md']);
const MERMAID_LANGS = new Set(['mermaid']);

const DEFAULT_TITLE_BY_KIND = {
  html: 'HTML 页面预览',
  svg: 'SVG 矢量图',
  markdown: 'Markdown 文档',
  mermaid: 'Mermaid 图表',
  code: '代码片段',
};

/**
 * 解析代码块围栏上的 meta 字符串，例如：
 * - `title="登录页原型"`
 * - `filename=app.tsx`
 * - `artifact`
 */
export function parseCodeMeta(meta = '') {
  const raw = String(meta || '').trim();
  if (!raw) return { title: '', filename: '', forceArtifact: false };

  const titleMatch = raw.match(/(?:^|\s)title\s*=\s*(?:"([^"]+)"|'([^']+)'|(\S+))/i);
  const fileMatch = raw.match(/(?:^|\s)filename\s*=\s*(?:"([^"]+)"|'([^']+)'|(\S+))/i);
  const forceArtifact = /(?:^|\s)artifact(?:\s|$)/i.test(raw);

  return {
    title: (titleMatch?.[1] || titleMatch?.[2] || titleMatch?.[3] || '').trim(),
    filename: (fileMatch?.[1] || fileMatch?.[2] || fileMatch?.[3] || '').trim(),
    forceArtifact,
  };
}

/** 归一化语言标签 */
export function normalizeArtifactLang(lang = '') {
  return String(lang || '').trim().toLowerCase();
}

/** 将代码语言映射到 Artifact 类别 */
export function getArtifactKind(lang = '') {
  const norm = normalizeArtifactLang(lang);
  if (HTML_LANGS.has(norm)) return 'html';
  if (SVG_LANGS.has(norm)) return 'svg';
  if (MARKDOWN_LANGS.has(norm)) return 'markdown';
  if (MERMAID_LANGS.has(norm)) return 'mermaid';
  return 'code';
}

/** 是否支持右侧「预览」模式（纯代码仅展示高亮源码与行号） */
export function isPreviewableKind(kind) {
  return kind === 'html' || kind === 'svg' || kind === 'markdown' || kind === 'mermaid';
}

/** 判断代码块是否应折叠为对话框内的紧凑「文档/代码卡片」，完整内容放右侧小窗 */
export function shouldCollapseAsArtifact({ lang = '', code = '', meta = '' } = {}) {
  const parsed = parseCodeMeta(meta);
  if (parsed.forceArtifact || parsed.title || parsed.filename) return true;

  const text = String(code || '').replace(/\n$/, '');
  const lineCount = text ? text.split('\n').length : 0;
  const kind = getArtifactKind(lang);

  if ((kind === 'html' || kind === 'svg') && lineCount >= HTML_ARTIFACT_MIN_LINES) {
    return true;
  }
  if (kind === 'markdown' && lineCount >= MARKDOWN_ARTIFACT_MIN_LINES) {
    return true;
  }
  if (kind === 'code' && lineCount >= CODE_ARTIFACT_MIN_LINES) {
    return true;
  }
  return false;
}

/** 从 meta / 正文内容推断可读标题 */
export function inferArtifactTitle({ lang = '', code = '', meta = '' } = {}) {
  const parsed = parseCodeMeta(meta);
  if (parsed.title) return parsed.title;
  if (parsed.filename) return parsed.filename;

  const kind = getArtifactKind(lang);
  const raw = String(code || '');

  if (kind === 'html') {
    const titleTag = raw.match(/<title[^>]*>([^<]+)<\/title>/i);
    if (titleTag?.[1]?.trim()) return titleTag[1].trim().slice(0, 60);
    const comment = raw.match(/<!--\s*(?:title\s*[:：])?\s*([^\n-]{2,48}?)\s*-->/i);
    if (comment?.[1]?.trim()) return comment[1].trim();
  }

  if (kind === 'markdown') {
    const heading = raw.match(/^\s*#\s+(.+)$/m);
    if (heading?.[1]?.trim()) return heading[1].trim().replace(/[`*_]/g, '').slice(0, 60);
  }

  if (kind === 'code') {
    const exportFn = raw.match(/export\s+default\s+(?:async\s+)?(?:function|class)\s+([A-Za-z_$][\w$]*)/);
    if (exportFn?.[1]) return exportFn[1];
    const fnOrClass = raw.match(/^(?:export\s+)?(?:async\s+)?(?:function|class|def|func|struct|type)\s+([A-Za-z_$][\w$]*)/m);
    if (fnOrClass?.[1]) return fnOrClass[1];
    const norm = normalizeArtifactLang(lang);
    return norm ? `${norm.toUpperCase()} 代码` : DEFAULT_TITLE_BY_KIND.code;
  }

  return DEFAULT_TITLE_BY_KIND[kind] || DEFAULT_TITLE_BY_KIND.code;
}

/** 生成稳定的 Artifact ID，确保流式更新期间右侧小窗能实时同步内容 */
export function buildArtifactId(messageId, blockIndex) {
  return `${messageId || 'msg'}::artifact::${blockIndex}`;
}

/**
 * 解析单条 Markdown 消息中的所有 fenced code blocks（严格遵守 CommonMark 围栏长度，
 * 正确处理 4 个反引号包裹 3 个反引号的嵌套 Markdown 文档）。
 * @returns {Array<{id, messageId, blockIndex, lang, kind, meta, code, lineCount, title, isComplete, collapsed}>}
 */
export function extractArtifactsFromText(text = '', messageId = 'msg') {
  const source = String(text || '');
  if (!source) return [];

  const lines = source.split('\n');
  const results = [];
  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;
  let lang = '';
  let meta = '';
  let buffer = [];
  let blockIndex = 0;

  const pushCurrent = (isComplete) => {
    const code = buffer.join('\n');
    const kind = getArtifactKind(lang);
    const lineCount = code ? code.split('\n').length : 0;
    const title = inferArtifactTitle({ lang, code, meta });
    const collapsed = shouldCollapseAsArtifact({ lang, code, meta });
    results.push({
      id: buildArtifactId(messageId, blockIndex),
      messageId,
      blockIndex,
      lang: normalizeArtifactLang(lang),
      kind,
      meta,
      code,
      lineCount,
      title,
      isComplete,
      collapsed,
    });
    blockIndex += 1;
  };

  for (const line of lines) {
    if (!inFence) {
      const openMatch = line.match(/^ {0,3}(`{3,}|~{3,})([^\n]*)$/);
      if (openMatch) {
        fenceChar = openMatch[1][0];
        fenceLen = openMatch[1].length;
        const info = openMatch[2].trim();
        const infoMatch = info.match(/^([^\s]+)(?:\s+(.*))?$/);
        lang = infoMatch?.[1] || '';
        meta = infoMatch?.[2] || '';
        buffer = [];
        inFence = true;
      }
      continue;
    }

    const closeRe = new RegExp(`^ {0,3}${fenceChar}{${fenceLen},}\\s*$`);
    if (closeRe.test(line)) {
      pushCurrent(true);
      inFence = false;
      fenceChar = '';
      fenceLen = 0;
      lang = '';
      meta = '';
      buffer = [];
      continue;
    }
    buffer.push(line);
  }

  if (inFence && buffer.length > 0) {
    pushCurrent(false);
  }

  return results;
}

const PREVIEW_CSP =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; form-action 'none'; base-uri 'none';";
const SVG_PREVIEW_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; form-action 'none'; base-uri 'none';";

/** 构造安全的 HTML 预览 srcDoc（强制注入隔离 CSP，阻止外连窃取数据、表单外发与评论绕过） */
export function buildHtmlSrcDoc(rawHtml = '') {
  const html = String(rawHtml || '').trim();
  const cspMeta = `<meta http-equiv="Content-Security-Policy" content="${PREVIEW_CSP}" />`;
  const hasViewportMeta = /<meta\b[^>]*name\s*=\s*["']?viewport["']?/i.test(html);
  const viewportMeta = hasViewportMeta
    ? ''
    : '\n  <meta name="viewport" content="width=device-width, initial-scale=1.0" />';
  const leadingDocMatch = html.match(/^((?:\s*<!--[\s\S]*?-->)*\s*)(<!doctype\s+html[^>]*>)?(\s*(?:<!--[\s\S]*?-->\s*)*)(<html\b[^>]*>)?(\s*(?:<!--[\s\S]*?-->\s*)*)(<head\b[^>]*>)?/i);

  if (leadingDocMatch && (leadingDocMatch[2] || leadingDocMatch[4])) {
    const [fullPrefix, c1 = '', doctype = '', c2 = '', htmlOpen = '', c3 = '', headOpen = ''] =
      leadingDocMatch;
    const rest = html.slice(fullPrefix.length);
    if (headOpen) {
      return `${c1}${doctype}${c2}${htmlOpen}${c3}${headOpen}\n  ${cspMeta}${viewportMeta}${rest}`;
    }
    if (htmlOpen) {
      return `${c1}${doctype}${c2}${htmlOpen}\n<head>${cspMeta}${viewportMeta}</head>${c3}${rest}`;
    }
    return `${c1}${doctype}\n<head>${cspMeta}${viewportMeta}</head>${c2}${c3}${rest}`;
  }
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  ${cspMeta}
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <style>
    *, *::before, *::after { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 16px;
      font-family: "Noto Sans SC", "PingFang SC", "Helvetica Neue", sans-serif;
      color: #1f1d1a;
      background: #f7f5f0;
    }
  </style>
</head>
<body>
${html}
</body>
</html>`;
}

/** 构造安全的 SVG 预览 srcDoc（搭配 sandbox="" 禁用脚本执行，并附加 CSP 拦截外链信标） */
export function buildSvgSrcDoc(rawSvg = '', isDark = false) {
  const bg = isDark ? '#22201d' : '#e9e3d8';
  const color = isDark ? '#e3dfd6' : '#1f1d1a';
  return `<!doctype html>
<html>
<head>
  <meta charset="UTF-8" />
  <meta http-equiv="Content-Security-Policy" content="${SVG_PREVIEW_CSP}" />
  <style>
    html, body {
      margin: 0;
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      background: ${bg};
      color: ${color};
      padding: 20px;
      box-sizing: border-box;
    }
    svg {
      max-width: 100%;
      max-height: calc(100vh - 40px);
      height: auto;
    }
  </style>
</head>
<body>${String(rawSvg || '')}</body>
</html>`;
}
