import { ResumeDocument } from './template.types';
import { TEMPLATE_REGISTRY } from './resume-templates';

export function renderTemplate(doc: ResumeDocument): string {
  const template = doc.template ?? 'classic';
  const render = TEMPLATE_REGISTRY[template] ?? TEMPLATE_REGISTRY['classic'];
  return render(doc);
}

export { TEMPLATE_REGISTRY };
