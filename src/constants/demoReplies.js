/**
 * 演示模式下的 AI 对话回复集合
 *
 * 分两层：
 * 1. TOPIC_REPLIES —— 按关键词匹配的主题回复（使用教程、提示词、代码、Markdown 演示等），
 *    让演示模式看起来"听得懂"常见问题；
 * 2. DEMO_REPLIES —— 未命中任何主题时的通用兜底回复，随机选取。
 *
 * 回复内容使用 Markdown 编写，可以顺带展示消息渲染能力（表格、代码块、列表等）。
 */

import { Code2, FileText, Globe, BookOpen } from 'lucide-react';
import { contentToText } from '../utils/attachments';

// === 主题回复：关键词命中即返回对应内容 ===
const TOPIC_REPLIES = [
  {
    // 交互式 HTML 预览示例（自动折叠为卡片，并在右侧安全沙箱小窗实时运行）
    keywords: ['交互网页', '网页预览', 'html', '番茄钟', '小组件', '小工具', '预览页面', '原型'],
    replies: [
      `已生成一个可交互的**专注番茄钟小组件**，完整代码已收起到下方卡片并将在右侧预览小窗中运行，对话框只保留简短说明：

\`\`\`html title="专注番茄钟小组件"
<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>专注番茄钟</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      background: #f5f4f0;
      color: #181816;
      font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif;
      padding: 20px;
    }
    .panel {
      width: 100%;
      max-width: 340px;
      background: #fcfcfb;
      border: 1px solid rgba(24,24,22,0.10);
      border-radius: 20px;
      padding: 24px;
      box-shadow: 0 8px 24px -10px rgba(24,24,22,0.12);
    }
    .modes { display: flex; gap: 6px; background: #efeee9; padding: 4px; border-radius: 12px; }
    .mode {
      flex: 1; border: 0; background: transparent; padding: 7px 0; border-radius: 9px;
      font-size: 13px; color: #63615b; cursor: pointer; font-weight: 500;
    }
    .mode.active { background: #fff; color: #181816; box-shadow: 0 1px 3px rgba(24,24,22,0.08); }
    .timer {
      font-size: 56px; font-weight: 600; text-align: center; margin: 28px 0 20px;
      font-variant-numeric: tabular-nums; letter-spacing: -0.02em;
    }
    .progress { height: 4px; background: #efeee9; border-radius: 99px; overflow: hidden; margin-bottom: 22px; }
    .bar { height: 100%; width: 0%; background: #2659b8; transition: width 0.3s ease; }
    .actions { display: flex; gap: 8px; }
    .btn {
      flex: 1; height: 40px; border-radius: 10px; border: 1px solid rgba(24,24,22,0.12);
      background: #fcfcfb; color: #181816; font-size: 14px; font-weight: 500; cursor: pointer;
    }
    .btn.primary { background: #1c1b19; color: #fcfcfb; border-color: #1c1b19; }
    .todo { margin-top: 20px; padding-top: 16px; border-top: 1px solid rgba(24,24,22,0.08); }
    .todo-form { display: flex; gap: 6px; margin-bottom: 10px; }
    .todo-form input {
      flex: 1; height: 34px; border: 1px solid rgba(24,24,22,0.12); border-radius: 8px;
      padding: 0 10px; font-size: 13px; background: #fff; color: #181816; outline: none;
    }
    .todo-list { list-style: none; margin: 0; padding: 0; display: grid; gap: 6px; }
    .todo-item {
      display: flex; align-items: center; gap: 8px; font-size: 13px; padding: 6px 8px;
      border-radius: 8px; background: #f5f4f0; cursor: pointer;
    }
    .todo-item.done { color: #87857e; text-decoration: line-through; }
  </style>
</head>
<body>
  <div class="panel">
    <div class="modes">
      <button class="mode active" data-min="25">专注 25m</button>
      <button class="mode" data-min="5">短休 5m</button>
      <button class="mode" data-min="15">长休 15m</button>
    </div>
    <div class="timer" id="display">25:00</div>
    <div class="progress"><div class="bar" id="bar"></div></div>
    <div class="actions">
      <button class="btn primary" id="toggle">开始</button>
      <button class="btn" id="reset">重置</button>
    </div>
    <div class="todo">
      <form class="todo-form" id="form">
        <input id="input" placeholder="添加一个专注任务…" />
        <button class="btn" style="flex:0 0 56px;height:34px" type="submit">添加</button>
      </form>
      <ul class="todo-list" id="list"></ul>
    </div>
  </div>
  <script>
    let total = 25 * 60, left = total, timer = null;
    const display = document.getElementById('display');
    const bar = document.getElementById('bar');
    const toggle = document.getElementById('toggle');
    function render() {
      const m = String(Math.floor(left / 60)).padStart(2, '0');
      const s = String(left % 60).padStart(2, '0');
      display.textContent = m + ':' + s;
      bar.style.width = (((total - left) / total) * 100) + '%';
    }
    function stop() { clearInterval(timer); timer = null; toggle.textContent = '开始'; }
    toggle.onclick = () => {
      if (timer) return stop();
      toggle.textContent = '暂停';
      timer = setInterval(() => {
        if (left <= 0) return stop();
        left--; render();
      }, 1000);
    };
    document.getElementById('reset').onclick = () => { stop(); left = total; render(); };
    document.querySelectorAll('.mode').forEach((btn) => {
      btn.onclick = () => {
        document.querySelectorAll('.mode').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        stop(); total = Number(btn.dataset.min) * 60; left = total; render();
      };
    });
    const list = document.getElementById('list');
    document.getElementById('form').onsubmit = (e) => {
      e.preventDefault();
      const input = document.getElementById('input');
      const val = input.value.trim();
      if (!val) return;
      const li = document.createElement('li');
      li.className = 'todo-item';
      li.textContent = val;
      li.onclick = () => li.classList.toggle('done');
      list.prepend(li);
      input.value = '';
    };
    render();
  </script>
</body>
</html>
\`\`\`

可以在右侧小窗直接切换**预览 / 源码**，也可以点击右上角复制或下载为 HTML 文件。`,
    ],
  },
  {
    // 结构化技术文档示例（4 反引号嵌套代码与流程图，右侧文档详情阅读）
    keywords: ['技术文档', '生成文档', '方案文档', '文档详情', '架构方案', '接入方案'],
    replies: [
      `已整理一份**多模型 AI 助手接入方案文档**，正文已收起到下方文档卡片，在右侧可按完整版式阅读或切换源码：

\`\`\`\`markdown title="多模型 AI 助手接入方案"
# 多模型 AI 助手接入方案

## 1. 目标

在统一的 ChatGPT 风格前端界面下，灵活接入多家主流大模型服务商，并保障密钥安全与对话可追溯。

## 2. 请求流转架构

\`\`\`mermaid
flowchart LR
  UI[React 对话前端] --> Router[ModelSelector / Profile]
  Router -->|直连模式| Direct[OpenAI / Anthropic / Ollama]
  Router -->|托管模式| Proxy[自托管代理 Server]
  Proxy --> Providers[各家大模型 API]
  UI --> Panel[右侧文档与代码预览小窗]
\`\`\`

## 3. 服务商接入对照

| 协议类型 | 典型接入方 | 密钥位置 | 适用场景 |
| --- | --- | --- | --- |
| OpenAI 兼容 | OpenAI、DeepSeek、OpenRouter、通义 | 服务端加密 / 本地加密 | 日常对话与聚合路由 |
| Anthropic 原生 | Claude 系列 | 服务端加密 / 本地加密 | 编程与长文写作 |
| Ollama 本地 | Qwen、Llama 等本地模型 | 无需密钥 | 内网隐私离线使用 |

## 4. 按请求路由示例

\`\`\`ts
await generateChatCompletion({
  model: 'claude-sonnet-4',
  profileId: 'anthropic-prod',
  think: true,
  messages,
}, onChunk, abortController.signal);
\`\`\`

## 5. 上线检查清单

- 配置独立的生产环境加密密钥与会话密钥
- 为不同模型设置合理的上下文预算（8K–128K）
- 使用 \`< 1/N >\` 回复版本对比关键提示词的输出质量
\`\`\`\`

点击卡片可随时重新展开右侧文档详情，也可一键下载为 Markdown 文件。`,
    ],
  },
  {
    // 使用教程
    keywords: ['教程', '怎么用', '如何使用', '使用方法', '上手', '指南', '帮助', 'help', '怎么开始'],
    replies: [
      `很高兴带你快速上手！这个应用的使用方式和 ChatGPT 基本一致：

## 快速开始

1. **发送消息**：在底部输入框输入内容，按 \`Enter\` 发送（\`Shift + Enter\` 换行）
2. **新建对话**：点击侧边栏顶部的"新对话"按钮
3. **切换历史会话**：所有会话都保存在浏览器本地（IndexedDB），点击侧边栏即可切换
4. **中断回复**：AI 输出过程中点击输入框右侧的停止按钮

## 进阶功能

| 功能 | 位置 | 说明 |
| --- | --- | --- |
| 切换模型 | 顶部模型选择器 | 演示模式 / Ollama / 自定义 API |
| 深色模式 | 顶栏月亮 / 太阳图标 | 手动切换，偏好保存在本地 |
| 重新生成 | 消息下方按钮 | 对最后一条回复不满意时使用 |
| 编辑重发 | 用户消息旁 | 修改已发送的问题并重新提问 |

当前是**演示模式**，接入 Ollama 或 OpenAI 兼容接口后即可获得真实 AI 回复。`,
      `好的，给你一份精简版使用说明：

- **对话**：底部输入框发消息，支持多轮上下文
- **会话管理**：左侧边栏可以新建、切换、删除会话，数据保存在浏览器本地
- **模型配置**：打开设置弹窗，可以配置 Ollama 地址或 OpenAI 兼容 API 密钥
- **主题与语言**：顶栏右侧可以切换深色/浅色主题和中英文

> 提示：演示模式下的回复是预设内容，配置真实后端后这里就会是真正的 AI 在回答了。`,
    ],
  },
  {
    // 提示词技巧
    keywords: ['提示词', 'prompt', '提问技巧', '怎么问', '怎么提问'],
    replies: [
      `写好提示词的核心是**把模糊的期望变成明确的要求**。分享几个实用模板：

## 通用结构

\`\`\`text
角色 + 任务 + 上下文 + 输出格式
\`\`\`

## 常用模板

**1. 角色扮演**
> 你是一位资深前端工程师，请帮我 Review 下面这段 React 代码，指出性能问题。

**2. 分步思考**
> 请一步一步分析：为什么这个 useEffect 会造成无限循环？

**3. 指定格式**
> 用表格对比 Vue 和 React 的差异，包含：学习曲线、生态、性能三个维度。

**4. 给出示例（Few-shot）**
> 参考这个风格帮我再写三条文案：「简约不简单，设计有态度」

## 小技巧

- 提供背景信息越具体，回答质量越高
- 复杂任务拆成多轮对话，逐步细化
- 对结果不满意时，直接说"更简洁一点"或"换个角度"`,
    ],
  },
  {
    // 功能 / 项目介绍
    keywords: ['功能', '能做什么', '会什么', '介绍一下', '这个项目', '技术栈', '架构'],
    replies: [
      `这是一个用 **React + Vite** 构建的 ChatGPT 风格聊天应用，主要功能：

## 核心功能

- **流式输出**：打字机效果，支持中断和续写
- **多会话管理**：会话持久化到 IndexedDB，刷新不丢失
- **思考过程展示**：兼容 \`reasoning_content\` 和 \`<think>\` 标签
- **深色 / 浅色主题**、中英文国际化
- **Markdown 渲染**：代码高亮、表格、列表全支持

## 多 Provider 架构

| Provider | 说明 |
| --- | --- |
| Demo | 前端演示模式（当前） |
| Ollama | 本地大模型 |
| Custom | 任意 OpenAI 兼容 API |
| Backend | 自建后端服务 |

想体验真实 AI？打开设置弹窗配置一个 Provider 即可。`,
    ],
  },
  {
    // 自我介绍 / 打招呼
    keywords: ['你是谁', '你好', '您好', 'hello', 'hi', '在吗', '你叫什么'],
    replies: [
      `你好！我是这个演示项目里的 AI 助手。

目前运行在**演示模式**下——我的回复是预设内容，不是真实的模型推理。不过界面上你看到的一切（流式打字、会话管理、Markdown 渲染、主题切换）都是真实实现的功能。

你可以试着问我：
- "这个项目怎么使用？"
- "给我一些提示词技巧"
- "写一个 React 组件示例"
- "用表格演示一下 Markdown"`,
      `嗨，很高兴见到你！我是演示模式下的虚拟助手。

虽然我不能真正"思考"，但我认识不少关键词——问我**使用教程**、**提示词**、**代码示例**或者**项目功能**，我都能给出像样的回答。配置真实后端后，这里就会换成真正的 AI 了。`,
    ],
  },
  {
    // Markdown 渲染演示
    keywords: ['markdown', '表格', '格式', '渲染', '列表', '演示一下'],
    replies: [
      `# Markdown 渲染能力演示

没问题，这条消息把常见 Markdown 语法过了一遍。

## 标题与强调

支持 **加粗**、*斜体*、~~删除线~~ 和 \`行内代码\`。

### 三级标题
#### 四级标题
##### 五级标题
###### 六级标题

## 链接

前往 [项目仓库](https://github.com) 查看源码。

## 表格

| 语法 | 效果 | 常用度 |
| --- | --- | --- |
| \`**bold**\` | **加粗** | 常用 |
| \`> quote\` | 引用块 | 一般 |
| \`\` \`code\` \`\` | 行内代码 | 常用 |

## 列表

1. 有序列表第一项
2. 第二项
   - 嵌套无序列表
   - 支持多级缩进

## 引用与代码块

> 这是一个引用块，适合放提示信息。

\`\`\`css
.chat-message {
  border-radius: 12px;
  padding: 12px 16px;
}
\`\`\`

---

## Mermaid 流程图

\`\`\`mermaid
flowchart LR
  A[用户输入] --> B{有附件?}
  B -- 是 --> C[组装 vision content]
  B -- 否 --> D[纯文本消息]
  C --> E[流式请求模型]
  D --> E
  E --> F[Markdown 渲染]
\`\`\`

## 数学公式

行内公式 $E = mc^2$，块级公式：

$$
\\int_{-\\infty}^{\\infty} e^{-x^2} \\, dx = \\sqrt{\\pi}
$$

以上全部由消息组件实时渲染完成`,
    ],
  },
  {
    // 代码能力演示
    keywords: ['代码', '编程', '写一个', '写个', '函数', '组件', 'react', 'python', 'js', 'javascript', '算法'],
    replies: [
      `好的！这里是一个简洁的 React 计数器组件示例：

\`\`\`jsx
import { useState, useCallback } from 'react';

function Counter({ initial = 0, step = 1 }) {
  const [count, setCount] = useState(initial);

  const increment = useCallback(() => setCount((c) => c + step), [step]);
  const decrement = useCallback(() => setCount((c) => c - step), [step]);

  return (
    <div className="counter">
      <button onClick={decrement}>-</button>
      <span>{count}</span>
      <button onClick={increment}>+</button>
    </div>
  );
}

export default Counter;
\`\`\`

**要点说明：**

1. \`useState\` 用函数式更新 \`(c) => c + step\`，避免闭包捕获旧值
2. \`useCallback\` 缓存回调，配合 \`React.memo\` 的子组件可减少重渲染
3. 通过 props 暴露 \`initial\` 和 \`step\`，提高组件复用性

> 演示模式下代码是预设示例。接入真实模型后，可以按你的具体需求生成代码。`,
      `来一个经典算法演示——用 JavaScript 实现防抖（debounce）：

\`\`\`javascript
function debounce(fn, delay = 300) {
  let timer = null;
  return function (...args) {
    clearTimeout(timer);
    timer = setTimeout(() => fn.apply(this, args), delay);
  };
}

// 使用示例：搜索框输入停止 500ms 后才发请求
const handleSearch = debounce((keyword) => {
  console.log('搜索:', keyword);
}, 500);
\`\`\`

**防抖 vs 节流：**

| | 防抖 debounce | 节流 throttle |
| --- | --- | --- |
| 行为 | 停止触发后才执行 | 固定间隔执行一次 |
| 场景 | 搜索联想、窗口 resize | 滚动加载、按钮防连点 |`,
    ],
  },
  {
    // 写作演示
    keywords: ['写一首', '写首', '诗', '文案', '故事', '写作', '标题', '起个名'],
    replies: [
      `好的，即兴来一首关于写代码的小诗：

> **《深夜编译》**
>
> 屏幕微光映夜色，  
> 指尖敲落千行诗。  
> 一杯咖啡陪断点，  
> Bug 修尽天欲晓时。

写作类任务是大语言模型的强项——文案、诗歌、故事、标题优化都不在话下。演示模式只能给你这首预设的小诗，接入真实模型后可以按任意主题、风格、字数要求创作。`,
    ],
  },
  {
    // 设置 / 主题 / 模型
    keywords: ['设置', '主题', '深色', '暗色', '夜间', '切换模型', '配置', 'ollama', 'api'],
    replies: [
      `关于设置与配置：

## 主题切换

点顶栏右侧的月亮 / 太阳图标即可在深色 / 浅色之间切换，偏好会保存在本地。

## 接入真实模型

1. **Ollama（本地）**：在设置中填入 Ollama 服务地址（默认 \`http://localhost:11434\`），选择已下载的模型
2. **OpenAI 兼容 API**：填入 Base URL 和 API Key，支持 OpenAI、DeepSeek、Moonshot 等任何兼容接口
3. 配置完成后可以点击**测试连接**验证可用性

配置好后在顶部模型选择器切换，即可告别演示模式，获得真实 AI 回复。`,
    ],
  },
];

