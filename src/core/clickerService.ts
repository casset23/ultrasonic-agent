import type { ModelReportResult } from './types';

export async function pasteReportToHospitalSystem(result: Pick<ModelReportResult, 'finding' | 'conclusion'>) {
  if (!window.ultrasonicAgent) {
    await navigator.clipboard.writeText(`${result.finding}\n\n${result.conclusion}`);
    return {
      ok: true,
      message: '当前运行在浏览器预览环境，已复制到剪贴板。',
    };
  }

  return window.ultrasonicAgent.pasteReport({
    finding: result.finding,
    conclusion: result.conclusion,
  });
}
