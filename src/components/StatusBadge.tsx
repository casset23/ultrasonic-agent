import type { AppStatus } from '../core/types';

const statusLabelMap: Record<AppStatus, string> = {
  'waiting-template': '待选择模板',
  'template-loaded': '已加载模板',
  recording: '正在记录',
  generating: '正在生成',
  reviewing: '待审核',
  pasting: '正在粘贴',
  pasted: '已粘贴',
  error: '错误状态',
};

interface StatusBadgeProps {
  status: AppStatus;
}

export function StatusBadge({ status }: StatusBadgeProps) {
  return <span className={`status-badge status-${status}`}>{statusLabelMap[status]}</span>;
}
