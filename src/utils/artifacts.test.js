import { describe, it, expect } from 'vitest';
import {
  parseCodeMeta,
  getArtifactKind,
  shouldCollapseAsArtifact,
  inferArtifactTitle,
  extractArtifactsFromText,
  buildHtmlSrcDoc,
} from './artifacts';

describe('artifacts utils', () => {
  it('parses title, filename, and artifact flag from fence meta', () => {
    expect(parseCodeMeta('title="登录页原型"')).toEqual({
      title: '登录页原型',
      filename: '',
      forceArtifact: false,
    });
    expect(parseCodeMeta('filename=server.js artifact')).toEqual({
      title: '',
      filename: 'server.js',
      forceArtifact: true,
    });
  });

  it('classifies previewable and code artifact kinds', () => {
    expect(getArtifactKind('HTML')).toBe('html');
    expect(getArtifactKind('svg')).toBe('svg');
    expect(getArtifactKind('md')).toBe('markdown');
    expect(getArtifactKind('mermaid')).toBe('mermaid');
    expect(getArtifactKind('tsx')).toBe('code');
  });

  it('decides when to collapse into an inline artifact card', () => {
    expect(shouldCollapseAsArtifact({ lang: 'html', code: '<div>\n1\n2\n3\n4\n5\n</div>' })).toBe(true);
    expect(shouldCollapseAsArtifact({ lang: 'html', code: '<b>hi</b>' })).toBe(false);
    expect(shouldCollapseAsArtifact({ lang: 'markdown', code: new Array(10).fill('line').join('\n') })).toBe(true);
    expect(shouldCollapseAsArtifact({ lang: 'js', code: 'const a = 1;' })).toBe(false);
    expect(shouldCollapseAsArtifact({ lang: 'js', code: 'const a = 1;', meta: 'title="示例"' })).toBe(true);
    expect(shouldCollapseAsArtifact({ lang: 'python', code: new Array(30).fill('x = 1').join('\n') })).toBe(true);
  });

  it('infers titles from meta, HTML <title>, Markdown H1, and code symbols', () => {
    expect(inferArtifactTitle({ lang: 'html', code: '<title>Todo App</title>' })).toBe('Todo App');
    expect(inferArtifactTitle({ lang: 'markdown', code: '# 系统架构说明\n\n正文' })).toBe('系统架构说明');
    expect(inferArtifactTitle({ lang: 'jsx', code: 'export default function TimerWidget() {}' })).toBe('TimerWidget');
    expect(inferArtifactTitle({ lang: 'js', code: 'const x = 1;', meta: 'title="自定义标题"' })).toBe('自定义标题');
  });

  it('handles nested 4-backtick markdown documents and streaming fences', () => {
    const sample = [
      '先给你一个文档：',
      '````markdown title="接入文档"',
      '# 标题',
      '',
      '```js',
      'console.log(1);',
      '```',
      '',
      '第二段',
      '第三段',
      '第四段',
      '第五段',
      '````',
      '再来个半截流式 HTML：',
      '```html',
      '<div>1</div>',
      '<div>2</div>',
    ].join('\n');

    const extracted = extractArtifactsFromText(sample, 'm1');
    expect(extracted).toHaveLength(2);
    expect(extracted[0]).toMatchObject({
      id: 'm1::artifact::0',
      kind: 'markdown',
      title: '接入文档',
      isComplete: true,
      collapsed: true,
    });
    expect(extracted[0].code).toContain('console.log(1);');
    expect(extracted[1]).toMatchObject({
      id: 'm1::artifact::1',
      kind: 'html',
      isComplete: false,
    });
  });

  it('wraps HTML fragments with viewport & reset, preserves full HTML documents', () => {
    const frag = buildHtmlSrcDoc('<button>Click</button>');
    expect(frag).toContain('<!doctype html>');
    expect(frag).toContain('<button>Click</button>');

    const full = '<!DOCTYPE html><html><body>OK</body></html>';
    expect(buildHtmlSrcDoc(full)).toBe(full);
  });
});
