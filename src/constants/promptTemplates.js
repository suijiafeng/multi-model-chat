// 空状态的内置 Prompt 模板（非演示模式）。
// 模板只填入草稿，用户补全内容后再发送。
import { Languages, Code2, PenLine, Lightbulb } from 'lucide-react';

const TEMPLATES = [
  { id: 'translate', icon: Languages },
  { id: 'code', icon: Code2 },
  { id: 'polish', icon: PenLine },
  { id: 'brainstorm', icon: Lightbulb },
];

// 文案走 i18n（tpl.<id>.title / tpl.<id>.prompt），随语言切换
export const getPromptTemplates = (t) =>
  TEMPLATES.map(({ id, icon }) => ({
    id,
    icon,
    title: t(`tpl.${id}.title`),
    prompt: t(`tpl.${id}.prompt`),
    prefill: true,
  }));
