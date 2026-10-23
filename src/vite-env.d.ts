declare module '*.css';

type AnyObject = Record<string, any>;

interface GenerateReportPayload {
  templateName: string;
  doctorSpeech: string;
}

interface ModelReportLike {
  finding: string;
  conclusion: string;
  warnings: string[];
  missing_fields: string[];
}

interface GenerateReportResponse {
  ok: boolean;
  result?: any;
  template?: any;
  raw?: unknown;
  message?: string;
  warnings?: string[];
}

interface SearchTemplatesResponse {
  templates: any[];
  total: number;
}

interface XfyunConnectionResponse {
  ok: boolean;
  message?: string;
  connection?: {
    appId: string;
    url: string;
    hotwords: string[];
  };
}

interface XfyunDebugLogResponse {
  ok: boolean;
  path: string;
}

interface UltrasonicAgentApi {
  loadClickerConfig: () => Promise<any>;
  saveClickerConfig: (config: any) => Promise<any>;
  saveClickerProfiles?: (payload: any) => Promise<any>;
  loadClickerProfiles?: () => Promise<any>;
  listClickerProfiles: () => Promise<any>;
  saveClickerProfile: (payload: any) => Promise<any>;
  selectClickerProfile: (profileName: string) => Promise<any>;
  detectBindWindow?: (payload: any) => Promise<any>;
  detectTargetWindow: (payload: any) => Promise<any>;
  bindWindowFromCursor: () => Promise<any>;
  captureMousePosition: () => Promise<any>;
  runPythonClicker?: (payload: any) => Promise<any>;
  getLastPythonClickerResult?: () => Promise<any>;
  copyToClipboard?: (text: string) => Promise<{ ok: boolean }>;
  pasteReport: (payload: { finding: string; conclusion: string }) => Promise<any>;
  testConfirmPoint: () => Promise<any>;
  generateReport: (payload: GenerateReportPayload) => Promise<GenerateReportResponse>;
  searchTemplates: (payload: { keyword: string; limit: number }) => Promise<SearchTemplatesResponse>;
  createXfyunConnection: () => Promise<XfyunConnectionResponse>;
  appendXfyunDebugLog: (entry: string) => Promise<XfyunDebugLogResponse>;
  clearXfyunDebugLog: () => Promise<XfyunDebugLogResponse>;
  moveFloatingWindow: (payload: { deltaX: number; deltaY: number }) => Promise<any>;
  restoreFromFloatingWindow: () => Promise<any>;
  minimizeToFloatingWindow: () => Promise<any>;
  openHospitalMockWindow: () => Promise<any>;
  openClickerSettingsWindow: () => Promise<any>;
}

declare global {
  interface Window {
    ultrasonicAgent?: UltrasonicAgentApi;
  }
}

export {};
