import React, { useEffect, useState } from 'react';
import { Copy, Check, Code2, Download, Eye, PanelRightOpen } from 'lucide-react';
import { useTheme } from '../../contexts/ThemeContext';
import { useArtifactContext } from '../../contexts/ArtifactContext';
import { useLanguage } from '../../hooks';
import { useCopyFeedback } from '../../hooks/useCopyFeedback';
import { buildArtifactId, inferArtifactTitle, resolveArtifactFilename } from '../../utils/artifacts';
import { downloadBlob } from '../../utils/download';
import { getErrorMessage } from '../../types';

type MermaidModule = typeof import('mermaid')['default'];
let mermaidPromise: Promise<MermaidModule> | null = null;
const loadMermaid = (): Promise<MermaidModule> => {
  if (!mermaidPromise) {
    mermaidPromise = import('mermaid').then((m) => m.default);
  }
  return mermaidPromise;
};

let renderSeq = 0;

export interface MermaidBlockProps {
  code: string;
  isTyping?: boolean;
  blockIndex?: number;
  meta?: string;
}

const MermaidBlock = React.memo(({ code, isTyping, blockIndex = 0, meta = '' }: MermaidBlockProps) => {
  const { isDark, classes } = useTheme();
  const { t } = useLanguage();
  const { openArtifact, messageId } = useArtifactContext();
  const [svg, setSvg] = useState('');
  const [error, setError] = useState('');
  const [showSource, setShowSource] = useState(false);
  const { copied, copy } = useCopyFeedback();

  const handleOpenPanel = () => {
    openArtifact?.({
      id: buildArtifactId(messageId, blockIndex),
      messageId,
      blockIndex,
      lang: 'mermaid',
      kind: 'mermaid',
      meta,
      code,
      lineCount: code ? code.split('\n').length : 0,
      title: inferArtifactTitle({ lang: 'mermaid', code, meta }),
      isComplete: !isTyping,
      collapsed: false,
    });
  };

  const handleCopy = () => void copy(code);

  const handleDownloadSvg = () => {
    if (!svg) return;
    const base = resolveArtifactFilename('svg', meta).replace(/\.[^.]+$/, '') || 'diagram';
    downloadBlob(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }), `${base}.svg`);
  };

  useEffect(() => {
    if (isTyping || !code.trim()) return;
    let cancelled = false;
    setError('');
    loadMermaid()
      .then(async (mermaid) => {
        mermaid.initialize({
          startOnLoad: false,
          theme: isDark ? 'dark' : 'default',
          securityLevel: 'strict',
          htmlLabels: false,
        });
        const { svg: rendered } = await mermaid.render(`mermaid-svg-${renderSeq++}`, code);
        if (!cancelled) setSvg(rendered);
      })
      .catch((e: unknown) => {
        if (!cancelled) setError(getErrorMessage(e, 'mermaid 解析失败'));
      });
    return () => {
      cancelled = true;
    };
  }, [code, isTyping, isDark]);

  const sourceView = (
    <pre className="overflow-x-auto p-4 text-code leading-6 !bg-transparent !m-0 font-mono whitespace-pre">
      {code}
    </pre>
  );

  const toolBtn = `inline-flex h-10 min-w-10 sm:h-8 sm:min-w-6 items-center justify-center gap-1 rounded-[8px] px-1.5 transition-colors duration-150 ease-out ${classes.buttonHover} ${classes.focusRing}`;

  return (
    <div
      className={`my-4 min-w-0 max-w-full overflow-hidden rounded-[10px] border ${
        isDark
          ? 'bg-[#22201d] text-[#e3dfd6] border-[rgba(243,239,231,0.10)]'
          : 'bg-[#efeae1] text-[#2e2b27] border-[rgba(31,29,26,0.10)]'
      }`}
    >
      <div
        className={`flex items-center justify-between border-b pl-3.5 pr-1.5 sm:pr-2.5 py-0.5 text-xs select-none ${
          isDark
            ? 'bg-[#1c1a18] text-[#aba59a] border-[rgba(243,239,231,0.07)]'
            : 'bg-[#e5dfd3] text-[#59544c] border-[rgba(31,29,26,0.08)]'
        }`}
      >
        <span className="font-mono font-medium tracking-normal">mermaid</span>
        <div className="flex items-center gap-0.5 sm:gap-1">
          {openArtifact && (
            <button
              type="button"
              onClick={handleOpenPanel}
              title={t('artifactOpenInPanel')}
              aria-label={t('artifactOpenInPanel')}
              className={toolBtn}
            >
              <PanelRightOpen size={13} strokeWidth={1.6} />
            </button>
          )}
          {!isTyping && !error && svg && (
            <>
              <button
                type="button"
                onClick={() => setShowSource((v) => !v)}
                aria-pressed={showSource}
                title={showSource ? t('mermaidChart') : t('mermaidSource')}
                aria-label={showSource ? t('mermaidChart') : t('mermaidSource')}
                className={toolBtn}
              >
                {showSource ? <Eye size={13} strokeWidth={1.6} /> : <Code2 size={13} strokeWidth={1.6} />}
              </button>
              <button
                type="button"
                onClick={handleDownloadSvg}
                title={t('downloadSvg')}
                aria-label={t('downloadSvg')}
                className={toolBtn}
              >
                <Download size={13} strokeWidth={1.6} />
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => void handleCopy()}
            title={copied ? t('codeCopied') : t('copy')}
            aria-label={copied ? t('codeCopied') : t('copy')}
            className={toolBtn}
          >
            {copied ? <Check size={13} strokeWidth={1.6} /> : <Copy size={13} strokeWidth={1.6} />}
            <span className="hidden sm:inline">{copied ? t('codeCopied') : t('copy')}</span>
          </button>
        </div>
      </div>
      {isTyping || !svg || error || showSource ? (
        <>
          {sourceView}
          {error && !isTyping && (
            <div className={`px-4 pb-3 text-xs ${isDark ? 'text-[#d49585]' : 'text-[#9a5b4a]'}`}>
              {t('mermaidError', { msg: error })}
            </div>
          )}
        </>
      ) : (
        <div
          className="overflow-x-auto p-4 flex justify-center [&_svg]:max-w-full"
          dangerouslySetInnerHTML={{ __html: svg }}
        />
      )}
    </div>
  );
});

MermaidBlock.displayName = 'MermaidBlock';

export default MermaidBlock;
