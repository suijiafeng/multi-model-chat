import React, { useState, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import {
  X,
  Copy,
  Check,
  Download,
  Maximize2,
  Minimize2,
  Eye,
  Code2,
  RotateCw,
  WrapText,
  ChevronDown,
  FileCode2,
  FileText,
  Globe,
  Shapes,
  Loader2,
  type LucideIcon,
} from 'lucide-react';
import type { RootContent } from 'hast';
import { useTheme } from '../contexts/ThemeContext';
import { ArtifactContext, type ArtifactContextValue } from '../contexts/ArtifactContext';
import { useLanguage } from '../hooks';
import MarkdownRenderer from './MarkdownRenderer';
import CodeActionsMenu from './markdown/CodeActionsMenu';
import MermaidBlock from './markdown/MermaidBlock';
import { lowlight } from './markdown/rehypeHighlightLite';
import { copyText } from '../utils/clipboard';
import { shouldDismissOnEscape } from '../utils/ime';
import { hasOpenAutoPopover } from '../utils/topLayer';
import { inferCodeFilename } from '../utils/modelCapabilities';
import {
  isPreviewableKind,
  buildHtmlSrcDoc,
  buildSvgSrcDoc,
} from '../utils/artifacts';
import { toast } from '../utils/toast';
import type { ArtifactItem } from '../types';

const KIND_ICON: Record<string, LucideIcon> = {
  html: Globe,
  svg: Shapes,
  markdown: FileText,
  mermaid: Shapes,
  code: FileCode2,
};

const NESTED_ARTIFACT_CTX: ArtifactContextValue = {
  activeArtifactId: null,
  openArtifact: null,
  messageId: '',
  isTypingMessage: false,
};

const renderHastNode = (node: RootContent | null | undefined, key: string): React.ReactNode => {
  if (!node) return null;
  if (node.type === 'text') return node.value;
  if (node.type === 'element') {
    const Tag = (node.tagName || 'span') as keyof React.JSX.IntrinsicElements;
    const rawCls = node.properties?.className;
    const className = Array.isArray(rawCls)
      ? rawCls.join(' ')
      : typeof rawCls === 'string'
        ? rawCls
        : undefined;
    const children = Array.isArray(node.children)
      ? node.children.map((child, idx) => renderHastNode(child, `${key}-${idx}`))
      : null;
    return (
      <Tag key={key} className={className}>
        {children}
      </Tag>
    );
  }
  return null;
};

const CodeSourceView = React.memo(({ code, lang, wrapped }: { code: string; lang: string; wrapped: boolean }) => {
  const { isDark, classes } = useTheme();
  const lines = useMemo(() => String(code || '').replace(/\n$/, '').split('\n'), [code]);

  const highlighted = useMemo(() => {
    const raw = String(code || '').replace(/\n$/, '');
    if (!raw || raw.length > 50000 || !lang || !lowlight.registered(lang)) {
      return null;
    }
    try {
      const tree = lowlight.highlight(lang, raw);
      return tree.children.map((node, idx) => renderHastNode(node as RootContent, `n-${idx}`));
    } catch {
      return null;
    }
  }, [code, lang]);

  return (
    <div
      className={`min-h-full font-mono text-[13px] leading-6 ${
        isDark ? 'bg-[#22201d] text-[#e3dfd6]' : 'bg-[#efeae1] text-[#2e2b27]'
      }`}
    >
      <div className="flex min-w-0">
        {!wrapped && (
          <div
            aria-hidden="true"
            className={`shrink-0 select-none border-r px-3 py-4 text-right tabular-nums ${
              isDark
                ? 'border-[rgba(243,239,231,0.08)] text-[#857f74]'
                : 'border-[rgba(31,29,26,0.08)] text-[#787166]'
            }`}
          >
            {lines.map((_, idx) => (
              <div key={idx}>{idx + 1}</div>
            ))}
          </div>
        )}
        <div className={`markdown-body min-w-0 flex-1 overflow-x-auto p-4 ${classes.themeTransition}`}>
          <pre
            className={`!m-0 !bg-transparent !p-0 ${
              wrapped ? 'w-full whitespace-pre-wrap break-words' : 'w-max min-w-full whitespace-pre'
            }`}
          >
            <code className={highlighted ? 'hljs block' : 'block'}>
              {highlighted || code}
            </code>
          </pre>
        </div>
      </div>
    </div>
  );
});

CodeSourceView.displayName = 'CodeSourceView';

export interface ArtifactPanelProps {
  artifact: ArtifactItem | null;
  artifacts?: ArtifactItem[];
  onSelectArtifact?: (id: string) => void;
  onClose?: () => void;
  drawerOpen?: boolean;
  fullscreen?: boolean;
  isWide?: boolean;
  onToggleWide?: () => void;
}

const ArtifactPanel = ({
  artifact,
  artifacts = [],
  onSelectArtifact,
  onClose,
  drawerOpen = false,
  fullscreen = false,
  isWide = false,
  onToggleWide,
}: ArtifactPanelProps) => {
  const { isDark, classes } = useTheme();
  const { t } = useLanguage();
  const previewable = isPreviewableKind(artifact?.kind);

  const [tab, setTab] = useState<'preview' | 'source'>(() => {
    if (!previewable) return 'source';
    if ((artifact?.kind === 'html' || artifact?.kind === 'svg') && !artifact?.isComplete) {
      return 'source';
    }
    return 'preview';
  });
  const [wrapped, setWrapped] = useState(false);
  const [copied, setCopied] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const switcherRef = useRef<HTMLDivElement | null>(null);
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const prevArtifactIdRef = useRef(artifact?.id);
  const prevCompleteRef = useRef(artifact?.isComplete);

  useLayoutEffect(() => {
    if (fullscreen && !drawerOpen) closeRef.current?.focus({ preventScroll: true });
  }, [fullscreen, drawerOpen]);

  useEffect(() => {
    const idChanged = prevArtifactIdRef.current !== artifact?.id;
    const justCompleted = !prevCompleteRef.current && Boolean(artifact?.isComplete);
    prevArtifactIdRef.current = artifact?.id;
    prevCompleteRef.current = artifact?.isComplete;

    if (idChanged) {
      if (!previewable) setTab('source');
      else if ((artifact?.kind === 'html' || artifact?.kind === 'svg') && !artifact?.isComplete) {
        setTab('source');
      } else {
        setTab('preview');
      }
      setSwitcherOpen(false);
    } else if (justCompleted && (artifact?.kind === 'html' || artifact?.kind === 'svg')) {
      setTab('preview');
    }
  }, [artifact?.id, artifact?.kind, artifact?.isComplete, previewable]);

  useEffect(() => {
    if (!switcherOpen) return undefined;
    const onPointerDown = (e: PointerEvent) => {
      if (!switcherRef.current?.contains(e.target as Node)) setSwitcherOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (shouldDismissOnEscape(e)) {
        e.preventDefault();
        e.stopPropagation();
        setSwitcherOpen(false);
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [switcherOpen]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        shouldDismissOnEscape(e) &&
        !switcherOpen &&
        !drawerOpen &&
        !hasOpenAutoPopover() &&
        !document.querySelector('dialog[open]')
      ) {
        e.preventDefault();
        onClose?.();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, switcherOpen, drawerOpen]);

  if (!artifact) return null;

  const Icon = KIND_ICON[artifact.kind] || FileCode2;
  const effectiveTab = previewable ? tab : 'source';
  const showSwitcher = artifacts.length > 1;
  const toggleWrap = () => setWrapped((v) => !v);
  const reloadPreview = () => setReloadKey((k) => k + 1);
  const canReload = effectiveTab === 'preview' && artifact.kind === 'html' && artifact.isComplete;

  const handleTabKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const { key, currentTarget } = event;
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(key)) return;
    event.preventDefault();
    const showPreview = key === 'Home' || (key !== 'End' && effectiveTab === 'source');
    setTab(showPreview ? 'preview' : 'source');
    const next = showPreview ? currentTarget.firstElementChild : currentTarget.lastElementChild;
    if (next instanceof HTMLElement) next.focus({ preventScroll: true });
  };

  const handleCopy = async () => {
    const ok = await copyText(artifact.code || '');
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } else {
      toast.error(t('copyFailed'));
    }
  };

  const handleDownload = () => {
    const filename =
      artifact.meta?.match(/filename\s*=\s*(?:"([^"]+)"|'([^']+)'|(\S+))/i)?.slice(1).find(Boolean) ||
      inferCodeFilename(artifact.lang);
    const blob = new Blob([artifact.code || ''], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const renderPreview = () => {
    if (artifact.kind === 'html') {
      if (!artifact.isComplete) {
        return (
          <div className={`flex h-full flex-col items-center justify-center gap-3 p-6 text-center ${classes.mutedText}`}>
            <Loader2 size={20} strokeWidth={1.6} className="animate-spin" />
            <div className="text-sm">{t('artifactPreviewWait')}</div>
            <button
              type="button"
              onClick={() => setTab('source')}
              className={`rounded-lg border px-3 py-1.5 text-xs font-medium ${classes.border} ${classes.text} ${classes.buttonHover}`}
            >
              {t('artifactSource')}
            </button>
          </div>
        );
      }
      return (
        <iframe
          key={`${artifact.id}-${reloadKey}`}
          title={artifact.title}
          srcDoc={buildHtmlSrcDoc(artifact.code)}
          sandbox="allow-scripts allow-forms"
          referrerPolicy="no-referrer"
          className="h-full w-full border-0 bg-[#f7f5f0]"
        />
      );
    }

    if (artifact.kind === 'svg') {
      return (
        <iframe
          key={`${artifact.id}-${isDark ? 'd' : 'l'}`}
          title={artifact.title}
          srcDoc={buildSvgSrcDoc(artifact.code, isDark)}
          sandbox=""
          referrerPolicy="no-referrer"
          className="h-full w-full border-0"
        />
      );
    }

    if (artifact.kind === 'markdown') {
      return (
        <ArtifactContext.Provider value={NESTED_ARTIFACT_CTX}>
          <div className="mx-auto max-w-[68ch] px-6 py-6 text-[15px] leading-7">
            <MarkdownRenderer content={artifact.code || ''} isTyping={!artifact.isComplete} />
          </div>
        </ArtifactContext.Provider>
      );
    }

    if (artifact.kind === 'mermaid') {
      return (
        <ArtifactContext.Provider value={NESTED_ARTIFACT_CTX}>
          <div className="p-5">
            <MermaidBlock code={artifact.code || ''} isTyping={!artifact.isComplete} />
          </div>
        </ArtifactContext.Provider>
      );
    }

    return <CodeSourceView code={artifact.code} lang={artifact.lang} wrapped={wrapped} />;
  };

  return (
    <aside
      id="artifact-panel"
      role={fullscreen ? 'dialog' : undefined}
      aria-modal={fullscreen || undefined}
      aria-label={artifact.title}
      {...(drawerOpen ? ({ inert: '' } as Record<string, string>) : {})}
      className={`fixed inset-0 h-[100dvh] pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] z-50 flex flex-col lg:relative lg:inset-auto lg:h-auto lg:pt-0 lg:pb-0 lg:z-20 lg:border-l shrink-0 ${
        isWide
          ? 'lg:w-[66%] lg:max-w-[min(1080px,calc(100%_-_440px))]'
          : 'lg:w-[46%] xl:w-[48%] lg:min-w-[380px] lg:max-w-[780px]'
      } ${classes.bg} ${classes.hairline} ${classes.themeTransition}`}
    >
      <div
        className={`h-14 px-2 sm:px-3 flex items-center justify-between gap-1 sm:gap-2 border-b shrink-0 ${classes.panel} ${classes.hairline}`}
      >
        <div className="relative flex items-center gap-2 min-w-0 flex-1" ref={switcherRef}>
          <button
            type="button"
            disabled={!showSwitcher}
            title={artifact.title}
            aria-expanded={showSwitcher ? switcherOpen : undefined}
            onClick={() => showSwitcher && setSwitcherOpen((v) => !v)}
            className={`flex items-center gap-1.5 sm:gap-2 min-w-0 min-h-10 sm:min-h-0 rounded-[8px] px-1 sm:px-2 py-1.5 text-left transition-colors ${
              showSwitcher ? `${classes.buttonHover} ${classes.focusRing} cursor-pointer` : 'cursor-default'
            }`}
          >
            <Icon size={15} strokeWidth={1.6} className={`max-[359px]:hidden shrink-0 ${classes.mutedText}`} />
            <span className={`truncate text-sm font-medium ${classes.text}`}>
              {artifact.title}
            </span>
            {showSwitcher && (
              <ChevronDown
                size={14}
                strokeWidth={1.6}
                className={`shrink-0 ${classes.mutedText} transition-transform duration-150 ${
                  switcherOpen ? 'rotate-180' : ''
                }`}
              />
            )}
          </button>

          {switcherOpen && showSwitcher && (
            <div
              className={`absolute left-0 top-full mt-1.5 z-40 w-[280px] max-w-[calc(100vw-32px)] max-h-[320px] overflow-y-auto rounded-2xl p-1.5 ${classes.menu}`}
            >
              <div className={`px-2.5 pt-1 pb-1.5 text-xs font-medium ${classes.tertiaryText}`}>
                {t('artifactAllInChat', { n: artifacts.length })}
              </div>
              {artifacts.map((item) => {
                const ItemIcon = KIND_ICON[item.kind] || FileCode2;
                const active = item.id === artifact.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      onSelectArtifact?.(item.id);
                      setSwitcherOpen(false);
                    }}
                    className={`flex w-full max-sm:min-h-10 items-center gap-2.5 rounded-[10px] px-2.5 py-2 text-left text-xs transition-colors ${
                      active ? `${classes.accentSoft} font-medium` : `${classes.text} ${classes.buttonHover}`
                    }`}
                  >
                    <ItemIcon size={14} strokeWidth={1.6} className="shrink-0" />
                    <span className="truncate flex-1">{item.title}</span>
                    <span className={`font-mono uppercase shrink-0 ${classes.tertiaryText}`}>
                      {item.kind === 'markdown' ? 'DOC' : item.lang || item.kind}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="flex items-center sm:gap-1 shrink-0">
          {previewable && (
            <div
              role="tablist"
              aria-label={artifact.title}
              onKeyDown={handleTabKeyDown}
              className={`inline-flex items-center rounded-[8px] p-0.5 mr-1 ${classes.subtle}`}
            >
              <button
                type="button"
                role="tab"
                id="artifact-preview"
                tabIndex={effectiveTab === 'preview' ? 0 : -1}
                aria-controls="artifact-content"
                aria-selected={effectiveTab === 'preview'}
                aria-label={t('artifactPreview')}
                onClick={() => setTab('preview')}
                className={`inline-flex h-10 min-w-10 sm:h-7 justify-center items-center gap-1 rounded-[6px] px-2 sm:px-2.5 text-xs font-medium transition-colors ${classes.focusRing} ${
                  effectiveTab === 'preview'
                    ? isDark
                      ? 'bg-[#252320] text-[#f3efe7]'
                      : 'bg-[#fdfcf8] text-[#1f1d1a] shadow-[0_1px_2px_rgba(31,29,26,0.08)]'
                    : `${classes.mutedText} ${classes.buttonHover}`
                }`}
              >
                <Eye size={13} strokeWidth={1.6} className="max-sm:size-4" />
                <span className="hidden sm:inline">{t('artifactPreview')}</span>
              </button>
              <button
                type="button"
                role="tab"
                id="artifact-source"
                tabIndex={effectiveTab === 'source' ? 0 : -1}
                aria-controls="artifact-content"
                aria-selected={effectiveTab === 'source'}
                aria-label={t('artifactSource')}
                onClick={() => setTab('source')}
                className={`inline-flex h-10 min-w-10 sm:h-7 justify-center items-center gap-1 rounded-[6px] px-2 sm:px-2.5 text-xs font-medium transition-colors ${classes.focusRing} ${
                  effectiveTab === 'source'
                    ? isDark
                      ? 'bg-[#252320] text-[#f3efe7]'
                      : 'bg-[#fdfcf8] text-[#1f1d1a] shadow-[0_1px_2px_rgba(31,29,26,0.08)]'
                    : `${classes.mutedText} ${classes.buttonHover}`
                }`}
              >
                <Code2 size={13} strokeWidth={1.6} className="max-sm:size-4" />
                <span className="hidden sm:inline">{t('artifactSource')}</span>
              </button>
            </div>
          )}

          {canReload && (
            <button
              type="button"
              onClick={reloadPreview}
              title={t('artifactReloadPreview')}
              aria-label={t('artifactReloadPreview')}
              className={`hidden sm:inline-flex h-8 w-8 items-center justify-center rounded-lg transition-colors ${classes.buttonText} ${classes.buttonHover} ${classes.focusRing}`}
            >
              <RotateCw size={14} strokeWidth={1.6} />
            </button>
          )}

          {effectiveTab === 'source' && (
            <button
              type="button"
              onClick={toggleWrap}
              title={wrapped ? t('codeNoWrap') : t('codeWrap')}
              aria-label={wrapped ? t('codeNoWrap') : t('codeWrap')}
              className={`hidden sm:inline-flex h-8 w-8 items-center justify-center rounded-[8px] transition-colors ${
                wrapped ? classes.accentSoft : `${classes.buttonText} ${classes.buttonHover}`
              } ${classes.focusRing}`}
            >
              <WrapText size={14} strokeWidth={1.6} />
            </button>
          )}

          <button
            type="button"
            onClick={handleDownload}
            title={t('download')}
            aria-label={t('download')}
            className={`hidden sm:inline-flex h-8 w-8 items-center justify-center rounded-lg transition-colors ${classes.buttonText} ${classes.buttonHover} ${classes.focusRing}`}
          >
            <Download size={14} strokeWidth={1.6} />
          </button>

          <button
            type="button"
            onClick={() => void handleCopy()}
            title={copied ? t('codeCopied') : t('copy')}
            aria-label={copied ? t('codeCopied') : t('copy')}
            className={`inline-flex size-10 sm:size-8 max-sm:[&>svg]:size-4 items-center justify-center rounded-lg transition-colors ${classes.buttonText} ${classes.buttonHover} ${classes.focusRing}`}
          >
            {copied ? <Check size={14} strokeWidth={1.6} /> : <Copy size={14} strokeWidth={1.6} />}
          </button>

          <div className="flex sm:hidden">
            <CodeActionsMenu
              onDownload={handleDownload}
              onToggleWrap={effectiveTab === 'source' ? toggleWrap : undefined}
              wrapped={wrapped}
              onReload={canReload ? reloadPreview : undefined}
            />
          </div>

          {onToggleWide && (
            <button
              type="button"
              onClick={onToggleWide}
              title={isWide ? t('artifactRestoreWidth') : t('artifactExpandWidth')}
              aria-label={isWide ? t('artifactRestoreWidth') : t('artifactExpandWidth')}
              className={`hidden lg:inline-flex h-8 w-8 items-center justify-center rounded-lg transition-colors ${classes.buttonText} ${classes.buttonHover} ${classes.focusRing}`}
            >
              {isWide ? <Minimize2 size={14} strokeWidth={1.6} /> : <Maximize2 size={14} strokeWidth={1.6} />}
            </button>
          )}

          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            title={t('artifactClose')}
            aria-label={t('artifactClose')}
            className={`inline-flex size-10 sm:size-8 items-center justify-center rounded-lg transition-colors ${classes.buttonText} ${classes.buttonHover} ${classes.focusRing}`}
          >
            <X size={16} strokeWidth={1.6} />
          </button>
        </div>
      </div>

      <div
        key={`${artifact.id}-${effectiveTab}`}
        id="artifact-content"
        role={previewable ? 'tabpanel' : undefined}
        aria-labelledby={previewable ? `artifact-${effectiveTab}` : undefined}
        className="min-h-0 flex-1 overflow-y-auto"
      >
        {effectiveTab === 'preview' ? (
          renderPreview()
        ) : (
          <CodeSourceView code={artifact.code} lang={artifact.lang} wrapped={wrapped} />
        )}
      </div>
    </aside>
  );
};

export default ArtifactPanel;
