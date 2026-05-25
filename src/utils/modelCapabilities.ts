import { isImageGenerationModel, isNativeImageChatModel } from '../../shared/llmProtocol';

const VISION_PATTERNS: readonly RegExp[] = [
  /gpt-4o/i,
  /gpt-4\.\d/i,
  /gpt-[5-9]/i,
  /\bo[34]\b/i,
  /claude/i,
  /gemini/i,
  /qwen[^\s]*-?vl/i,
  /qvq/i,
  /glm-4v/i,
  /glm-4\.\d v?/i,
  /glm-[5-9]/i,
  /doubao.*(?:vision|seed-1\.[5-9]|seed-[2-9])/i,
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

const REASONING_PATTERNS: readonly RegExp[] = [
  /(?:^|\/)o[134](?:-|\b)/i,
  /deepseek-r1/i,
  /reasoner/i,
  /thinking/i,
  /qwq/i,
  /qwen3(?:\.\d+)?(?:-|:|\b)/i,
  /claude-(?:3[.-]7|sonnet-4|opus-4|haiku-4|4)/i,
  /gemini-(?:2\.5|[3-9])/i,
  /gpt-[5-9]/i,
  /gpt-oss/i,
  /glm-(?:z1|4\.[5-9]|[5-9])/i,
  /doubao.*(?:thinking|seed-1\.[6-9]|seed-[2-9])/i,
  /minimax-m[12]/i,
  /kimi-k2/i,
  /grok-(?:3.*mini|[4-9])/i,
];

const CODE_EXT_MAP: Record<string, string> = {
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

export const isLikelyVisionModel = (modelName: string | undefined | null): boolean => {
  if (!modelName) return false;
  return VISION_PATTERNS.some((re) => re.test(modelName));
};

export const isLikelyReasoningModel = (modelName: string | undefined | null): boolean => {
  if (!modelName) return false;
  return REASONING_PATTERNS.some((re) => re.test(modelName));
};

export const isLikelyImageGenModel = (modelName: string | undefined | null): boolean => {
  if (!modelName) return false;
  return isImageGenerationModel(modelName) || isNativeImageChatModel(modelName);
};

export const inferCodeFilename = (lang: string | undefined | null): string => {
  const key = String(lang || '').trim().toLowerCase();
  const ext = CODE_EXT_MAP[key];
  if (ext === 'Dockerfile') return 'Dockerfile';
  return `snippet.${ext || 'txt'}`;
};
