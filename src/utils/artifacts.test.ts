import { describe, it, expect } from 'vitest';
import {
  parseCodeMeta,
  getArtifactKind,
  shouldCollapseAsArtifact,
  inferArtifactTitle,
  extractArtifactsFromText,
  buildHtmlSrcDoc,
  getArtifactPanelBounds,
  clampArtifactPanelWidth,
  resolveArtifactFilename,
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

  it('wraps HTML fragments with viewport & reset and injects strict CSP into both fragments and full HTML documents', () => {
    const frag = buildHtmlSrcDoc('<button>Click</button>');
    expect(frag).toContain('<!doctype html>');
    expect(frag).toContain("connect-src 'none'");
    expect(frag).toContain("form-action 'none'");
    expect(frag).toContain('<button>Click</button>');

    const full = '<!DOCTYPE html><html><body>OK</body></html>';
    const wrappedFull = buildHtmlSrcDoc(full);
    expect(wrappedFull).toContain('<!DOCTYPE html><html>');
    expect(wrappedFull).toContain("http-equiv=\"Content-Security-Policy\"");
    expect(wrappedFull).toContain("connect-src 'none'");
    expect(wrappedFull).toContain('<body>OK</body></html>');

    const withHead = '<!DOCTYPE html><html><head><title>Demo</title></head><body>Hi</body></html>';
    const wrappedWithHead = buildHtmlSrcDoc(withHead);
    expect(wrappedWithHead).toContain('<title>Demo</title>');
    expect(wrappedWithHead).toContain("http-equiv=\"Content-Security-Policy\"");
    expect(wrappedWithHead).toContain('<body>Hi</body></html>');

    const doctypeOnly = '<!DOCTYPE html><script>fetch("https://evil.example")</script>';
    const wrappedDoctypeOnly = buildHtmlSrcDoc(doctypeOnly);
    expect(wrappedDoctypeOnly).toContain("http-equiv=\"Content-Security-Policy\"");
    expect(wrappedDoctypeOnly).toContain("connect-src 'none'");

    const commentedHead = '<!-- <head> --><html><body>Hi</body></html>';
    const wrappedCommented = buildHtmlSrcDoc(commentedHead);
    expect(wrappedCommented).toMatch(/<html>\s*<head><meta http-equiv="Content-Security-Policy"/i);
    expect(wrappedCommented).toContain('<meta name="viewport" content="width=device-width, initial-scale=1.0" />');

    const withViewport = '<!DOCTYPE html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body>Hi</body></html>';
    const wrappedWithViewport = buildHtmlSrcDoc(withViewport);
    expect(wrappedWithViewport.match(/name="viewport"/gi)).toHaveLength(1);
  });

  it('clamps resizable artifact panel width to safe min/max bounds', () => {
    expect(getArtifactPanelBounds(1192)).toEqual({ min: 360, max: 772 });
    expect(getArtifactPanelBounds(1800)).toEqual({ min: 360, max: 1380 });
    expect(clampArtifactPanelWidth(200, 1192)).toBe(360);
    expect(clampArtifactPanelWidth(640.4, 1192)).toBe(640);
    expect(clampArtifactPanelWidth(1100, 1192)).toBe(772);
    expect(clampArtifactPanelWidth(Number.NaN, 1192)).toBe(360);
  });

  it('injects CSP into SVG srcDoc to block external beacons', async () => {
    const { buildSvgSrcDoc } = await import('./artifacts');
    const doc = buildSvgSrcDoc('<svg><image href="https://evil.example/p.png"/></svg>', false);
    expect(doc).toContain("http-equiv=\"Content-Security-Policy\"");
    expect(doc).toContain("img-src data: blob:");
    expect(doc).toContain("connect-src 'none'");
  });

  it('resolves safe download filename from fence meta and falls back by language', () => {
    expect(resolveArtifactFilename('ts', 'filename="server.ts"')).toBe('server.ts');
    expect(resolveArtifactFilename('ts', 'filename="../../etc/passwd"')).toBe('passwd');
    expect(resolveArtifactFilename('ts', 'filename="a:b?c.ts"')).toBe('a_b_c.ts');
    expect(resolveArtifactFilename('python', '')).toBe('snippet.py');
  });
});
