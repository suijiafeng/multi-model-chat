import React, { useState, useMemo, useRef, isValidElement, type ReactNode } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import { visit } from 'unist-util-visit';
import type { Root } from 'mdast';
import type { Element } from 'hast';
import type { PluggableList } from 'unified';
import rehypeHighlightLite from './markdown/rehypeHighlightLite';
import MermaidBlock from './markdown/MermaidBlock';
import CodeActionsMenu from './markdown/CodeActionsMenu';
import {
  ChevronDown,
  Copy,
  Check,
  WrapText,
  Download,
  PanelRightOpen,
  FileCode2,
  FileText,
  Globe,
  Shapes,
  Loader2,
  type LucideIcon,
} from 'lucide-react';
import { useTheme } from '../contexts/ThemeContext';
import { useArtifactContext } from '../contexts/ArtifactContext';
import { useLanguage } from '../hooks';
import { useCopyFeedback } from '../hooks/useCopyFeedback';
import { downloadBlob } from '../utils/download';
import {
  getArtifactKind,
  shouldCollapseAsArtifact,
  inferArtifactTitle,
  buildArtifactId,
  resolveArtifactFilename,
} from '../utils/artifacts';
import { isRecord } from '../types';
import 'katex/dist/katex.min.css';
import 'highlight.js/styles/github-dark.css';

const TAIL_BLOCK_TYPES = new Set(['paragraph', 'heading', 'code', 'table']);

const createRemarkCodeMeta = (offset = 0) => () => (tree: Root) => {
  let idx = offset;
  visit(tree, 'code', (node) => {
    const data = (node.data ?? {}) as { hProperties?: Record<string, unknown> };
    node.data = {
      ...data,
      hProperties: {
        ...(data.hProperties ?? {}),
        ...(node.meta ? { 'data-meta': node.meta } : {}),
        'data-block-index': String(idx++),
      },
    };
  });
};

const remarkMarkLastBlock = () => (tree: Root) => {
  let node: Root | Root['children'][number] = tree;
  while ('children' in node && Array.isArray(node.children) && node.children.length > 0) {
    node = node.children[node.children.length - 1];
    if (TAIL_BLOCK_TYPES.has(node.type)) break;
  }
  if (node !== tree) {
    const data = (node.data ?? {}) as { hProperties?: Record<string, unknown> };
    node.data = {
      ...data,
      hProperties: {
        ...(data.hProperties ?? {}),
        'data-typing-tail': 'true',
      },
    };
  }
};

const isTypingTailNode = (node: Element | undefined): boolean =>
  node?.properties?.['data-typing-tail'] === 'true';

const CODE_COLLAPSE_LINES = 30;
const PROSE_COPY_LANG_RE = /^(?:text|txt|plain|plaintext|markdown|md|prompt|email|copy)$/i;
const isProseCopyBlock = (lang: string): boolean => !lang || PROSE_COPY_LANG_RE.test(lang.trim());

const ARTIFACT_ICON_BY_KIND: Record<string, LucideIcon> = {
  html: Globe,
  svg: Shapes,
  markdown: FileText,
  code: FileCode2,
};

const ARTIFACT_BADGE_BY_KIND: Record<string, string> = {
  html: 'HTML',
  svg: 'SVG',
  markdown: 'DOC',
};

const triggerCodeDownload = (codeText: string, lang: string, meta = '') => {
  downloadBlob(
    new Blob([codeText], { type: 'text/plain;charset=utf-8' }),
    resolveArtifactFilename(lang, meta)
  );
};

interface ArtifactCardProps {
  lang: string;
  codeText: string;
  meta: string;
  blockIndex: number;
  isTypingTail?: boolean;
}

