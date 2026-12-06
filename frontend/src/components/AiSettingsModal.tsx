import React, { useState } from 'react';
import { KeyRound, X } from 'lucide-react';
import type { AiProvider, AiRuntimeSettings } from '../types/erd';

interface AiSettingsModalProps {
  isOpen: boolean;
  settings: AiRuntimeSettings;
  backendDefaultProvider: string;
  onClose: () => void;
  onSave: (next: AiRuntimeSettings) => void;
}

export const AiSettingsModal: React.FC<AiSettingsModalProps> = ({
  isOpen,
  settings,
  backendDefaultProvider,
  onClose,
  onSave,
}) => {
  const [provider, setProvider] = useState<AiProvider>(settings.provider);
  const [apiKey, setApiKey] = useState(settings.apiKey);
  const [aiModel, setAiModel] = useState(settings.aiModel);
  const [preserveEditedOnRescan, setPreserveEditedOnRescan] = useState(
    settings.preserveEditedOnRescan,
  );

  if (!isOpen) return null;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h3>
            <KeyRound size={17} /> Cấu hình AI Trích Xuất
          </h3>
          <button type="button" className="btn-icon" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <p className="modal-desc">
          Backend hiện tại mặc định dùng provider: <strong>{backendDefaultProvider}</strong>. Nếu
          chưa cấu hình API key trong <code>backend/.env</code>, hệ thống tự dùng bộ chuẩn hóa
          cục bộ (<code>heuristic-local-v1</code>) hoặc bạn có thể nhập API key tạm thời cho phiên
          làm việc này.
        </p>

        <div className="form-field">
          <label>AI Provider</label>
          <select value={provider} onChange={(e) => setProvider(e.target.value as AiProvider)}>
            <option value="auto">Tự động (Auto detect từ key / .env)</option>
            <option value="openai">OpenAI / OpenAI-Compatible</option>
            <option value="gemini">Google Gemini</option>
            <option value="heuristic">Offline Local (Heuristic — không tốn token)</option>
          </select>
        </div>

        <div className="form-field">
          <label>API Key (tùy chọn — chỉ lưu trong session trình duyệt)</label>
          <input
            type="password"
            placeholder="sk-... hoặc AIza..."
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
          />
        </div>

        <div className="form-field">
          <label>Tên Model (tùy chọn)</label>
          <input
            type="text"
            placeholder="VD: gpt-4o-mini hoặc gemini-2.0-flash"
            value={aiModel}
            onChange={(e) => setAiModel(e.target.value)}
          />
        </div>

        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={preserveEditedOnRescan}
            onChange={(e) => setPreserveEditedOnRescan(e.target.checked)}
          />
          Giữ nguyên các thẻ đã tự chỉnh sửa (<code>edited</code>) khi quét AI lại
        </label>

        <div className="modal-footer">
          <button type="button" className="btn-ghost-sm" onClick={onClose}>
            Đóng
          </button>
          <button
            type="button"
            className="btn-primary-sm"
            onClick={() => {
              onSave({ provider, apiKey, aiModel, preserveEditedOnRescan });
              onClose();
            }}
          >
            Áp dụng cấu hình
          </button>
        </div>
      </div>
    </div>
  );
};
