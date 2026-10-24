import type { ReportTemplate } from '../core/types';

interface TemplateFieldsProps {
  template: ReportTemplate | null;
}

export function TemplateFields({ template }: TemplateFieldsProps) {
  if (!template) {
    return (
      <section className="template-fields card">
        <h2>模板字段</h2>
        <p>请选择模板后查看字段定义。</p>
      </section>
    );
  }

  return (
    <section className="template-fields card">
      <div className="panel-title">
        <h2>模板字段</h2>
        <span>{template.name}</span>
      </div>

      <div className="field-chips">
        {template.fields.map((field) => (
          <span className={`field-chip ${field.required ? 'required' : ''}`} key={field.key}>
            {field.key}
            {field.required ? ' *' : ''}
          </span>
        ))}
      </div>
    </section>
  );
}
