import { createLowlight } from 'lowlight';
import { visit } from 'unist-util-visit';
import { toText } from 'hast-util-to-text';
import type { Element, Root } from 'hast';
import javascript from 'highlight.js/lib/languages/javascript';
import typescript from 'highlight.js/lib/languages/typescript';
import python from 'highlight.js/lib/languages/python';
import json from 'highlight.js/lib/languages/json';
import bash from 'highlight.js/lib/languages/bash';
import xml from 'highlight.js/lib/languages/xml';
import css from 'highlight.js/lib/languages/css';
import java from 'highlight.js/lib/languages/java';
import c from 'highlight.js/lib/languages/c';
import cpp from 'highlight.js/lib/languages/cpp';
import go from 'highlight.js/lib/languages/go';
import rust from 'highlight.js/lib/languages/rust';
import sql from 'highlight.js/lib/languages/sql';
import yaml from 'highlight.js/lib/languages/yaml';
import markdown from 'highlight.js/lib/languages/markdown';

export const lowlight = createLowlight({
  javascript,
  typescript,
  python,
  json,
  bash,
  xml,
  css,
  java,
  c,
  cpp,
  go,
  rust,
  sql,
  yaml,
  markdown,
});

lowlight.registerAlias({
  javascript: ['js', 'jsx', 'mjs', 'cjs', 'node'],
  typescript: ['ts', 'tsx'],
  python: ['py', 'python3'],
  bash: ['sh', 'shell', 'zsh', 'console'],
  xml: ['html', 'svg', 'vue'],
  yaml: ['yml'],
  markdown: ['md'],
  cpp: ['c++', 'cc'],
});

export default function rehypeHighlightLite() {
  return (tree: Root): void => {
    visit(tree, 'element', (node: Element, _index, parent) => {
      if (node.tagName !== 'code' || !parent || parent.type !== 'element' || parent.tagName !== 'pre') {
        return;
      }

      const rawClasses = node.properties?.className;
      const classes = Array.isArray(rawClasses) ? rawClasses.map(String) : [];
      const lang = classes.find((cls) => cls.startsWith('language-'))?.slice('language-'.length);
      if (!lang || !lowlight.registered(lang)) return;

      const codeText = toText(parent);
      if (codeText.length > 50000) return;

      const result = lowlight.highlight(lang, codeText);
      node.children = result.children as Element['children'];
      node.properties = {
        ...node.properties,
        className: [...classes, 'hljs'],
      };
    });
  };
}
