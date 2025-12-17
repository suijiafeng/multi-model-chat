import React, { useState } from 'react';
import { message as antdMessage } from 'antd';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import rehypeHighlightLite from './markdown/rehypeHighlightLite';
import MermaidBlock from './markdown/MermaidBlock';
import { ChevronDown, Copy, Check, WrapText } from 'lucide-react';
import { useTheme } from '../contexts/ThemeContext';
import { useLanguage } from '../hooks';
import { copyText } from '../utils/clipboard';
import 'katex/dist/katex.min.css';
import 'highlight.js/styles/github-dark.css';

const remarkMarkLastParagraph = () => (tree) => {
  const paragraphs = [];
  const visitNode = (node) => {
    if (!node) return;
    if (node.type === 'paragraph') paragraphs.push(node);
    if (Array.isArray(node.children)) node.children.forEach(visitNode);
  };
  visitNode(tree);
  const lastParagraph = paragraphs[paragraphs.length - 1];
  if (lastParagraph) {
    lastParagraph.data = {
      ...lastParagraph.data,
      hProperties: {
        ...lastParagraph.data?.hProperties,
        'data-last-paragraph': 'true',
      },
    };
  }
};

// 长代码块默认折叠的行数阈值
const CODE_COLLAPSE_LINES = 30;

// 带复制与软换行切换的代码块组件；超长代码默认折叠带柔和渐变遮罩
const CodeBlock = React.memo(({ lang, codeText, children }) => {
  const { isDark } = useTheme();
  const { t } = useLanguage();
  const [copied, setCopied] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [wrapped, setWrapped] = useState(false);

  const surface = isDark
    ? 'bg-[#141412] text-[#e5e4df] border-[rgba(244,243,239,0.08)]'
    : 'bg-[#f6f5f0] text-[#2c2b28] border-[rgba(24,24,22,0.08)]';
  const chrome = isDark
    ? 'bg-[#22221f] text-[#a3a19a] border-[rgba(244,243,239,0.06)]'
    : 'bg-[#eae8e2] text-[#63615b] border-[rgba(24,24,22,0.06)]';
  const chromeBtn = isDark ? 'hover:text-[#f4f3ef]' : 'hover:text-[#181816]';

  const lineCount = codeText.split('\n').length;
  const collapsible = lineCount > CODE_COLLAPSE_LINES;
  const collapsed = collapsible && !expanded;

  const handleCopy = async () => {
    const ok = await copyText(codeText);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } else {
      antdMessage.error(t('copyFailed'));
    }
  };

  return (
    <div className={`my-4 min-w-0 max-w-full overflow-hidden rounded-xl border font-mono text-sm ${surface}`}>
      <div className={`flex items-center justify-between px-3.5 py-2 text-xs select-none ${chrome}`}>
        <span className="font-medium tracking-normal">{lang || 'text'}</span>
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => setWrapped((v) => !v)}
            className={`inline-flex items-center gap-1 transition-colors duration-150 ease-out ${chromeBtn}`}
          >
            <WrapText size={13} strokeWidth={1.6} />
            <span>{wrapped ? t('codeNoWrap') : t('codeWrap')}</span>
          </button>
          <button
            type="button"
            onClick={handleCopy}
            className={`inline-flex items-center gap-1 transition-colors duration-150 ease-out ${chromeBtn}`}
          >
            {copied ? <Check size={13} strokeWidth={1.6} /> : <Copy size={13} strokeWidth={1.6} />}
            <span>{copied ? t('codeCopied') : t('copy')}</span>
          </button>
        </div>
      </div>
      <div
        className={`relative min-w-0 overflow-x-auto p-4 leading-6 ${
          collapsed ? 'max-h-[26rem] overflow-y-hidden' : ''
        }`}
      >
        <pre
          className={`!m-0 !bg-transparent !p-0 ${
            wrapped ? 'w-full whitespace-pre-wrap break-words' : 'w-max min-w-full whitespace-pre'
          }`}
        >
          {children}
        </pre>
        {collapsed && (
          <div
            className={`pointer-events-none absolute inset-x-0 bottom-0 h-12 bg-gradient-to-t ${
              isDark ? 'from-[#141412] to-transparent' : 'from-[#f6f5f0] to-transparent'
            }`}
          />
        )}
      </div>
      {collapsible && (
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className={`flex w-full items-center justify-center gap-1 border-t px-3 py-1.5 text-xs transition-colors duration-150 ease-out select-none tabular-nums ${chrome} ${chromeBtn}`}
        >
          {collapsed ? t('codeExpand', { n: lineCount }) : t('codeCollapse')}
          <ChevronDown
            size={14}
            strokeWidth={1.6}
            className={`transition-transform duration-150 ease-out ${collapsed ? '' : 'rotate-180'}`}
          />
        </button>
      )}
    </div>
  );
});

CodeBlock.displayName = 'CodeBlock';

// 从 React 元素树中提取纯文本（供复制按钮使用）
function extractText(node) {
  if (node == null) return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(extractText).join('');
  if (node.props?.children) return extractText(node.props.children);
  return '';
}

const buildPre = (isTyping) =>
  function Pre({ children }) {
    const codeEl = Array.isArray(children) ? children[0] : children;
    const className = codeEl?.props?.className || '';
    const lang = /language-([^\s]+)/.exec(className)?.[1] || '';
    if (lang === 'mermaid') {
      return <MermaidBlock code={extractText(codeEl)} isTyping={isTyping} />;
    }
    return (
      <CodeBlock lang={lang} codeText={extractText(codeEl)}>
        {children}
      </CodeBlock>
    );
  };

