import React, { Suspense, useMemo, useRef } from 'react';
import ErrorBoundary from './ErrorBoundary';
import { splitStableMarkdown } from '../utils/streamingMarkdown';
import { extractArtifactsFromText } from '../utils/artifacts';

const loadContent = () => import('./MarkdownContent');
const MarkdownContent = React.lazy(loadContent);
void loadContent();

const SPLIT_THRESHOLD = 1500;
export const MAX_RICH_MARKDOWN_CHARS = 120_000;

const PlainText = ({ content, isTyping }: { content: string; isTyping: boolean }) => (
  <div className="whitespace-pre-wrap break-words text-inherit leading-7">
    {content}
    {isTyping && <span className="typing-cursor" aria-hidden="true" />}
  </div>
);

export interface MarkdownRendererProps {
  content: string;
  isTyping?: boolean;
}

const MarkdownRenderer = ({ content, isTyping = false }: MarkdownRendererProps) => {
  const lastStableRef = useRef('');

  const { stable, tail } = useMemo(() => {
    if (!isTyping || !content || content.length < SPLIT_THRESHOLD) {
      return { stable: '', tail: content || '' };
    }
    return splitStableMarkdown(content);
  }, [content, isTyping]);

  const stableStr =
    stable === lastStableRef.current ? lastStableRef.current : (lastStableRef.current = stable);
  const stableBlockCount = useMemo(
    () => (stableStr ? extractArtifactsFromText(stableStr).length : 0),
    [stableStr]
  );

  if (!content) return null;
  if (content.length > MAX_RICH_MARKDOWN_CHARS) {
    return <PlainText content={content} isTyping={isTyping} />;
  }

  return (
    <ErrorBoundary
      resetKey={content}
      fallback={<PlainText content={content} isTyping={isTyping} />}
    >
      <Suspense fallback={<PlainText content={content} isTyping={isTyping} />}>
        {stableStr ? (
          <>
            <MarkdownContent content={stableStr} isTyping={false} blockIndexOffset={0} />
            <MarkdownContent
              content={tail}
              isTyping={isTyping}
              blockIndexOffset={stableBlockCount}
            />
          </>
        ) : (
          <MarkdownContent content={tail} isTyping={isTyping} blockIndexOffset={0} />
        )}
      </Suspense>
    </ErrorBoundary>
  );
};

export default React.memo(MarkdownRenderer);
