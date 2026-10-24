import { reportTemplates } from '../data/templates';
import type { ReportTemplate } from './types';

export function matchTemplate(input: string): ReportTemplate | null {
  const normalized = input.trim().replace(/\s+/g, '');

  if (!normalized) {
    return null;
  }

  return (
    reportTemplates.find((template) =>
      [template.name, ...template.aliases].some((alias) => normalized.includes(alias)),
    ) ?? null
  );
}
