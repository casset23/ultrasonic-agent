import { useState } from 'react';

interface RecordingModalProps {
  isOpen: boolean;
  isRecording: boolean;
  transcriptPreview: string;
  recordingScript: string;
  recordingTick: number;
  onMinimize: () => void;
  onTranscriptPreviewChange: (value: string) => void;
  onRecordingScriptChange: (value: string) => void;
  onSimulateScript: () => void;
  onClearTranscript: () => void;
  onSyncFromMainTranscript: () => void;
}

export function RecordingModal({
  isOpen,
  isRecording,
  transcriptPreview,
  recordingScript,
  recordingTick,
  onMinimize,
  onTranscriptPreviewChange,
  onRecordingScriptChange,
  onSimulateScript,
  onClearTranscript,
  onSyncFromMainTranscript,
}: RecordingModalProps) {
  if (!isOpen) return null;

  return (
    <div className="recording-modal-backdrop" role="dialog" aria-modal="true">
      <section className="recording-modal card">
        <div className="recording-modal-header">
          <div>
            <p className="eyebrow">语音转写框架</p>
            <h2>录音与实时转写窗口</h2>
            <p className="subtitle">点击主界面开始记录后会直接调用电脑麦克风，并通过讯飞实时识别回写到下方区域。</p>
          </div>
          <div className="recording-modal-actions">
            <button onClick={onMinimize}>{isRecording ? '收起' : '返回首页'}</button>
          </div>
        </div>

        <div className="recording-live-card">
          <div className="recording-live-head">
            <strong>{isRecording ? '正在说话' : '录音窗口已收起'}</strong>
            <span>转写更新次数：{recordingTick}</span>
          </div>
          <div className="recording-wave-row">
            <span className="recording-dot" />
            <span className="recording-dot" />
            <span className="recording-dot" />
            <em>{isRecording ? '正在使用电脑麦克风进行讯飞实时识别。' : '你可以回到首页继续观察录音状态和生成结果。'}</em>
          </div>
          <textarea
            className="recording-live-textarea"
            value={transcriptPreview}
            onChange={(event: any) => onTranscriptPreviewChange(event.target.value)}
            placeholder="这里实时显示讯飞语音识别文本。"
          />
        </div>

        <div className="recording-modal-grid">
          <div className="recording-script-card">
            <div className="panel-title"><h2>模拟医生说话脚本</h2><span>按更接近真实场景的时间间隔逐句写入并触发流程</span></div>
            <textarea value={recordingScript} onChange={(event: any) => onRecordingScriptChange(event.target.value)} placeholder="一行一句，例如：开始记录" />
            <div className="recording-modal-actions">
              <button className="primary" onClick={onSimulateScript}>开始模拟说话</button>
              <button onClick={onClearTranscript}>清空转写窗口</button>
              <button onClick={onSyncFromMainTranscript}>同步主界面文本</button>
            </div>
          </div>

          <div className="recording-script-card">
            <div className="panel-title"><h2>讯飞接入说明</h2><span>真实麦克风实时识别</span></div>
            <ul className="recording-checklist">
              <li>点击主界面开始记录后，会直接启动电脑麦克风和讯飞识别</li>
              <li>点击“收起”可回到首页继续观察，不会中断录音</li>
              <li>命令词采用严格匹配：开始记录、结束记录、写入系统</li>
              <li>模板名说完后，紧接着口述检查内容</li>
              <li>结束记录后自动触发生成；医生确认后说写入系统触发点击器</li>
            </ul>
          </div>
        </div>
      </section>
    </div>
  );
}