const ArtifactCard = React.memo(({ lang, codeText, meta, blockIndex, isTypingTail = false }: ArtifactCardProps) => {
  const { isDark, classes } = useTheme();
  const { t } = useLanguage();
  const { activeArtifactId, openArtifact, messageId } = useArtifactContext();
  const { copied, copy } = useCopyFeedback();

  const kind = getArtifactKind(lang);
  const title = inferArtifactTitle({ lang, code: codeText, meta });
  const lineCount = codeText ? codeText.replace(/\n$/, '').split('\n').length : 0;
  const artifactId = buildArtifactId(messageId, blockIndex);
  const isActive = Boolean(openArtifact && activeArtifactId === artifactId);
  const Icon = ARTIFACT_ICON_BY_KIND[kind] || FileCode2;
  const badge = ARTIFACT_BADGE_BY_KIND[kind] || (lang ? lang.toUpperCase() : 'CODE');

  const handleOpen = () => {
    openArtifact?.({
      id: artifactId,
      messageId,
      blockIndex,
      lang,
      kind,
      meta,
      code: codeText,
      lineCount,
      title,
      isComplete: !isTypingTail,
      collapsed: true,
    });
  };

  const handleCopy = () => void copy(codeText);

  const actionBtn = `relative inline-flex h-10 w-10 sm:h-8 sm:w-8 items-center justify-center rounded-lg transition-[color,background-color,opacity] duration-150 max-sm:[&>svg]:size-4 ${classes.buttonText} ${classes.buttonHover} ${classes.focusRing}`;
  const revealOnHover = '[@media(hover:hover)]:sm:opacity-0 group-hover/art:opacity-100 focus-visible:opacity-100';

  return (
    <div
      className={`group/art relative my-3 flex items-center gap-2 sm:gap-3 rounded-[10px] border px-3 sm:px-3.5 py-2.5 transition-colors duration-150 ease-out ${
        isActive
          ? `border-[var(--accent)] ${classes.accentSoft}`
          : isDark
            ? 'border-[rgba(243,239,231,0.12)] bg-[#22201d] hover:bg-[#282622] hover:border-[rgba(243,239,231,0.20)]'
            : 'border-[rgba(31,29,26,0.11)] bg-[#efeae1] hover:bg-[#e9e3d8] hover:border-[rgba(31,29,26,0.18)]'
      }`}
    >
      <button
        type="button"
        onClick={handleOpen}
        aria-label={`${t('artifactOpenDetail')}: ${title}`}
        className={`flex min-h-10 min-w-0 flex-1 items-center gap-2 sm:gap-3 rounded-lg text-left before:absolute before:inset-0 ${classes.focusRing}`}
      >
        <span
          className={`shrink-0 ${isActive ? classes.accentText : classes.mutedText}`}
          aria-hidden="true"
        >
          {isTypingTail ? (
            <Loader2 size={17} strokeWidth={1.7} className="animate-spin" />
          ) : (
            <Icon size={17} strokeWidth={1.6} />
          )}
        </span>
        <span className="relative min-w-0 flex-1">
          <span className={`block truncate text-sm font-medium leading-5 ${classes.text}`}>
            {title}
          </span>
          <span className={`mt-0.5 flex items-center gap-1.5 text-xs tabular-nums whitespace-nowrap overflow-hidden ${classes.mutedText}`}>
            <span className="font-mono shrink-0">{badge}</span>
            <span aria-hidden="true" className="shrink-0">·</span>
            <span className="truncate">{isTypingTail ? t('artifactGenerating') : t('artifactLines', { n: lineCount })}</span>
          </span>
        </span>
      </button>

      <div className="flex items-center gap-0.5 shrink-0">
        <button
          type="button"
          onClick={() => triggerCodeDownload(codeText, lang, meta)}
          title={t('download')}
          aria-label={t('download')}
          className={`${actionBtn} ${isActive ? '' : revealOnHover}`}
        >
          <Download size={14} strokeWidth={1.6} />
        </button>
        <button
          type="button"
          onClick={() => void handleCopy()}
          title={copied ? t('codeCopied') : t('copy')}
          aria-label={copied ? t('codeCopied') : t('copy')}
          className={`${actionBtn} ${isActive || copied ? '' : revealOnHover}`}
        >
          {copied ? <Check size={14} strokeWidth={1.6} /> : <Copy size={14} strokeWidth={1.6} />}
        </button>
        <span
          className={`pointer-events-none inline-flex h-10 w-10 sm:h-8 sm:w-8 items-center justify-center rounded-[8px] ${
            isActive ? classes.accentText : classes.mutedText
          }`}
          aria-hidden="true"
        >
          <PanelRightOpen size={15} strokeWidth={1.6} />
        </span>
      </div>
    </div>
  );
});

