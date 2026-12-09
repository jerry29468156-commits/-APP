import React from 'react';
import { ChevronDown, ChevronUp, Save } from 'lucide-react';
import type { MacroValues, TargetPlan } from '../types';
import { formatNum, round1 } from '../utils/dateAndMath';

interface MetricSpec {
  key: keyof MacroValues;
  label: string;
  unit: string;
  minKey: keyof TargetPlan;
  maxKey: keyof TargetPlan;
}

const METRICS: MetricSpec[] = [
  {
    key: 'kcal',
    label: '熱量',
    unit: 'kcal',
    minKey: 'kcal_min',
    maxKey: 'kcal_max',
  },
  {
    key: 'protein',
    label: '蛋白質',
    unit: 'g',
    minKey: 'protein_min',
    maxKey: 'protein_max',
  },
  {
    key: 'carbs',
    label: '碳水化合物',
    unit: 'g',
    minKey: 'carbs_min',
    maxKey: 'carbs_max',
  },
  {
    key: 'fat',
    label: '脂肪',
    unit: 'g',
    minKey: 'fat_min',
    maxKey: 'fat_max',
  },
];

type MetricStatus = 'under' | 'in_range' | 'over';

function getMetricStatus(intake: number, min: number, max: number): MetricStatus {
  if (intake < min) return 'under';
  if (intake > max) return 'over';
  return 'in_range';
}

const STATUS_STYLE: Record<
  MetricStatus,
  { label: string; badge: string; bar: string }
> = {
  under: {
    label: '未達標',
    badge: 'text-[#B45309] bg-[#FEF3C7]',
    bar: 'bg-amber-600',
  },
  in_range: {
    label: '達標區間',
    badge: 'text-[#15803D] bg-[#DCFCE7]',
    bar: 'bg-emerald-600',
  },
  over: {
    label: '超出上限',
    badge: 'text-[#B91C1C] bg-[#FEE2E2]',
    bar: 'bg-red-600',
  },
};

interface MacroProgressCardsProps {
  totals: MacroValues;
  plan: TargetPlan | null;
  matchingPlans: TargetPlan[];
  needsPlanSelection: boolean;
  onSelectPlan: (planId: string) => void;
}

