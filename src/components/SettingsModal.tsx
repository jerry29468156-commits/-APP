import React, { useEffect, useState } from 'react';
import { ExternalLink, Lock, RotateCcw, X } from 'lucide-react';
import {
  BUILTIN_DEFAULT_SPREADSHEET_ID,
  STORAGE_KEY_SPREADSHEET_ID,
  getSpreadsheetIdSource,
} from '../types';

interface SettingsModalProps {
  open: boolean;
  currentSpreadsheetId: string;
  pendingQueueCount: number;
  onClose: () => void;
  onSaveSpreadsheetId: (newId: string) => void;
  onDiscardPendingQueue: () => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  currentSpreadsheetId,
  pendingQueueCount,
  onClose,
  onSaveSpreadsheetId,
  onDiscardPendingQueue,
}) => {
  const [inputValue, setInputValue] = useState(currentSpreadsheetId);
  const [error, setError] = useState<string | null>(null);
  const hasPending = pendingQueueCount > 0;

  useEffect(() => {
    if (open) {
      setInputValue(currentSpreadsheetId);
      setError(null);
    }
  }, [open, currentSpreadsheetId]);

  if (!open) return null;

  const source = getSpreadsheetIdSource();
  const sourceLabel =
    source === 'localStorage'
      ? '本機設定 (localStorage)'
      : source === 'env'
      ? '環境變數 (VITE_DEFAULT_SPREADSHEET_ID)'
      : '內建預設值';

  const extractId = (raw: string): string => {
    const trimmed = raw.trim();
    const urlMatch = trimmed.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
    return urlMatch ? urlMatch[1] : trimmed;
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (hasPending) return;
    const cleaned = extractId(inputValue);
    if (!cleaned || cleaned.length < 10) {
      setError('請輸入有效的 Google Spreadsheet ID 或試算表網址。');
      return;
    }
    try {
      window.localStorage.setItem(STORAGE_KEY_SPREADSHEET_ID, cleaned);
    } catch {
      // Ignore storage failures
    }
    onSaveSpreadsheetId(cleaned);
    onClose();
  };

  const handleReset = () => {
    if (hasPending) return;
    try {
      window.localStorage.removeItem(STORAGE_KEY_SPREADSHEET_ID);
    } catch {
      // Ignore
    }
    const envId = (
      import.meta.env.VITE_DEFAULT_SPREADSHEET_ID as string | undefined
    )?.trim();
    const fallback = envId || BUILTIN_DEFAULT_SPREADSHEET_ID;
    setInputValue(fallback);
    onSaveSpreadsheetId(fallback);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 backdrop-blur-[2px] p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="w-full max-w-lg rounded-xl bg-white border border-slate-200 shadow-xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100">
          <div>
            <h2 className="text-base font-semibold text-slate-900">試算表設定</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              優先順序：localStorage &gt; 環境變數 &gt; 內建預設 ID
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] min-w-[40px] -mr-2 flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100"
            aria-label="關閉設定"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          {hasPending && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900 space-y-2">
              <div className="flex items-center gap-2 font-semibold">
                <Lock className="h-4 w-4 shrink-0" />
                目前尚有 {pendingQueueCount} 筆待同步資料，禁止修改 Spreadsheet ID
              </div>
              <p className="text-amber-800 leading-relaxed">
                請先點擊畫面上方的「重新連線」將待同步資料寫回原試算表，或明確捨棄佇列後再切換試算表。
              </p>
              <button
                type="button"
                onClick={onDiscardPendingQueue}
                className="min-h-[36px] px-3 rounded-md border border-amber-300 bg-white text-amber-900 font-semibold hover:bg-amber-100 transition-colors"
              >
                捨棄待同步佇列（{pendingQueueCount} 筆）
              </button>
            </div>
          )}

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label
                htmlFor="spreadsheet-id-input"
                className="text-sm font-medium text-slate-800"
              >
                目標 Google Spreadsheet ID
              </label>
              <span className="text-xs text-slate-500">目前來源：{sourceLabel}</span>
            </div>
            <input
              id="spreadsheet-id-input"
              type="text"
              value={inputValue}
              onChange={(e) => {
                setInputValue(e.target.value);
                setError(null);
              }}
              disabled={hasPending}
              placeholder="輸入 Spreadsheet ID 或完整試算表網址"
              className="num w-full min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-slate-900 focus:outline-none disabled:bg-slate-100 disabled:text-slate-500"
            />
            {error && <p className="mt-1.5 text-xs text-red-600">{error}</p>}
            <p className="mt-1.5 text-xs text-slate-500">
              預設試算表 ID：
              <span className="num text-slate-700">
                {BUILTIN_DEFAULT_SPREADSHEET_ID}
              </span>
            </p>
          </div>

          <div className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-600">
            <span>在 Google 試算表中開啟目前檔案</span>
            <a
              href={`https://docs.google.com/spreadsheets/d/${encodeURIComponent(
                currentSpreadsheetId
              )}/edit`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 font-semibold text-slate-900 hover:underline whitespace-nowrap"
            >
              前往試算表
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={handleReset}
              disabled={hasPending}
              className="min-h-[44px] px-3.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5 disabled:opacity-40"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              恢復預設 ID
            </button>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[44px] px-4 rounded-lg border border-slate-300 bg-white text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                取消
              </button>
              <button
                type="submit"
                disabled={hasPending}
                className="min-h-[44px] px-4 rounded-lg bg-slate-900 text-white text-sm font-semibold hover:bg-slate-800 disabled:opacity-40"
              >
                儲存並重新載入
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