ArtifactCard.displayName = 'ArtifactCard';

interface CodeBlockProps {
  lang: string;
  codeText: string;
  meta?: string;
  blockIndex?: number;
  isTypingTail?: boolean;
  children: ReactNode;
}

const CodeBlock = React.memo(({ lang, codeText, meta = '', blockIndex = 0, isTypingTail = false, children }: CodeBlockProps) => {
  const { isDark, classes } = useTheme();
  const { t } = useLanguage();
  const { openArtifact, messageId } = useArtifactContext();
  const { copied, copy } = useCopyFeedback();
  const [expanded, setExpanded] = useState(false);
  const [wrapped, setWrapped] = useState(() => isProseCopyBlock(lang));

  const surface = isDark
    ? 'bg-[#22201d] text-[#e3dfd6] border-[rgba(243,239,231,0.10)]'
    : 'bg-[#efeae1] text-[#2e2b27] border-[rgba(31,29,26,0.10)]';
  const chrome = isDark
    ? 'bg-[#1c1a18] text-[#aba59a] border-[rgba(243,239,231,0.07)]'
    : 'bg-[#e5dfd3] text-[#59544c] border-[rgba(31,29,26,0.08)]';
  const chromeBtn = classes.hoverText;
  const toolBtn = `h-10 min-w-10 sm:h-8 sm:min-w-6 items-center justify-center gap-1 rounded-lg px-1 transition-colors duration-150 ease-out max-sm:[&>svg]:size-4 ${classes.buttonHover} ${classes.focusRing}`;

  const lineCount = codeText.split('\n').length;
  const collapsible = lineCount > CODE_COLLAPSE_LINES;
  const collapsed = collapsible && !expanded;

  const handleCopy = () => void copy(codeText);

  const handleDownload = () => triggerCodeDownload(codeText, lang, meta);
  const toggleWrap = () => setWrapped((v) => !v);

  const handleOpenPanel = () => {
    const kind = getArtifactKind(lang);
    openArtifact?.({
      id: buildArtifactId(messageId, blockIndex),
      messageId,
      blockIndex,
      lang,
      kind,
      meta,
      code: codeText,
      lineCount,
      title: inferArtifactTitle({ lang, code: codeText, meta }),
      isComplete: !isTypingTail,
      collapsed: false,
    });
  };

  return (
    <div className={`my-4 min-w-0 max-w-full rounded-[10px] border font-mono text-code ${surface}`}>
      <div className={`sticky top-0 z-[2] flex items-center justify-between gap-2 rounded-t-[10px] border-b pl-3.5 pr-1.5 sm:pr-2.5 py-0.5 text-xs select-none ${chrome}`}>
        <span className="min-w-0 truncate font-medium tracking-normal" title={lang || 'text'}>{lang || 'text'}</span>
        <div className="flex shrink-0 items-center gap-0.5 sm:gap-1 whitespace-nowrap">
          {openArtifact && (
            <button
              type="button"
              onClick={handleOpenPanel}
              title={t('artifactOpenInPanel')}
              aria-label={t('artifactOpenInPanel')}
              className={`inline-flex ${toolBtn}`}
            >
              <PanelRightOpen size={13} strokeWidth={1.6} />
            </button>
          )}
          <button
            type="button"
            onClick={toggleWrap}
            aria-pressed={wrapped}
            title={wrapped ? t('codeNoWrap') : t('codeWrap')}
            aria-label={wrapped ? t('codeNoWrap') : t('codeWrap')}
            className={`hidden sm:inline-flex ${toolBtn}`}
          >
            <WrapText size={13} strokeWidth={1.6} />
          </button>
          <button
            type="button"
            onClick={handleDownload}
            title={t('download')}
            aria-label={t('download')}
            className={`hidden sm:inline-flex ${toolBtn}`}
          >
            <Download size={13} strokeWidth={1.6} />
          </button>
          <button
            type="button"
            onClick={() => void handleCopy()}
            title={copied ? t('codeCopied') : t('copy')}
            aria-label={copied ? t('codeCopied') : t('copy')}
            className={`inline-flex ${toolBtn}`}
          >
            {copied ? <Check size={13} strokeWidth={1.6} /> : <Copy size={13} strokeWidth={1.6} />}
            <span className="hidden sm:inline">{copied ? t('codeCopied') : t('copy')}</span>
          </button>
          <div className="sm:hidden">
            <CodeActionsMenu onDownload={handleDownload} onToggleWrap={toggleWrap} wrapped={wrapped} />
          </div>
        </div>
      </div>
      <div
        className={`relative min-w-0 overflow-x-auto p-4 leading-6 ${
          collapsed ? 'max-h-[26rem] overflow-y-hidden' : 'rounded-b-[10px]'
        }`}
      >
        <pre
          className={`!m-0 !bg-transparent !p-0 ${
            wrapped ? 'w-full whitespace-pre-wrap break-words' : 'w-max min-w-full whitespace-pre'
          }`}
        >
          {children}
          {isTypingTail && <span className="typing-cursor" aria-hidden="true" />}
        </pre>
        {collapsed && (
          <div
            className={`pointer-events-none absolute inset-x-0 bottom-0 h-12 bg-gradient-to-t ${
              isDark ? 'from-[#22201d] to-transparent' : 'from-[#efeae1] to-transparent'
            }`}
          />
        )}
      </div>
      {collapsible && (
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          aria-expanded={expanded}
          className={`flex max-sm:min-h-10 w-full items-center justify-center gap-1 rounded-b-[10px] border-t px-3 py-1.5 text-xs transition-colors duration-150 ease-out select-none tabular-nums ${chrome} ${chromeBtn} ${classes.focusRing}`}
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

function extractText(node: ReactNode): string {
  if (node == null) return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(extractText).join('');
  if (isValidElement(node) && isRecord(node.props) && 'children' in node.props) {
    return extractText(node.props.children as ReactNode);
  }
  return '';
}

const buildPre = (isTyping: boolean) =>
  function Pre({ children }: { children?: ReactNode }) {
    const { openArtifact } = useArtifactContext();
    const codeEl = Array.isArray(children) ? children[0] : children;
    const codeProps = isValidElement(codeEl) && isRecord(codeEl.props) ? codeEl.props : {};
    const className = typeof codeProps.className === 'string' ? codeProps.className : '';
    const lang = /language-([^\s]+)/.exec(className)?.[1] || '';
    const meta = typeof codeProps['data-meta'] === 'string' ? codeProps['data-meta'] : '';
    const blockIndex = Number(codeProps['data-block-index'] || 0);
    const codeText = extractText(codeEl);
    const isTypingTail = isTyping && codeProps['data-typing-tail'] === 'true';

    if (lang === 'mermaid') {
      return (
        <MermaidBlock
          code={codeText}
          isTyping={isTyping}
          blockIndex={blockIndex}
          meta={meta}
        />
      );
    }

    if (openArtifact && shouldCollapseAsArtifact({ lang, code: codeText, meta })) {
      return (
        <ArtifactCard
          lang={lang}
          codeText={codeText}
          meta={meta}
          blockIndex={blockIndex}
          isTypingTail={isTypingTail}
        />
      );
    }

    return (
      <CodeBlock
        lang={lang}
        codeText={codeText}
        meta={meta}
        blockIndex={blockIndex}
        isTypingTail={isTypingTail}
      >
        {children}
      </CodeBlock>
    );
  };

const line = 'border-[rgba(31,29,26,0.12)] dark:border-[rgba(243,239,231,0.12)]';
const lineStrong = 'border-[rgba(31,29,26,0.28)] dark:border-[rgba(243,239,231,0.28)]';
const wash = 'bg-[#e9e3d8] dark:bg-[#252320]';
const washSoft = 'bg-[#e9e3d8] dark:bg-[#22201d]';
const washHover = 'hover:bg-[#f1ece2] dark:hover:bg-[#211f1c]';

const MarkdownTableBlock = ({ children, isTypingTail }: { children?: ReactNode; isTypingTail?: boolean }) => {
  const { classes, isDark } = useTheme();
  const { t } = useLanguage();
  const { copied, copy } = useCopyFeedback();
  const tableRef = useRef<HTMLTableElement | null>(null);

  const handleCopyTable = () => {
    const table = tableRef.current;
    if (!table) return;
    const rows = Array.from(table.querySelectorAll('tr')).map((tr) =>
      Array.from(tr.querySelectorAll('th, td')).map((cell) =>
        (cell.textContent || '').replace(/\s+/g, ' ').trim().replace(/\|/g, '\\|')
      )
    );
    if (!rows.length) return;
    const header = rows[0];
    const sep = header.map(() => '---');
    const lines = [
      `| ${header.join(' | ')} |`,
      `| ${sep.join(' | ')} |`,
      ...rows.slice(1).map((r) => `| ${r.join(' | ')} |`),
    ];
    void copy(lines.join('\n'));
  };

  return (
    <>
      <div className="group/tbl relative my-4 min-w-0 max-w-full">
        <div className={`markdown-table-scroller min-w-0 max-w-full overflow-x-auto rounded-[10px] border ${line}`}>
          <table ref={tableRef} className="w-full border-collapse text-left">
            {children}
          </table>
        </div>
        <button
          type="button"
          onClick={handleCopyTable}
          title={copied ? t('codeCopied') : t('copy')}
          aria-label={copied ? t('codeCopied') : t('copy')}
          className={`absolute top-1.5 right-1.5 z-[3] inline-flex h-7 w-7 max-sm:h-8 max-sm:w-8 items-center justify-center rounded-[7px] border transition-opacity duration-150 [@media(hover:hover)]:opacity-0 group-hover/tbl:opacity-100 focus-visible:opacity-100 ${
            copied ? '!opacity-100' : ''
          } ${classes.focusRing} ${classes.buttonText} ${
            isDark
              ? 'border-[rgba(243,239,231,0.12)] bg-[#252320]/95 hover:bg-[#302d29]'
              : 'border-[rgba(31,29,26,0.12)] bg-[#fdfcf8]/95 hover:bg-[#efeae1]'
          }`}
        >
          {copied ? <Check size={13} strokeWidth={1.7} /> : <Copy size={13} strokeWidth={1.6} />}
        </button>
      </div>
      {isTypingTail && (
        <div className="mt-1">
          <span className="typing-cursor" aria-hidden="true" />
        </div>
      )}
    </>
  );
};

const components: Components = {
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
    const trimmed = typeof href === 'string' ? href.trim() : '';
    const safeHref =
      trimmed && /^(?:https?:\/\/|mailto:|#|\/)/i.test(trimmed) && !/^\/\//.test(trimmed)
        ? trimmed
        : '#';
    return (
      <a
        href={safeHref}
        target={safeHref.startsWith('#') ? undefined : '_blank'}
        rel={safeHref.startsWith('#') ? undefined : 'noopener noreferrer'}
        className="text-[color:var(--accent)] underline decoration-[var(--border)] hover:decoration-current underline-offset-2 break-words rounded-[4px] focus-visible:outline focus-visible:outline-[1.5px] focus-visible:outline-offset-1 focus-visible:outline-[color:var(--focus-ring)]"
      >
        {children}
      </a>
    );
  },
  h1: ({ children, node }) => (
    <h1 className={`mt-5 mb-3 border-b pb-2 text-2xl font-semibold leading-snug tracking-normal text-inherit ${line}`}>
      {children}
      {isTypingTailNode(node) && <span className="typing-cursor" aria-hidden="true" />}
    </h1>
  ),
  h2: ({ children, node }) => (
    <h2 className={`mt-5 mb-3 border-b pb-2 text-xl font-semibold leading-snug tracking-normal text-inherit ${line}`}>
      {children}
      {isTypingTailNode(node) && <span className="typing-cursor" aria-hidden="true" />}
    </h2>
  ),
  h3: ({ children, node }) => (
    <h3 className="text-lg font-semibold leading-snug tracking-normal mt-4 mb-2 text-inherit">
      {children}
      {isTypingTailNode(node) && <span className="typing-cursor" aria-hidden="true" />}
    </h3>
  ),
  h4: ({ children, node }) => (
    <h4 className="text-base font-semibold leading-snug mt-3 mb-2 text-inherit">
      {children}
      {isTypingTailNode(node) && <span className="typing-cursor" aria-hidden="true" />}
    </h4>
  ),
  h5: ({ children, node }) => (
    <h5 className="text-body font-semibold leading-snug tracking-normal mt-3 mb-2 text-inherit">
      {children}
      {isTypingTailNode(node) && <span className="typing-cursor" aria-hidden="true" />}
    </h5>
  ),
  h6: ({ children, node }) => (
    <h6 className="text-body font-medium leading-snug tracking-normal mt-3 mb-2 text-[#59544c] dark:text-[#aba59a]">
      {children}
      {isTypingTailNode(node) && <span className="typing-cursor" aria-hidden="true" />}
    </h6>
  ),
  p: ({ children, node }) => {
    const showCursor = isTypingTailNode(node);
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
    <ul className="my-2 list-disc space-y-1 pl-6 marker:text-[#6b655c] dark:marker:text-[#857f74]">{children}</ul>
  ),
  ol: ({ children }) => (
    <ol className="my-2 list-decimal space-y-1 pl-6 marker:text-[#6b655c] dark:marker:text-[#857f74]">{children}</ol>
  ),
  li: ({ children }) => <li className="pl-1 leading-7">{children}</li>,
  table: ({ children, node }) => (
    <MarkdownTableBlock isTypingTail={isTypingTailNode(node)}>{children}</MarkdownTableBlock>
  ),
  thead: ({ children }) => <thead className={washSoft}>{children}</thead>,
  tr: ({ children }) => (
    <tr className={`border-b last:border-b-0 ${line} ${washHover}`}>
      {children}
    </tr>
  ),
  th: ({ children }) => (
    <th className={`border-r px-3 sm:px-4 py-2 text-sm font-semibold whitespace-nowrap last:border-r-0 last:pr-10 ${line}`}>
      {children}
    </th>
  ),
  td: ({ children }) => (
    <td className={`border-r px-3 sm:px-4 py-2 align-top text-sm min-w-[88px] sm:min-w-[110px] last:border-r-0 ${line}`}>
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
      referrerPolicy="no-referrer"
      className={`my-2 max-w-full rounded-[10px] border ${line}`}
      loading="lazy"
    />
  ),
};

const componentsTyping: Components = { ...components, pre: buildPre(true) };
const componentsStatic: Components = { ...components, pre: buildPre(false) };
const REHYPE_PLUGINS_STATIC: PluggableList = [rehypeKatex, rehypeHighlightLite];
const REHYPE_PLUGINS_TYPING: PluggableList = [rehypeKatex];

export interface MarkdownContentProps {
  content: string;
  isTyping?: boolean;
  blockIndexOffset?: number;
}

const MarkdownContent = ({ content, isTyping, blockIndexOffset = 0 }: MarkdownContentProps) => {
  const remarkPlugins = useMemo<PluggableList>(() => {
    const codeMetaPlugin = createRemarkCodeMeta(blockIndexOffset);
    return isTyping
      ? [remarkGfm, remarkMath, codeMetaPlugin, remarkMarkLastBlock]
      : [remarkGfm, remarkMath, codeMetaPlugin];
  }, [isTyping, blockIndexOffset]);

  return (
    <div className="markdown-body min-w-0 max-w-full break-words text-inherit leading-7">
      <ReactMarkdown
        remarkPlugins={remarkPlugins}
        rehypePlugins={isTyping ? REHYPE_PLUGINS_TYPING : REHYPE_PLUGINS_STATIC}
        components={isTyping ? componentsTyping : componentsStatic}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
};

export default React.memo(MarkdownContent);
