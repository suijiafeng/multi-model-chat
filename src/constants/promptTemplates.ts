import { Languages, Code2, PenLine, Lightbulb, type LucideIcon } from 'lucide-react';

export interface PromptTemplateItem {
  id: string;
  icon: LucideIcon;
  title: string;
  prompt: string;
  prefill: true;
}

const TEMPLATES: ReadonlyArray<{ id: string; icon: LucideIcon }> = [
  { id: 'translate', icon: Languages },
  { id: 'code', icon: Code2 },
  { id: 'polish', icon: PenLine },
  { id: 'brainstorm', icon: Lightbulb },
];

export const getPromptTemplates = (t: (key: string) => string): PromptTemplateItem[] =>
  TEMPLATES.map(({ id, icon }) => ({
    id,
    icon,
    title: t(`tpl.${id}.title`),
    prompt: t(`tpl.${id}.prompt`),
    prefill: true,
  }));
