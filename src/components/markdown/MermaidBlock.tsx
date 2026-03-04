import React, { useEffect, useState } from 'react';
import { Copy, Check, PanelRightOpen } from 'lucide-react';
import { useTheme } from '../../contexts/ThemeContext';
import { useArtifactContext } from '../../contexts/ArtifactContext';
import { useLanguage } from '../../hooks';
import { copyText } from '../../utils/clipboard';
import { buildArtifactId, inferArtifactTitle } from '../../utils/artifacts';
import { toast } from '../../utils/toast';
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
  const { isDark } = useTheme();
  const { t } = useLanguage();
  const { openArtifact, messageId } = useArtifactContext();
  const [svg, setSvg] = useState('');
  const [error, setError] = useState('');
  const [showSource, setShowSource] = useState(false);
  const [copied, setCopied] = useState(false);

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

  const handleCopy = async () => {
    const ok = await copyText(code);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } else {
      toast.error(t('copyFailed'));
    }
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
    <pre className="overflow-x-auto p-4 text-sm leading-6 !bg-transparent !m-0 font-mono whitespace-pre">
      {code}
    </pre>
  );

  const chromeBtn = isDark ? 'hover:text-[#f3efe7]' : 'hover:text-[#1f1d1a]';

  return (
    <div
      className={`my-4 min-w-0 max-w-full overflow-hidden rounded-[10px] border ${
        isDark
          ? 'bg-[#22201d] text-[#e3dfd6] border-[rgba(243,239,231,0.10)]'
          : 'bg-[#e9e3d8]/55 text-[#2e2b27] border-[rgba(31,29,26,0.10)]'
      }`}
    >
      <div
        className={`flex items-center justify-between border-b px-3.5 py-2 text-xs select-none ${
          isDark
            ? 'bg-[#1c1a18] text-[#aba59a] border-[rgba(243,239,231,0.07)]'
            : 'bg-[#e9e3d8] text-[#59544c] border-[rgba(31,29,26,0.08)]'
        }`}
      >
        <span className="font-mono font-medium tracking-normal">mermaid</span>
        <div className="flex items-center gap-3">
          {openArtifact && (
            <button
              type="button"
              onClick={handleOpenPanel}
              title={t('artifactOpenInPanel')}
              aria-label={t('artifactOpenInPanel')}
              className={`inline-flex items-center gap-1 transition-colors duration-150 ease-out ${chromeBtn}`}
            >
              <PanelRightOpen size={13} strokeWidth={1.6} />
              <span className="hidden sm:inline">{t('artifactOpen')}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => void handleCopy()}
            className={`inline-flex items-center gap-1 transition-colors duration-150 ease-out ${chromeBtn}`}
          >
            {copied ? <Check size={13} strokeWidth={1.6} /> : <Copy size={13} strokeWidth={1.6} />}
            <span>{copied ? t('codeCopied') : t('copy')}</span>
          </button>
          {!isTyping && !error && svg && (
            <button
              type="button"
              onClick={() => setShowSource((v) => !v)}
              className={`transition-colors duration-150 ease-out ${chromeBtn}`}
            >
              {showSource ? t('mermaidChart') : t('mermaidSource')}
            </button>
          )}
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
