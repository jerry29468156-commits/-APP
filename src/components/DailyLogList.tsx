import React, { useEffect, useState } from 'react';
import { Pencil, Trash2, X } from 'lucide-react';
import type { DailyLogEntry, MacroValues } from '../types';
import {
  formatNum,
  recalculateLogEntryForMultiplier,
  round1,
  updatePortionDisplayForMultiplier,
  validateMacroFields,
  validateMultiplier,
} from '../utils/dateAndMath';

interface DailyLogListProps {
  logs: DailyLogEntry[];
  selectedDate: string;
  pendingRecordIds: Set<string>;
  submittingKey: string | null;
  onRequestEdit: (updated: DailyLogEntry, original: DailyLogEntry) => void;
  onRequestDelete: (entry: DailyLogEntry) => void;
}

export const DailyLogList: React.FC<DailyLogListProps> = ({
  logs,
  selectedDate,
  pendingRecordIds,
  submittingKey,
  onRequestEdit,
  onRequestDelete,
}) => {
  const [editingEntry, setEditingEntry] = useState<DailyLogEntry | null>(null);

  return (
    <section className="w-full max-w-full rounded-xl border border-slate-200 bg-white overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3.5 border-b border-slate-100">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-slate-900">當日飲食紀錄</h2>
          <p className="num text-xs text-slate-500 mt-0.5">
            {selectedDate} · 共 {logs.length} 筆
          </p>
        </div>
      </div>

      {logs.length === 0 ? (
        <div className="px-5 py-9 text-center">
          <p className="text-sm font-medium text-slate-700">
            {selectedDate} 尚無飲食紀錄
          </p>
          <p className="mt-1 text-xs text-slate-500 break-words">
            從下方「常用食物與菜單」快選或手動輸入，即可寫入 Daily_Log 並即時統計。
          </p>
        </div>
      ) : (
        <>
          {/* Wide Desktop Multi-Column Table (>= 1024px ONLY) */}
          <div className="hidden lg:block w-full max-w-full overflow-hidden">
            <table className="w-full table-auto text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/80 text-[11px] font-semibold text-slate-500">
                  <th className="py-2.5 pl-4 pr-2 whitespace-nowrap">時間</th>
                  <th className="py-2.5 px-2">品名與份量</th>
                  <th className="py-2.5 px-2 text-right whitespace-nowrap">
                    熱量
                  </th>
                  <th className="py-2.5 px-2 text-right whitespace-nowrap">
                    蛋白質
                  </th>
                  <th className="py-2.5 px-2 text-right whitespace-nowrap">
                    碳水
                  </th>
                  <th className="py-2.5 px-2 text-right whitespace-nowrap">
                    脂肪
                  </th>
                  <th className="py-2.5 pl-2 pr-4 text-right whitespace-nowrap">
                    操作
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {logs.map((entry) => {
                  const isPending = pendingRecordIds.has(entry.record_id);
                  return (
                    <tr
                      key={entry.record_id}
                      className="hover:bg-slate-50/70 transition-colors"
                    >
                      <td className="num py-3 pl-4 pr-2 text-xs text-slate-500 whitespace-nowrap align-top">
                        {entry.time || '--:--'}
                      </td>
                      <td className="py-3 px-2 align-top min-w-0">
                        <div className="font-medium text-slate-900 leading-snug break-words">
                          {entry.item_name}
                        </div>
                        <div className="text-xs text-slate-500 mt-0.5 flex flex-wrap items-center gap-1.5 break-words">
                          <span>{entry.portion}</span>
                          {isPending && (
                            <span className="text-[11px] font-semibold text-amber-800 bg-amber-100 px-1.5 py-0.5 rounded">
                              待重新授權同步（未寫入 Sheets）
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="num py-3 px-2 text-right font-semibold text-slate-900 whitespace-nowrap align-top">
                        {formatNum(entry.kcal, true)}
                      </td>
                      <td className="num py-3 px-2 text-right text-slate-700 whitespace-nowrap align-top">
                        {formatNum(entry.protein, true)}
                      </td>
                      <td className="num py-3 px-2 text-right text-slate-700 whitespace-nowrap align-top">
                        {formatNum(entry.carbs, true)}
                      </td>
                      <td className="num py-3 px-2 text-right text-slate-700 whitespace-nowrap align-top">
                        {formatNum(entry.fat, true)}
                      </td>
                      <td className="py-2.5 pl-2 pr-4 text-right whitespace-nowrap align-top">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            disabled={submittingKey !== null}
                            onClick={() => setEditingEntry(entry)}
                            className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 disabled:opacity-40"
                            title="編輯紀錄"
                            aria-label={`編輯 ${entry.item_name}`}
                          >
                            <Pencil className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            disabled={submittingKey !== null}
                            onClick={() => onRequestDelete(entry)}
                            className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-500 hover:text-red-700 hover:bg-red-50 disabled:opacity-40"
                            title="刪除紀錄"
                            aria-label={`刪除 ${entry.item_name}`}
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Adaptive 2-Row Card List (< 1024px: Mobile, Tablet, Half-Screen Split Windows) */}
          <div className="lg:hidden divide-y divide-slate-100 max-w-full">
            {logs.map((entry) => {
              const isPending = pendingRecordIds.has(entry.record_id);
              return (
                <div
                  key={entry.record_id}
                  className="px-3.5 py-3 sm:px-4 space-y-1.5 min-w-0 max-w-full"
                >
                  {/* Row 1: Time, Food Name, Edit & Delete Buttons */}
                  <div className="flex items-start justify-between gap-2 min-w-0">
                    <div className="flex items-baseline gap-2 min-w-0 flex-1">
                      <span className="num text-xs text-slate-500 shrink-0">
                        {entry.time || '--:--'}
                      </span>
                      <span className="text-sm font-semibold text-slate-900 leading-snug break-words min-w-0">
                        {entry.item_name}
                      </span>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        disabled={submittingKey !== null}
                        onClick={() => setEditingEntry(entry)}
                        className="min-h-[38px] min-w-[38px] px-2 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 inline-flex items-center justify-center gap-1 disabled:opacity-40"
                        title="編輯紀錄"
                        aria-label={`編輯 ${entry.item_name}`}
                      >
                        <Pencil className="h-3.5 w-3.5 shrink-0" />
                        <span className="hidden sm:inline">編輯</span>
                      </button>
                      <button
                        type="button"
                        disabled={submittingKey !== null}
                        onClick={() => onRequestDelete(entry)}
                        className="min-h-[38px] min-w-[38px] px-2 rounded-lg border border-red-200 bg-white text-xs font-semibold text-red-700 hover:bg-red-50 inline-flex items-center justify-center gap-1 disabled:opacity-40"
                        title="刪除紀錄"
                        aria-label={`刪除 ${entry.item_name}`}
                      >
                        <Trash2 className="h-3.5 w-3.5 shrink-0" />
                        <span className="hidden sm:inline">刪除</span>
                      </button>
                    </div>
                  </div>

                  {/* Row 2: Portion + Calories / Protein / Carbs / Fat (auto-wrapping, zero horizontal scroll) */}
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs min-w-0">
                    <span className="text-slate-500 break-words">
                      {entry.portion}
                    </span>
                    <span className="num font-bold text-slate-900 whitespace-nowrap">
                      {formatNum(entry.kcal, true)} kcal
                    </span>
                    <span className="num text-slate-600 whitespace-nowrap">
                      蛋 {formatNum(entry.protein, true)}g
                    </span>
                    <span className="num text-slate-600 whitespace-nowrap">
                      碳 {formatNum(entry.carbs, true)}g
                    </span>
                    <span className="num text-slate-600 whitespace-nowrap">
                      脂 {formatNum(entry.fat, true)}g
                    </span>
                  </div>

                  {isPending && (
                    <div className="pt-0.5">
                      <span className="inline-block text-[11px] font-semibold text-amber-800 bg-amber-100 px-2 py-0.5 rounded">
                        待重新授權同步（未寫入 Sheets）
                      </span>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </>
      )}

      {editingEntry && (
        <EditLogModal
          entry={editingEntry}
          onClose={() => setEditingEntry(null)}
          onSubmit={(updated) => {
            const orig = editingEntry;
            setEditingEntry(null);
            onRequestEdit(updated, orig);
          }}
        />
      )}
    </section>
  );
};

interface EditLogModalProps {
  entry: DailyLogEntry;
  onClose: () => void;
  onSubmit: (updated: DailyLogEntry) => void;
}

const EditLogModal: React.FC<EditLogModalProps> = ({
  entry,
  onClose,
  onSubmit,
}) => {
  const safeInitialMult =
    Number.isFinite(entry.multiplier) && entry.multiplier > 0
      ? entry.multiplier
      : 1;

  const [itemName, setItemName] = useState(entry.item_name);
  const [time, setTime] = useState(entry.time || '12:00');
  const [portion, setPortion] = useState(entry.portion);
  const [multiplierStr, setMultiplierStr] = useState(String(safeInitialMult));
  const [kcalStr, setKcalStr] = useState(String(entry.kcal));
  const [proteinStr, setProteinStr] = useState(String(entry.protein));
  const [carbsStr, setCarbsStr] = useState(String(entry.carbs));
  const [fatStr, setFatStr] = useState(String(entry.fat));

  // Baseline tracks the entry's own values + multiplier; manual edits reset baseline
  const [baselineMacros, setBaselineMacros] = useState<MacroValues>({
    kcal: entry.kcal,
    protein: entry.protein,
    carbs: entry.carbs,
    fat: entry.fat,
  });
  const [baselineMult, setBaselineMult] = useState<number>(safeInitialMult);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setError(null);
  }, [entry.record_id]);

  const handleMultiplierChange = (nextRaw: string) => {
    setMultiplierStr(nextRaw);
    const nextNum = Number(nextRaw);
    if (!Number.isFinite(nextNum) || nextNum <= 0) return;

    // Strictly calculate from THIS record's baseline values only (never reading Food_Presets)
    const recalc = recalculateLogEntryForMultiplier(
      baselineMacros,
      baselineMult,
      nextNum
    );
    setKcalStr(String(recalc.kcal));
    setProteinStr(String(recalc.protein));
    setCarbsStr(String(recalc.carbs));
    setFatStr(String(recalc.fat));
    setPortion((prev) => updatePortionDisplayForMultiplier(prev, nextNum));
  };

  // Manual tweak becomes the new baseline for future multiplier changes
  const handleManualMacroChange = (
    field: keyof MacroValues,
    valueStr: string
  ) => {
    if (field === 'kcal') setKcalStr(valueStr);
    if (field === 'protein') setProteinStr(valueStr);
    if (field === 'carbs') setCarbsStr(valueStr);
    if (field === 'fat') setFatStr(valueStr);

    const nextMult = Number(multiplierStr);
    const safeMult =
      Number.isFinite(nextMult) && nextMult > 0 ? nextMult : baselineMult;
    const nextBaseline: MacroValues = {
      kcal: Number(field === 'kcal' ? valueStr : kcalStr) || 0,
      protein: Number(field === 'protein' ? valueStr : proteinStr) || 0,
      carbs: Number(field === 'carbs' ? valueStr : carbsStr) || 0,
      fat: Number(field === 'fat' ? valueStr : fatStr) || 0,
    };
    setBaselineMacros(nextBaseline);
    setBaselineMult(safeMult);
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!itemName.trim()) {
      setError('請輸入品名');
      return;
    }
    if (!/^\d{2}:\d{2}$/.test(time.trim())) {
      setError('時間格式必須為 24 小時制 HH:mm（例如 08:30）');
      return;
    }

    const multNum = Number(multiplierStr);
    const multErr = validateMultiplier(multNum);
    if (multErr) {
      setError(multErr);
      return;
    }

    const macros: MacroValues = {
      kcal: Number(kcalStr),
      protein: Number(proteinStr),
      carbs: Number(carbsStr),
      fat: Number(fatStr),
    };
    const macroErr = validateMacroFields(macros);
    if (macroErr) {
      setError(macroErr);
      return;
    }

    onSubmit({
      ...entry,
      time: time.trim(),
      item_name: itemName.trim(),
      portion:
        portion.trim() ||
        updatePortionDisplayForMultiplier(entry.portion, multNum),
      kcal: round1(macros.kcal),
      protein: round1(macros.protein),
      carbs: round1(macros.carbs),
      fat: round1(macros.fat),
      multiplier: round1(multNum),
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 backdrop-blur-[2px] p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="w-full max-w-lg max-h-[90vh] flex flex-col rounded-xl bg-white border border-slate-200 shadow-xl overflow-hidden">
        <div className="flex items-center justify-between gap-2 px-5 py-4 border-b border-slate-100 shrink-0">
          <div className="min-w-0">
            <h3 className="text-base font-semibold text-slate-900">
              編輯飲食紀錄
            </h3>
            <p className="text-xs text-slate-500 mt-0.5 break-words">
              調整倍率時僅依本筆原數值等比換算，不受食材庫後續修改影響
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] min-w-[40px] -mr-2 flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 shrink-0"
            aria-label="關閉"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSave} className="p-5 space-y-4 overflow-y-auto">
          {error && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700 font-medium break-words">
              {error}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2 min-w-0">
              <label className="block text-xs font-medium text-slate-700 mb-1">
                食物名稱
              </label>
              <input
                type="text"
                value={itemName}
                onChange={(e) => setItemName(e.target.value)}
                className="w-full min-w-0 min-h-[44px] rounded-lg border border-slate-300 px-3 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                required
              />
            </div>
            <div className="min-w-0">
              <label className="block text-xs font-medium text-slate-700 mb-1">
                時間 (HH:mm)
              </label>
              <input
                type="text"
                value={time}
                onChange={(e) => setTime(e.target.value)}
                placeholder="12:30"
                className="num w-full min-w-0 min-h-[44px] rounded-lg border border-slate-300 px-3 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="min-w-0">
              <label className="block text-xs font-medium text-slate-700 mb-1">
                份量倍率 (0.1–10)
              </label>
              <input
                type="number"
                inputMode="decimal"
                step="0.1"
                min="0.1"
                max="10"
                value={multiplierStr}
                onChange={(e) => handleMultiplierChange(e.target.value)}
                className="num w-full min-w-0 min-h-[44px] rounded-lg border border-slate-900/40 bg-slate-50 px-3 text-sm font-semibold text-slate-900 focus:bg-white focus:border-slate-900 focus:outline-none"
              />
            </div>
            <div className="sm:col-span-2 min-w-0">
              <label className="block text-xs font-medium text-slate-700 mb-1">
                份量顯示文字
              </label>
              <input
                type="text"
                value={portion}
                onChange={(e) => setPortion(e.target.value)}
                className="w-full min-w-0 min-h-[44px] rounded-lg border border-slate-300 px-3 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <div className="min-w-0">
              <label className="block text-xs font-medium text-slate-700 mb-1">
                熱量 (kcal)
              </label>
              <input
                type="number"
                inputMode="decimal"
                step="0.1"
                min="0"
                value={kcalStr}
                onChange={(e) => handleManualMacroChange('kcal', e.target.value)}
                className="num w-full min-w-0 min-h-[44px] rounded-lg border border-slate-300 px-3 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
              />
            </div>
            <div className="min-w-0">
              <label className="block text-xs font-medium text-slate-700 mb-1">
                蛋白質 (g)
              </label>
              <input
                type="number"
                inputMode="decimal"
                step="0.1"
                min="0"
                value={proteinStr}
                onChange={(e) =>
                  handleManualMacroChange('protein', e.target.value)
                }
                className="num w-full min-w-0 min-h-[44px] rounded-lg border border-slate-300 px-3 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
              />
            </div>
            <div className="min-w-0">
              <label className="block text-xs font-medium text-slate-700 mb-1">
                碳水 (g)
              </label>
              <input
                type="number"
                inputMode="decimal"
                step="0.1"
                min="0"
                value={carbsStr}
                onChange={(e) =>
                  handleManualMacroChange('carbs', e.target.value)
                }
                className="num w-full min-w-0 min-h-[44px] rounded-lg border border-slate-300 px-3 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
              />
            </div>
            <div className="min-w-0">
              <label className="block text-xs font-medium text-slate-700 mb-1">
                脂肪 (g)
              </label>
              <input
                type="number"
                inputMode="decimal"
                step="0.1"
                min="0"
                value={fatStr}
                onChange={(e) => handleManualMacroChange('fat', e.target.value)}
                className="num w-full min-w-0 min-h-[44px] rounded-lg border border-slate-300 px-3 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2.5 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] px-4 rounded-lg border border-slate-300 bg-white text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              取消
            </button>
            <button
              type="submit"
              className="min-h-[44px] px-5 rounded-lg bg-slate-900 text-white text-sm font-semibold hover:bg-slate-800"
            >
              下一步確認儲存
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
