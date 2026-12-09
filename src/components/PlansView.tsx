import React, { useEffect, useState } from 'react';
import { AlertTriangle, Pencil, Plus, Trash2, X } from 'lucide-react';
import type { TargetPlan } from '../types';
import {
  findOverlappingPlanForCandidate,
  formatNum,
  generateUniqueId,
  getTaipeiToday,
  round1,
  shiftDateStr,
  validatePlanInput,
  type PlanOverlapPair,
} from '../utils/dateAndMath';

interface PlansViewProps {
  plans: TargetPlan[];
  planOverlaps: PlanOverlapPair[];
  pendingPlanIds: Set<string>;
  submittingKey: string | null;
  onAddPlan: (plan: TargetPlan) => void;
  onRequestEditPlan: (updated: TargetPlan, original: TargetPlan) => void;
  onRequestDeletePlan: (plan: TargetPlan) => void;
}

export const PlansView: React.FC<PlansViewProps> = ({
  plans,
  planOverlaps,
  pendingPlanIds,
  submittingKey,
  onAddPlan,
  onRequestEditPlan,
  onRequestDeletePlan,
}) => {
  const [modalOpen, setModalOpen] = useState(false);
  const [editingPlan, setEditingPlan] = useState<TargetPlan | null>(null);

  const sortedPlans = [...plans].sort((a, b) =>
    b.start_date.localeCompare(a.start_date)
  );

  const today = getTaipeiToday();

  return (
    <div className="space-y-4 max-w-full overflow-x-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 min-w-0">
        <div className="min-w-0 flex-1">
          <h1 className="text-lg font-bold text-slate-900">目標與計畫區間管理</h1>
          <p className="text-xs text-slate-500 mt-0.5 break-words">
            在「起始日 ≤ 選擇日期 ≤ 結束日」期間套用目標；若同一日有多個重疊計畫，可於「每日追蹤」自行選擇當日執行目標
          </p>
        </div>
        <button
          type="button"
          disabled={submittingKey !== null}
          onClick={() => {
            setEditingPlan(null);
            setModalOpen(true);
          }}
          className="min-h-[44px] px-4 rounded-lg bg-slate-900 text-white text-sm font-semibold hover:bg-slate-800 inline-flex items-center gap-1.5 disabled:opacity-40 whitespace-nowrap"
        >
          <Plus className="h-4 w-4" />
          新增計畫區間
        </button>
      </div>

      {planOverlaps.length > 0 && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-950 space-y-1.5">
          <div className="flex items-center gap-2 font-semibold text-sm">
            <AlertTriangle className="h-4 w-4 text-amber-700 shrink-0" />
            目前有重疊的計畫區間（可於每日追蹤切換當日執行目標）
          </div>
          <p className="text-amber-900">
            在下列重疊日期中，您可於「每日追蹤」依當日情境（例如訓練日／休息日）選擇要套用的計畫目標，或在此直接編輯／刪除不需要的計畫：
          </p>
          <ul className="list-disc pl-5 space-y-1 num">
            {planOverlaps.map((pair, i) => (
              <li key={i}>
                「{pair.planA.phase_name}」（{pair.planA.start_date} ～{' '}
                {pair.planA.end_date}）與「{pair.planB.phase_name}」（
                {pair.planB.start_date} ～ {pair.planB.end_date}）重疊
              </li>
            ))}
          </ul>
        </div>
      )}

      {sortedPlans.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white px-6 py-12 text-center">
          <p className="text-sm font-semibold text-slate-800">
            Targets_Plan 目前尚無任何目標計畫
          </p>
          <p className="mt-1 text-xs text-slate-500">
            點擊「新增計畫區間」設定您的熱量、三大營養素上下限與目標體重。
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3">
          {sortedPlans.map((plan) => {
            const isCurrent =
              plan.start_date <= today && today <= plan.end_date;
            const isPending = pendingPlanIds.has(plan.plan_id);

            return (
              <div
                key={plan.plan_id}
                className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5 min-w-0 max-w-full"
              >
                <div className="flex flex-wrap items-start justify-between gap-3 min-w-0">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-base font-bold text-slate-900 break-words">
                        {plan.phase_name}
                      </h2>
                      {isCurrent && (
                        <span className="px-2 py-0.5 rounded text-[11px] font-semibold bg-[#DCFCE7] text-[#15803D]">
                          今日套用中
                        </span>
                      )}
                      {isPending && (
                        <span className="px-2 py-0.5 rounded text-[11px] font-semibold bg-amber-100 text-amber-800">
                          待重新授權同步（未寫入 Sheets）
                        </span>
                      )}
                    </div>
                    <div className="mt-1 text-xs text-slate-500 flex flex-wrap items-center gap-2">
                      <span className="num font-medium text-slate-700">
                        {plan.start_date} ～ {plan.end_date}
                      </span>
                      {plan.target_weight !== null && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="num">
                            目標體重{' '}
                            <strong className="text-slate-900">
                              {plan.target_weight.toFixed(1)} kg
                            </strong>
                          </span>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={submittingKey !== null}
                      onClick={() => {
                        setEditingPlan(plan);
                        setModalOpen(true);
                      }}
                      className="min-h-[40px] px-3 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5 disabled:opacity-40"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                      編輯
                    </button>
                    <button
                      type="button"
                      disabled={submittingKey !== null}
                      onClick={() => onRequestDeletePlan(plan)}
                      className="min-h-[40px] px-3 rounded-lg border border-red-200 bg-white text-xs font-semibold text-red-700 hover:bg-red-50 inline-flex items-center gap-1.5 disabled:opacity-40"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      刪除
                    </button>
                  </div>
                </div>

                <div className="mt-4 grid grid-cols-2 sm:grid-cols-4 gap-3 pt-3.5 border-t border-slate-100">
                  <div>
                    <div className="text-[11px] text-slate-500">熱量 (kcal)</div>
                    <div className="num text-sm font-semibold text-slate-900 mt-0.5">
                      {formatNum(plan.kcal_min)} – {formatNum(plan.kcal_max)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500">蛋白質 (g)</div>
                    <div className="num text-sm font-semibold text-slate-900 mt-0.5">
                      {formatNum(plan.protein_min)} – {formatNum(plan.protein_max)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500">碳水化合物 (g)</div>
                    <div className="num text-sm font-semibold text-slate-900 mt-0.5">
                      {formatNum(plan.carbs_min)} – {formatNum(plan.carbs_max)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500">脂肪 (g)</div>
                    <div className="num text-sm font-semibold text-slate-900 mt-0.5">
                      {formatNum(plan.fat_min)} – {formatNum(plan.fat_max)}
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {modalOpen && (
        <PlanFormModal
          editingPlan={editingPlan}
          existingPlans={plans}
          onClose={() => {
            setModalOpen(false);
            setEditingPlan(null);
          }}
          onSave={(plan) => {
            const orig = editingPlan;
            setModalOpen(false);
            setEditingPlan(null);
            if (orig) {
              onRequestEditPlan(plan, orig);
            } else {
              onAddPlan(plan);
            }
          }}
        />
      )}
    </div>
  );
};

interface PlanFormModalProps {
  editingPlan: TargetPlan | null;
  existingPlans: TargetPlan[];
  onClose: () => void;
  onSave: (plan: TargetPlan) => void;
}

const PlanFormModal: React.FC<PlanFormModalProps> = ({
  editingPlan,
  existingPlans,
  onClose,
  onSave,
}) => {
  const today = getTaipeiToday();
  const [phaseName, setPhaseName] = useState(editingPlan?.phase_name ?? '');
  const [startDate, setStartDate] = useState(editingPlan?.start_date ?? today);
  const [endDate, setEndDate] = useState(
    editingPlan?.end_date ?? shiftDateStr(today, 29)
  );
  const [kcalMin, setKcalMin] = useState(
    editingPlan ? String(editingPlan.kcal_min) : ''
  );
  const [kcalMax, setKcalMax] = useState(
    editingPlan ? String(editingPlan.kcal_max) : ''
  );
  const [proteinMin, setProteinMin] = useState(
    editingPlan ? String(editingPlan.protein_min) : ''
  );
  const [proteinMax, setProteinMax] = useState(
    editingPlan ? String(editingPlan.protein_max) : ''
  );
  const [carbsMin, setCarbsMin] = useState(
    editingPlan ? String(editingPlan.carbs_min) : ''
  );
  const [carbsMax, setCarbsMax] = useState(
    editingPlan ? String(editingPlan.carbs_max) : ''
  );
  const [fatMin, setFatMin] = useState(
    editingPlan ? String(editingPlan.fat_min) : ''
  );
  const [fatMax, setFatMax] = useState(
    editingPlan ? String(editingPlan.fat_max) : ''
  );
  const [targetWeight, setTargetWeight] = useState(
    editingPlan?.target_weight != null ? String(editingPlan.target_weight) : ''
  );
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setError(null);
  }, [editingPlan]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const parseReq = (s: string) => (s.trim() === '' ? NaN : Number(s));
    const candidate: Omit<TargetPlan, 'plan_id'> = {
      start_date: startDate.trim(),
      end_date: endDate.trim(),
      phase_name: phaseName.trim(),
      kcal_min: parseReq(kcalMin),
      kcal_max: parseReq(kcalMax),
      protein_min: parseReq(proteinMin),
      protein_max: parseReq(proteinMax),
      carbs_min: parseReq(carbsMin),
      carbs_max: parseReq(carbsMax),
      fat_min: parseReq(fatMin),
      fat_max: parseReq(fatMax),
      target_weight:
        targetWeight.trim() === '' ? null : round1(Number(targetWeight)),
    };

    const err = validatePlanInput(candidate);
    if (err) {
      setError(err);
      return;
    }

    onSave({
      plan_id: editingPlan ? editingPlan.plan_id : generateUniqueId('plan'),
      ...candidate,
      kcal_min: round1(candidate.kcal_min),
      kcal_max: round1(candidate.kcal_max),
      protein_min: round1(candidate.protein_min),
      protein_max: round1(candidate.protein_max),
      carbs_min: round1(candidate.carbs_min),
      carbs_max: round1(candidate.carbs_max),
      fat_min: round1(candidate.fat_min),
      fat_max: round1(candidate.fat_max),
    });
  };

  const overlappingPlan = findOverlappingPlanForCandidate(
    startDate.trim(),
    endDate.trim(),
    existingPlans,
    editingPlan?.plan_id
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 backdrop-blur-[2px] p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="w-full max-w-xl max-h-[90vh] flex flex-col rounded-xl bg-white border border-slate-200 shadow-xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100 shrink-0">
          <div>
            <h3 className="text-base font-semibold text-slate-900">
              {editingPlan ? '編輯計畫區間' : '新增計畫區間'}
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              四項營養素上下限皆為必填（min ≥ 0、max &gt; 0、min ≤ max）；日期重疊時可於執行日自由選擇目標
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] min-w-[40px] -mr-2 flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100"
            aria-label="關閉"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4 overflow-y-auto">
          {error && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700 font-medium">
              {error}
            </div>
          )}

          {overlappingPlan && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900 leading-relaxed">
              提醒：此區間與既有計畫「{overlappingPlan.phase_name}」（
              {overlappingPlan.start_date} ～ {overlappingPlan.end_date}
              ）重疊，存檔後可在重疊日期手動選擇要執行的計畫目標。
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">
                階段名稱 *
              </label>
              <input
                type="text"
                value={phaseName}
                onChange={(e) => setPhaseName(e.target.value)}
                placeholder="例如：減脂期 Phase 1"
                required
                className="w-full min-h-[44px] rounded-lg border border-slate-300 px-3 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                起始日期 (start_date) *
              </label>
              <input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                required
                className="num w-full min-h-[44px] rounded-lg border border-slate-300 px-3 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                結束日期 (end_date) *
              </label>
              <input
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                required
                className="num w-full min-h-[44px] rounded-lg border border-slate-300 px-3 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
              />
            </div>
          </div>

          <div className="space-y-2.5">
            {(
              [
                ['熱量 (kcal)', kcalMin, setKcalMin, kcalMax, setKcalMax],
                ['蛋白質 (g)', proteinMin, setProteinMin, proteinMax, setProteinMax],
                ['碳水化合物 (g)', carbsMin, setCarbsMin, carbsMax, setCarbsMax],
                ['脂肪 (g)', fatMin, setFatMin, fatMax, setFatMax],
              ] as const
            ).map(([label, minVal, setMin, maxVal, setMax]) => (
              <div
                key={label}
                className="grid grid-cols-1 sm:grid-cols-3 gap-2 items-center"
              >
                <span className="text-xs font-semibold text-slate-800">
                  {label} *
                </span>
                <input
                  type="number"
                  inputMode="decimal"
                  step="0.1"
                  min="0"
                  value={minVal}
                  onChange={(e) => setMin(e.target.value)}
                  placeholder="下限 Min"
                  required
                  className="num min-h-[44px] rounded-lg border border-slate-300 px-3 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                />
                <input
                  type="number"
                  inputMode="decimal"
                  step="0.1"
                  min="0.1"
                  value={maxVal}
                  onChange={(e) => setMax(e.target.value)}
                  placeholder="上限 Max"
                  required
                  className="num min-h-[44px] rounded-lg border border-slate-300 px-3 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                />
              </div>
            ))}
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              目標體重 (kg，選填，範圍 20–300)
            </label>
            <input
              type="number"
              inputMode="decimal"
              step="0.1"
              min="20"
              max="300"
              value={targetWeight}
              onChange={(e) => setTargetWeight(e.target.value)}
              placeholder="例如：65.0"
              className="num w-full sm:w-48 min-h-[44px] rounded-lg border border-slate-300 px-3 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
            />
          </div>

          <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-100">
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
              {editingPlan ? '下一步確認儲存' : '建立計畫'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