const line = 'border-[rgba(24,24,22,0.10)] dark:border-[rgba(244,243,239,0.11)]';
const lineStrong = 'border-[rgba(24,24,22,0.28)] dark:border-[rgba(244,243,239,0.28)]';
const wash = 'bg-[#efeee9] dark:bg-[#2a2a27]';
const washSoft = 'bg-[#efeee9] dark:bg-[#252522]';
const washHover = 'hover:bg-[#f5f4ef] dark:hover:bg-[#242421]';

const components = {
  // 行内代码（块级代码由上面的 `pre` 处理，保留 hljs 高亮类名）
  code({ className, children, ...props }) {
    if (className?.includes('language-') || className?.includes('hljs')) {
      return (
        <code className={`${className} block`} {...props}>
          {children}
        </code>
      );
    }
    return (
      <code className={`rounded-md px-1.5 py-0.5 font-mono text-[0.9em] text-inherit ${wash}`}>
        {children}
      </code>
    );
  },
  a({ href, children }) {
    return (
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        className="text-[#2659b8] dark:text-[#8ab4f8] hover:underline underline-offset-2 break-words"
      >
        {children}
      </a>
    );
  },
  h1: ({ children }) => (
    <h1 className={`mt-5 mb-3 border-b pb-2 text-2xl font-semibold leading-snug tracking-normal text-inherit ${line}`}>
      {children}
    </h1>
  ),
  h2: ({ children }) => (
    <h2 className={`mt-5 mb-3 border-b pb-2 text-xl font-semibold leading-snug tracking-normal text-inherit ${line}`}>
      {children}
    </h2>
  ),
  h3: ({ children }) => <h3 className="text-lg font-semibold leading-snug tracking-normal mt-4 mb-2 text-inherit">{children}</h3>,
  h4: ({ children }) => <h4 className="text-base font-semibold mt-3 mb-2 text-inherit">{children}</h4>,
  h5: ({ children }) => <h5 className="text-sm font-semibold tracking-normal mt-3 mb-2 text-inherit">{children}</h5>,
  h6: ({ children }) => (
    <h6 className="text-sm font-semibold tracking-normal mt-3 mb-2 text-[#63615b] dark:text-[#a3a19a]">
      {children}
    </h6>
  ),
  p: ({ children, node }) => {
    const showCursor = node?.properties?.['data-last-paragraph'] === 'true';
    return (
      <p className="leading-7 my-2">
        {children}
        {showCursor && <span className="typing-cursor" aria-hidden="true" />}
      </p>
    );
  },
  hr: () => <hr className={`my-6 border-t ${line}`} />,
  blockquote: ({ children }) => (
    <blockquote className={`my-3 border-l pl-3.5 leading-7 text-inherit ${lineStrong}`}>
      {children}
    </blockquote>
  ),
  ul: ({ children }) => (
    <ul className="my-2 list-disc space-y-1 pl-6 marker:text-[#87857e] dark:marker:text-[#7d7b74]">{children}</ul>
  ),
  ol: ({ children }) => (
    <ol className="my-2 list-decimal space-y-1 pl-6 marker:text-[#87857e] dark:marker:text-[#7d7b74]">{children}</ol>
  ),
  li: ({ children }) => <li className="pl-1 leading-7">{children}</li>,
  table: ({ children }) => (
    <div className={`my-4 min-w-0 max-w-full overflow-x-auto rounded-xl border ${line}`}>
      <table className="w-full border-collapse text-left">{children}</table>
    </div>
  ),
  thead: ({ children }) => <thead className={washSoft}>{children}</thead>,
  tr: ({ children }) => (
    <tr className={`border-b last:border-b-0 ${line} ${washHover}`}>
      {children}
    </tr>
  ),
  th: ({ children }) => (
    <th className={`border-r px-4 py-2 text-sm font-semibold last:border-r-0 ${line}`}>
      {children}
    </th>
  ),
  td: ({ children }) => (
    <td className={`border-r px-4 py-2 align-top text-sm last:border-r-0 ${line}`}>
      {children}
    </td>
  ),
  strong: ({ children }) => <strong className="font-semibold text-inherit">{children}</strong>,
  em: ({ children }) => <em className="italic text-inherit">{children}</em>,
  del: ({ children }) => <del className="opacity-60">{children}</del>,
  img: ({ src, alt }) => (
    <img
      src={src}
      alt={alt}
      className={`my-2 max-w-full rounded-xl border ${line}`}
      loading="lazy"
    />
  ),
};

// typing / static 两套组件映射，模块级只创建一次，保证引用稳定
const componentsTyping = { ...components, pre: buildPre(true) };
const componentsStatic = { ...components, pre: buildPre(false) };

// 空内容守卫在 MarkdownRenderer 里，这里只负责渲染
const MarkdownContent = ({ content, isTyping }) => {
  const remarkPlugins = isTyping
    ? [remarkGfm, remarkMath, remarkMarkLastParagraph]
    : [remarkGfm, remarkMath];

  return (
    <div
      className="markdown-body min-w-0 max-w-full break-words text-inherit leading-7"
    >
      <ReactMarkdown
        remarkPlugins={remarkPlugins}
        rehypePlugins={[rehypeKatex, rehypeHighlightLite]}
        components={isTyping ? componentsTyping : componentsStatic}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
};

export default React.memo(MarkdownContent);