export const MacroProgressCards: React.FC<MacroProgressCardsProps> = ({
  totals,
  plan,
  matchingPlans,
  needsPlanSelection,
  onSelectPlan,
}) => {
  const showTargets = plan !== null && !needsPlanSelection;
  const hasMultipleForDate = matchingPlans.length > 1;

  return (
    <div className="space-y-3 max-w-full">
      {hasMultipleForDate && (
        <div
          className={`rounded-xl border p-3.5 space-y-2.5 max-w-full ${
            needsPlanSelection
              ? 'border-amber-300 bg-amber-50'
              : 'border-slate-200 bg-white'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
            <span
              className={`text-xs font-semibold break-words ${
                needsPlanSelection ? 'text-amber-900' : 'text-slate-800'
              }`}
            >
              {needsPlanSelection
                ? `此日有 ${matchingPlans.length} 個重疊計畫，請選擇今日執行目標`
                : `重疊計畫切換（共 ${matchingPlans.length} 個）`}
            </span>
          </div>
          <div className="flex flex-wrap gap-2">
            {matchingPlans.map((p) => {
              const active = plan?.plan_id === p.plan_id;
              return (
                <button
                  key={p.plan_id}
                  type="button"
                  onClick={() => onSelectPlan(p.plan_id)}
                  className={`min-h-[40px] max-w-full px-3 py-1.5 rounded-lg border text-left transition-colors ${
                    active
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-800 border-slate-300 hover:border-slate-900'
                  }`}
                >
                  <div className="text-xs font-semibold leading-tight break-words">
                    {p.phase_name}
                  </div>
                  <div
                    className={`num text-[11px] mt-0.5 ${
                      active ? 'text-slate-300' : 'text-slate-500'
                    }`}
                  >
                    {formatNum(p.kcal_min)}–{formatNum(p.kcal_max)} kcal
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {!showTargets && !hasMultipleForDate && (
        <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-600">
          此日期無適用計畫，僅顯示實際攝取總量。
        </div>
      )}

      <div className="grid grid-cols-1 gap-3">
        {METRICS.map((m) => {
          const intake = round1(totals[m.key]);

          if (!showTargets) {
            return (
              <div
                key={m.key}
                className="rounded-xl border border-slate-200 bg-white px-4 py-3.5"
              >
                <div className="flex items-baseline justify-between gap-3">
                  <span className="text-sm font-semibold text-slate-800">
                    {m.label}
                  </span>
                  <div className="num text-right">
                    <span className="text-lg font-bold text-slate-900">
                      {formatNum(intake, true)}
                    </span>
                    <span className="ml-1 text-xs text-slate-500">{m.unit}</span>
                  </div>
                </div>
                <p className="mt-1.5 text-xs text-slate-500">
                  {needsPlanSelection
                    ? '請先於上方選擇當日執行的計畫目標'
                    : '此日期無適用計畫'}
                </p>
              </div>
            );
          }

          const min = Number(plan[m.minKey]);
          const max = Number(plan[m.maxKey]);
          const pct = max > 0 ? round1((intake / max) * 100) : 0;
          const barWidth = Math.min(100, Math.max(0, max > 0 ? (intake / max) * 100 : 0));
          const minTickPct = Math.min(100, Math.max(0, max > 0 ? (min / max) * 100 : 0));
          const status = getMetricStatus(intake, min, max);
          const style = STATUS_STYLE[status];

          return (
            <div
              key={m.key}
              className="rounded-xl border border-slate-200 bg-white px-4 py-3.5 min-w-0 max-w-full"
            >
              <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 min-w-0">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="text-sm font-semibold text-slate-900 whitespace-nowrap">
                    {m.label}
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded text-[11px] font-semibold whitespace-nowrap ${style.badge}`}
                  >
                    {style.label}
                  </span>
                </div>
                <div className="num text-right whitespace-nowrap shrink-0">
                  <span className="text-base font-bold text-slate-900">
                    {formatNum(intake, true)}
                  </span>
                  <span className="text-xs text-slate-400 mx-1">/</span>
                  <span className="text-xs font-medium text-slate-600">
                    {formatNum(max)} {m.unit}
                  </span>
                  <span className="ml-1.5 text-xs font-semibold text-slate-700">
                    ({pct.toFixed(1)}%)
                  </span>
                </div>
              </div>

              {/* Progress Track with Min Threshold Vertical Tick */}
              <div className="relative mt-3 h-2.5 w-full rounded-full bg-slate-100">
                <div
                  className={`h-full rounded-full transition-all duration-200 ${style.bar}`}
                  style={{ width: `${barWidth}%` }}
                />
                {/* Vertical Min marker */}
                <div
                  className="absolute -top-1 -bottom-1 w-[2px] bg-slate-900 rounded-full"
                  style={{ left: `${minTickPct}%` }}
                  title={`下限 ${formatNum(min)} ${m.unit}`}
                />
              </div>

              <div className="mt-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs text-slate-600">
                <span className="num text-slate-500">
                  區間 {formatNum(min)}–{formatNum(max)} {m.unit}
                </span>
                <span className="num font-medium text-slate-800">
                  {status === 'under' && (
                    <>
                      距離下限還差 {formatNum(round1(min - intake), true)} {m.unit}
                      <span className="mx-1.5 text-slate-300">·</span>
                      距離上限剩餘 {formatNum(round1(max - intake), true)} {m.unit}
                    </>
                  )}
                  {status === 'in_range' && (
                    <>
                      剩餘預算 {formatNum(round1(max - intake), true)} {m.unit}
                    </>
                  )}
                  {status === 'over' && (
                    <span className="text-[#B91C1C]">
                      已超出 {formatNum(round1(intake - max), true)} {m.unit}
                    </span>
                  )}
                </span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};

interface MobileStickySummaryProps {
  totals: MacroValues;
  plan: TargetPlan | null;
  matchingPlans: TargetPlan[];
  needsPlanSelection: boolean;
  onSelectPlan: (planId: string) => void;
  expanded: boolean;
  onToggleExpand: () => void;
  weightInput: string;
  onWeightInputChange: (v: string) => void;
  savedWeight: number | null;
  weightPendingSync: boolean;
  savingWeight: boolean;
  onSaveWeight: () => void;
}

export const MobileStickySummary: React.FC<MobileStickySummaryProps> = ({
  totals,
  plan,
  matchingPlans,
  needsPlanSelection,
  onSelectPlan,
  expanded,
  onToggleExpand,
  weightInput,
  onWeightInputChange,
  savedWeight,
  weightPendingSync,
  savingWeight,
  onSaveWeight,
}) => {
  const showTargets = plan !== null && !needsPlanSelection;
  const kcalPct =
    showTargets && plan.kcal_max > 0
      ? round1((totals.kcal / plan.kcal_max) * 100)
      : null;
  const proteinPct =
    showTargets && plan.protein_max > 0
      ? round1((totals.protein / plan.protein_max) * 100)
      : null;

  return (
    <div className="md:hidden sticky top-0 z-30 w-full max-w-full border-b border-slate-200 bg-white/95 backdrop-blur-sm">
      <button
        type="button"
        onClick={onToggleExpand}
        className="w-full min-h-[50px] px-3 sm:px-4 py-2 flex items-center justify-between gap-2 text-left"
        aria-expanded={expanded}
      >
        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 min-w-0 flex-1 text-xs">
          <div className="min-w-0">
            <span className="text-slate-500 mr-1">熱量</span>
            <span className="num font-bold text-slate-900">
              {formatNum(totals.kcal, true)}
            </span>
            {showTargets && (
              <span className="num text-slate-500 ml-1">
                / {formatNum(plan.kcal_max)} ({kcalPct?.toFixed(0)}%)
              </span>
            )}
          </div>
          <div className="min-w-0">
            <span className="text-slate-500 mr-1">蛋白質</span>
            <span className="num font-bold text-slate-900">
              {formatNum(totals.protein, true)}g
            </span>
            {showTargets && (
              <span className="num text-slate-500 ml-1">
                ({proteinPct?.toFixed(0)}%)
              </span>
            )}
          </div>
        </div>
        <span className="shrink-0 text-slate-500 flex items-center gap-1.5 text-xs font-medium">
          {needsPlanSelection && (
            <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[11px] font-semibold">
              請選計畫
            </span>
          )}
          {expanded ? '收合' : '詳情'}
          {expanded ? (
            <ChevronUp className="h-4 w-4" />
          ) : (
            <ChevronDown className="h-4 w-4" />
          )}
        </span>
      </button>

      {expanded && (
        <div className="border-t border-slate-100 bg-slate-50/90 px-4 py-3.5 max-h-[75vh] overflow-y-auto space-y-3">
          {/* Morning Weight Quick Input */}
          <div className="rounded-xl border border-slate-200 bg-white p-3.5">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-semibold text-slate-700">
                當日晨間體重 (kg)
              </span>
              <span className="num text-xs text-slate-500">
                {savedWeight !== null
                  ? `已紀錄 ${savedWeight.toFixed(1)} kg`
                  : '尚未紀錄'}
                {plan?.target_weight != null && savedWeight !== null && (
                  <span className="ml-1.5 text-slate-700 font-medium">
                    (距目標 {savedWeight - plan.target_weight >= 0 ? '+' : ''}
                    {round1(savedWeight - plan.target_weight).toFixed(1)})
                  </span>
                )}
              </span>
            </div>
            <div className="flex items-center gap-2 min-w-0">
              <input
                type="number"
                inputMode="decimal"
                step="0.1"
                min="20"
                max="300"
                value={weightInput}
                onChange={(e) => onWeightInputChange(e.target.value)}
                placeholder="例如 68.5"
                className="num flex-1 min-w-0 min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
              />
              <button
                type="button"
                onClick={onSaveWeight}
                disabled={savingWeight}
                className="min-h-[44px] px-4 rounded-lg bg-slate-900 text-white text-sm font-semibold hover:bg-slate-800 disabled:opacity-50 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <Save className="h-4 w-4" />
                {savingWeight ? '儲存中' : '儲存'}
              </button>
            </div>
            {weightPendingSync && (
              <p className="mt-1.5 text-xs font-medium text-amber-700">
                待重新授權同步（未寫入 Sheets）
              </p>
            )}
          </div>

          <MacroProgressCards
            totals={totals}
            plan={plan}
            matchingPlans={matchingPlans}
            needsPlanSelection={needsPlanSelection}
            onSelectPlan={onSelectPlan}
          />
        </div>
      )}
    </div>
  );
};