// === 通用兜底回复（未命中主题时随机选取）===
const DEMO_REPLIES = [
  '您好！我是演示模式下的 AI 助手。目前项目运行在本地，消息会保存到浏览器的 IndexedDB 中，刷新页面后仍可查看历史记录。',
  '这是一个前端演示项目，支持多会话管理、深色/浅色主题切换以及流式打字效果。如需接入真实模型，配置后端服务即可。',
  '当然，我很乐意帮您解答！不过当前处于演示模式，所有回复均为预设内容。接入 Ollama 或 OpenAI 兼容接口后即可获得真实响应。\n\n你可以试试问我：**"这个项目怎么使用？"** 或 **"写一个 React 组件"**，我准备了更详细的回答。',
  '感谢您的提问。演示模式下我无法真正理解您的输入，但项目的所有 UI 交互——包括消息流式输出、会话切换、历史记录——均已完整实现。',
  '明白了！这个功能在接入真实后端后可以正常使用。目前您看到的流式打字效果是前端模拟的，速度和节奏与真实模型输出基本一致。',
  '欢迎使用 React Chat GPT 演示项目！试着问我 **"使用教程"**、**"提示词技巧"** 或 **"演示一下 Markdown"**，可以看到更丰富的回复效果。',
  '这是个好问题！可惜演示模式下我只能给出预设回复，不过你可以在设置中配置 Ollama 或任意 OpenAI 兼容 API，之后我就能真正回答你了。',
  '收到！虽然我现在只是"照本宣科"的演示助手，但这个界面支持完整的 Markdown 渲染——问我 **"写一段代码"** 试试看代码高亮效果？',
  '嗯，让我想想……好吧，演示模式下我确实想不出来，但我可以告诉你：这个项目支持多会话、流式输出、思考过程展示和主题切换，欢迎逐一体验。',
  '感谢你的耐心！如果想看更"聪明"的回复，可以问我这几个话题：**使用教程**、**提示词**、**项目功能**、**代码示例**——这些我都有备而来。',
];

