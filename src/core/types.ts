export type AppStatus =
  | 'waiting-template'
  | 'template-loaded'
  | 'recording'
  | 'generating'
  | 'reviewing'
  | 'pasting'
  | 'pasted'
  | 'error';

export interface ReportTemplateField {
  key: string;
  required: boolean;
  examples?: string[];
  unit?: string;
}

export interface ReportTemplate {
  id: string;
  name: string;
  aliases: string[];
  findingTemplate: string;
  conclusionTemplate: string;
  fields: ReportTemplateField[];
  sourceTemplateId?: string;
  categoryCode?: string;
  templateType?: string;
  needsReview?: boolean;
}

export interface ModelReportResult {
  template_name: string;
  fields: Record<string, string>;
  finding: string;
  conclusion: string;
  missing_fields: string[];
  warnings: string[];
}
