import React from 'react';
import { AlertTriangle, X } from 'lucide-react';
import type { ConflictDetail } from '../types';

interface ConfirmModalProps {
  open: boolean;
  title: string;
  description: string;
  details?: string[];
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'default' | 'danger' | 'warning';
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export const ConfirmModal: React.FC<ConfirmModalProps> = ({
  open,
  title,
  description,
  details,
  confirmLabel = '確認執行',
  cancelLabel = '取消',
  tone = 'default',
  busy = false,
  onConfirm,
  onCancel,
}) => {
  if (!open) return null;

  const confirmBtnClass =
    tone === 'danger'
      ? 'bg-red-700 hover:bg-red-800 text-white'
      : tone === 'warning'
      ? 'bg-amber-700 hover:bg-amber-800 text-white'
      : 'bg-slate-900 hover:bg-slate-800 text-white';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 backdrop-blur-[2px] p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-modal-title"
    >
      <div className="w-full max-w-md rounded-xl bg-white border border-slate-200 shadow-xl overflow-hidden">
        <div className="flex items-start justify-between gap-4 px-5 pt-5 pb-3">
          <div className="flex items-start gap-3">
            {tone !== 'default' && (
              <div
                className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${
                  tone === 'danger'
                    ? 'bg-red-50 text-red-700'
                    : 'bg-amber-50 text-amber-700'
                }`}
              >
                <AlertTriangle className="h-5 w-5" />
              </div>
            )}
            <div>
              <h3
                id="confirm-modal-title"
                className="text-base font-semibold text-slate-900"
              >
                {title}
              </h3>
              <p className="mt-1.5 text-sm text-slate-600 leading-relaxed">
                {description}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            className="min-h-[40px] min-w-[40px] -mr-2 -mt-2 flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors"
            aria-label="關閉"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {details && details.length > 0 && (
          <div className="mx-5 my-2 rounded-lg bg-slate-50 border border-slate-200 px-3.5 py-2.5 text-xs text-slate-700 space-y-1">
            {details.map((line, i) => (
              <div key={i} className="leading-relaxed">
                {line}
              </div>
            ))}
          </div>
        )}

        <div className="flex items-center justify-end gap-2.5 px-5 py-4 bg-slate-50/70 border-t border-slate-100 mt-3">
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            className="min-h-[44px] px-4 rounded-lg border border-slate-300 bg-white text-sm font-medium text-slate-700 hover:bg-slate-50 transition-colors disabled:opacity-50 whitespace-nowrap"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={busy}
            className={`min-h-[44px] px-4 rounded-lg text-sm font-semibold transition-colors disabled:opacity-50 whitespace-nowrap ${confirmBtnClass}`}
          >
            {busy ? '處理中...' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
};

interface ConflictModalProps {
  conflict: ConflictDetail | null;
  busy?: boolean;
  onForceOverwrite: () => void;
  onDiscardAndReload: () => void;
}

export const ConflictModal: React.FC<ConflictModalProps> = ({
  conflict,
  busy = false,
  onForceOverwrite,
  onDiscardAndReload,
}) => {
  if (!conflict) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 backdrop-blur-[2px] p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="w-full max-w-lg rounded-xl bg-white border border-slate-200 shadow-xl overflow-hidden">
        <div className="px-5 pt-5 pb-3 border-b border-slate-100">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-amber-100 text-amber-800">
              <AlertTriangle className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-base font-semibold text-slate-900">
                {conflict.title}
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                為避免覆寫其他裝置的修改，系統已暫停此操作
              </p>
            </div>
          </div>
        </div>

        <div className="px-5 py-4 space-y-3.5">
          <p className="text-sm text-slate-700 leading-relaxed">
            {conflict.description}
          </p>

          <div className="grid grid-cols-1 gap-2.5 text-xs">
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <div className="font-semibold text-slate-500 mb-1">
                目前雲端試算表最新內容
              </div>
              <div className="text-slate-900 font-medium break-words">
                {conflict.cloudSummary}
              </div>
            </div>
            <div className="rounded-lg border border-slate-900/20 bg-white p-3">
              <div className="font-semibold text-slate-700 mb-1">
                本機預計送出的變更
              </div>
              <div className="text-slate-900 font-medium break-words">
                {conflict.localSummary}
              </div>
            </div>
          </div>
        </div>

        <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-2.5 px-5 py-4 bg-slate-50 border-t border-slate-100">
          <button
            type="button"
            onClick={onDiscardAndReload}
            disabled={busy}
            className="min-h-[44px] px-4 rounded-lg border border-slate-300 bg-white text-sm font-semibold text-slate-800 hover:bg-slate-100 transition-colors disabled:opacity-50"
          >
            放棄並重新載入雲端值
          </button>
          <button
            type="button"
            onClick={onForceOverwrite}
            disabled={busy}
            className="min-h-[44px] px-4 rounded-lg bg-amber-700 hover:bg-amber-800 text-sm font-semibold text-white transition-colors disabled:opacity-50"
          >
            {busy ? '覆寫中...' : '以本機新值覆寫'}
          </button>
        </div>
      </div>
    </div>
  );
};
