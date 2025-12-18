// 模型能力启发式判断。
//
// OpenAI 兼容协议的 /models 接口不返回能力信息，只能按模型名猜测。
// 判断结果只用于「软提示」（如提醒用户当前模型可能不支持图片），
// 不做硬拦截——猜错时用户依然可以发送，由上游 API 返回真实错误。

const VISION_PATTERNS = [
  /gpt-4o/i,
  /gpt-4\.\d/i,
  /gpt-[5-9]/i,
  /\bo[34]\b/i,
  /claude/i, // Claude 3+ 全系支持视觉
  /gemini/i,
  /qwen[^\s]*-?vl/i,
  /qvq/i,
  /glm-4v/i,
  /glm-4\.\d v?/i,
  /glm-[5-9]/i,
  /vision/i,
  /pixtral/i,
  /llava/i,
  /internvl/i,
  /minicpm-v/i,
  /kimi/i,
  /moonshot-v1-.*vision/i,
  /grok-(?:1\.5v|vision|[3-9])/i,
  /llama-?[34].*(?:vision|maverick|scout)/i,
  /step-1v/i,
  /yi-vision/i,
];

const REASONING_PATTERNS = [
  /(?:^|\/)o[134](?:-|\b)/i,
  /deepseek-r1/i,
  /reasoner/i,
  /thinking/i,
  /qwq/i,
  /claude-(?:3-7|sonnet-4|opus-4|4)/i,
  /gemini-(?:2\.5|3)/i,
  /gpt-[5-9]/i,
  /grok-[3-9].*mini/i,
];

const CODE_EXT_MAP = {
  javascript: 'js',
  js: 'js',
  jsx: 'jsx',
  typescript: 'ts',
  ts: 'ts',
  tsx: 'tsx',
  python: 'py',
  py: 'py',
  html: 'html',
  htm: 'html',
  css: 'css',
  scss: 'scss',
  json: 'json',
  sql: 'sql',
  bash: 'sh',
  sh: 'sh',
  shell: 'sh',
  zsh: 'sh',
  yaml: 'yml',
  yml: 'yml',
  markdown: 'md',
  md: 'md',
  go: 'go',
  golang: 'go',
  rust: 'rs',
  rs: 'rs',
  java: 'java',
  c: 'c',
  cpp: 'cpp',
  'c++': 'cpp',
  csharp: 'cs',
  cs: 'cs',
  xml: 'xml',
  svg: 'svg',
  toml: 'toml',
  ini: 'ini',
  diff: 'diff',
  dockerfile: 'Dockerfile',
  graphql: 'graphql',
  text: 'txt',
};

/** 该模型（按名字猜测）是否支持图片输入 */
export const isLikelyVisionModel = (modelName) => {
  if (!modelName) return false;
  return VISION_PATTERNS.some((re) => re.test(modelName));
};

/** 该模型（按名字猜测）是否支持深度推理/思考流 */
export const isLikelyReasoningModel = (modelName) => {
  if (!modelName) return false;
  return REASONING_PATTERNS.some((re) => re.test(modelName));
};

/** 按代码语言标签推导下载文件扩展名 */
export const inferCodeFilename = (lang) => {
  const key = String(lang || '').trim().toLowerCase();
  const ext = CODE_EXT_MAP[key];
  if (ext === 'Dockerfile') return 'Dockerfile';
  return `snippet.${ext || 'txt'}`;
};
