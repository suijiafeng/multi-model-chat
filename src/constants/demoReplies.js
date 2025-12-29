// 零配置体验模式下的精简本地回复（无真实 API Key 时使用）。
import { BookOpen, Code2 } from 'lucide-react';
import { contentToText } from '../utils/attachments';

const MARKDOWN_SAMPLE = `当前为**免登录体验模式**，以下为本地预设的排版与代码渲染示例：

\`\`\`javascript
function debounce(fn, delay = 300) {
  let timer = null;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), delay);
  };
}
\`\`\`

| 能力 | 说明 |
| --- | --- |
| 流式输出 | 支持思考过程折叠、中断保留与续写 |
| 渲染 | Markdown、代码高亮、KaTeX 公式与 Mermaid |
| 模型接入 | 打开右上角「设置」配置 OpenAI 兼容、Anthropic 或 Ollama |`;

const FALLBACK_REPLY =
  '当前处于 Loftroom **免登录体验模式**，此回复为本地预设文本。\n\n如需真实对话，请在**设置**中填写模型 API 地址、密钥与模型名；需要跨设备保存记录时，请登录自托管账号。';

export const buildDemoReply = (messages = []) => {
  const lastUserMessage =
    [...messages].reverse().find((m) => m.role === 'user')?.content || '';
  const text = contentToText(lastUserMessage).toLowerCase();
  if (/markdown|代码|表格|演示|示例|code|demo/.test(text)) {
    return MARKDOWN_SAMPLE;
  }
  return FALLBACK_REPLY;
};

export const DEMO_PROMPTS = [
  { icon: BookOpen, title: '排版示例', prompt: '演示一下 Markdown 和表格渲染' },
  { icon: Code2, title: '代码示例', prompt: '给一个 JavaScript 代码示例' },
];