/**
 * 根据最后一条用户消息生成演示回复：
 * 优先按关键词匹配主题回复，未命中则从通用池随机选取
 * @param {Array} messages - 消息数组
 * @returns {string} 演示回复
 */
// ──────────────────────────────────────────────
// 关键词加权匹配：不再"首个命中即返回"，而是给所有主题打分取最高，
// 模拟对句子内容的大致理解。
//
// 评分规则（可解释、无外部依赖）：
// - 每命中一个关键词得基础分 1，另按关键词长度加分（长词更具体，权重更高，
//   如命中「使用方法」应比只命中「用」更能代表句子意图）；
// - 同一主题命中多个不同关键词有覆盖加成（命中面广 ≈ 主题相关性强）；
// - 全部主题得分为 0 时才落入通用兜底回复。
// ──────────────────────────────────────────────

/** 计算一段文本对某主题的匹配得分 */
const scoreTopic = (text, topic) => {
  let score = 0;
  let hits = 0;
  for (const kw of topic.keywords) {
    if (text.includes(kw.toLowerCase())) {
      hits += 1;
      score += 1 + kw.length * 0.5;
    }
  }
  // 覆盖加成：命中 2 个词 +1 分，3 个词 +2 分……
  if (hits > 1) score += hits - 1;
  return score;
};

