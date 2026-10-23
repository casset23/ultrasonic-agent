import type { ReportTemplate } from '../core/types';

interface TemplateListProps {
  templates: ReportTemplate[];
  selectedTemplateId?: string;
  searchText?: string;
  total?: number;
  loading?: boolean;
  onSearchChange?: (value: string) => void;
  onSelect: (template: ReportTemplate) => void;
}

export function TemplateList({
  templates,
  selectedTemplateId,
  searchText = '',
  total = templates.length,
  loading = false,
  onSearchChange,
  onSelect,
}: TemplateListProps) {
  return (
    <aside className="template-list card">
      <div className="panel-title">
        <h2>模板库</h2>
        <span>{loading ? '加载中' : `显示 ${templates.length} / 共 ${total} 个`}</span>
      </div>

      {onSearchChange && (
        <label className="template-search">
          <span>搜索真实模板</span>
          <input
            value={searchText}
            onChange={(event: any) => onSearchChange(event.target.value)}
            placeholder="甲状腺 / PTCD / 膀胱"
          />
        </label>
      )}

      <div className="template-items">
        {templates.map((template) => (
          <button
            className={`template-item ${template.id === selectedTemplateId ? 'active' : ''}`}
            key={template.id}
            onClick={() => onSelect(template)}
          >
            <strong>{template.name}</strong>
            <small>
              {[
                template.categoryCode ? `分类 ${template.categoryCode}` : '',
                template.templateType || '',
                template.needsReview ? '需复核' : '',
              ].filter(Boolean).join(' / ') || template.aliases.join(' / ')}
            </small>
          </button>
        ))}
      </div>
    </aside>
  );
}
