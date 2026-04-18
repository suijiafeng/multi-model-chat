import { Languages, Code2, ArrowLeftRight, Layers, type LucideIcon } from 'lucide-react';

export interface PromptTemplateItem {
  id: string;
  icon: LucideIcon;
  title: string;
  prompt: string;
  prefill: true;
}

const TEMPLATES: ReadonlyArray<{ id: string; icon: LucideIcon }> = [
  { id: 'code', icon: Code2 },
  { id: 'polish', icon: ArrowLeftRight },
  { id: 'translate', icon: Languages },
  { id: 'brainstorm', icon: Layers },
];

export const getPromptTemplates = (t: (key: string) => string): PromptTemplateItem[] =>
  TEMPLATES.map(({ id, icon }) => ({
    id,
    icon,
    title: t(`tpl.${id}.title`),
    prompt: t(`tpl.${id}.prompt`),
    prefill: true,
  }));