/**
 * 在所有主题里选出与文本最匹配的一个（导出供单测使用）。
 * @returns {{ topic: object, score: number } | null} 无任何命中时返回 null
 */
export const matchTopic = (rawText) => {
  const text = (rawText || '').toLowerCase();
  let best = null;
  for (const topic of TOPIC_REPLIES) {
    const score = scoreTopic(text, topic);
    if (score > 0 && (!best || score > best.score)) {
      best = { topic, score };
    }
  }
  return best;
};

export const buildDemoReply = (messages = []) => {
  const lastUserMessage =
    [...messages].reverse().find((m) => m.role === 'user')?.content || '';
  // content 可能是 vision 数组（带图片的消息），只取其中的文本部分做关键词匹配
  const text = contentToText(lastUserMessage);

  const best = matchTopic(text);
  if (best) {
    const idx = Math.floor(Math.random() * best.topic.replies.length);
    return best.topic.replies[idx];
  }

  const turn = messages.filter((m) => m.role === 'user').length;
  // 基于对话轮次和随机数混合，实现更随机的效果
  const seed = (turn * 73 + Date.now()) % DEMO_REPLIES.length;
  return DEMO_REPLIES[seed];
};

/**
 * 空会话欢迎页的默认提示词卡片（点击直接发送，均能命中主题回复）
 */
export const DEMO_PROMPTS = [
  { icon: Globe, title: '网页预览', prompt: '生成一个可交互的番茄钟小组件，用来演示右侧 HTML 预览小窗' },
  { icon: FileText, title: '技术文档', prompt: '帮我生成一份多模型 AI 助手接入方案的技术文档' },
  { icon: Code2, title: '代码示例', prompt: '写一个 React 计数器组件' },
  { icon: BookOpen, title: 'Markdown', prompt: '用表格和代码块演示一下 Markdown 渲染' },
];

export const DEMO_ERROR_PROMPT = '模拟异常提示，演示额度不足、断网、限流等状态卡片';
