import React, { useMemo, useState } from 'react';
import type { DailyLogEntry, DailySummaryRow, TargetPlan } from '../types';
import {
  enumerateDateRange,
  formatNum,
  formatWeekdayZh,
  getTaipeiToday,
  isValidDateStr,
  resolvePlanForDate,
  round1,
  shiftDateStr,
  sumDailyLogs,
} from '../utils/dateAndMath';

type TrendMetric = 'weight' | 'kcal' | 'protein' | 'carbs' | 'fat';
type RangePreset = '7D' | '14D' | '30D' | '90D' | 'ALL' | 'CUSTOM';

const METRIC_META: Record<
  TrendMetric,
  { label: string; unit: string; color: string }
> = {
  weight: { label: '晨間體重', unit: 'kg', color: '#0F172A' },
  kcal: { label: '每日熱量', unit: 'kcal', color: '#2563EB' },
  protein: { label: '蛋白質', unit: 'g', color: '#059669' },
  carbs: { label: '碳水化合物', unit: 'g', color: '#D97706' },
  fat: { label: '脂肪', unit: 'g', color: '#DC2626' },
};

interface TrendsViewProps {
  logs: DailyLogEntry[];
  summaries: DailySummaryRow[];
  plans: TargetPlan[];
  selectedPlanByDate: Record<string, string>;
}

export const TrendsView: React.FC<TrendsViewProps> = ({
  logs,
  summaries,
  plans,
  selectedPlanByDate,
}) => {
  const today = getTaipeiToday();
  const [metric, setMetric] = useState<TrendMetric>('weight');
  const [rangePreset, setRangePreset] = useState<RangePreset>('30D');
  const [startDate, setStartDate] = useState<string>(shiftDateStr(today, -29));
  const [endDate, setEndDate] = useState<string>(today);
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  // Earliest & latest recorded date across logs and summaries (for "ALL")
  const allBounds = useMemo(() => {
    const dates: string[] = [];
    for (const l of logs) dates.push(l.date);
    for (const s of summaries) {
      if (s.morning_weight !== null) dates.push(s.date);
    }
    if (dates.length === 0) return { min: shiftDateStr(today, -29), max: today };
    dates.sort();
    return {
      min: dates[0],
      max: dates[dates.length - 1] > today ? dates[dates.length - 1] : today,
    };
  }, [logs, summaries, today]);

  const applyPreset = (preset: Exclude<RangePreset, 'CUSTOM'>) => {
    setRangePreset(preset);
    setHoveredIdx(null);
    if (preset === 'ALL') {
      setStartDate(allBounds.min);
      setEndDate(allBounds.max);
      return;
    }
    const daysMap = { '7D': 6, '14D': 13, '30D': 29, '90D': 89 };
    setStartDate(shiftDateStr(today, -daysMap[preset]));
    setEndDate(today);
  };

  // Pre-aggregate logs by date & weights by date
  const logsByDate = useMemo(() => {
    const map = new Map<string, DailyLogEntry[]>();
    for (const l of logs) {
      const arr = map.get(l.date);
      if (arr) arr.push(l);
      else map.set(l.date, [l]);
    }
    return map;
  }, [logs]);

  const weightByDate = useMemo(() => {
    const map = new Map<string, number>();
    for (const s of summaries) {
      if (s.morning_weight !== null) {
        map.set(s.date, round1(s.morning_weight));
      }
    }
    return map;
  }, [summaries]);

  const summaryPlanNameByDate = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of summaries) {
      if (s.plan_name) {
        map.set(s.date, s.plan_name);
      }
    }
    return map;
  }, [summaries]);

  const dateRangeValid =
    isValidDateStr(startDate) && isValidDateStr(endDate) && startDate <= endDate;

  const points = useMemo(() => {
    if (!dateRangeValid) return [];
    const dates = enumerateDateRange(startDate, endDate);
    return dates.map((d) => {
      let value: number | null = null;
      if (metric === 'weight') {
        value = weightByDate.has(d) ? weightByDate.get(d)! : null;
      } else {
        const dayLogs = logsByDate.get(d);
        if (dayLogs && dayLogs.length > 0) {
          const totals = sumDailyLogs(dayLogs);
          value = totals[metric];
        }
      }
      const resolved = resolvePlanForDate(plans, d, selectedPlanByDate);
      return {
        date: d,
        value,
        plan: resolved.activePlan,
        recordedPlanName:
          resolved.activePlan?.phase_name || summaryPlanNameByDate.get(d) || '',
        needsSelection: resolved.needsSelection,
      };
    });
  }, [
    dateRangeValid,
    startDate,
    endDate,
    metric,
    weightByDate,
    logsByDate,
    plans,
    selectedPlanByDate,
    summaryPlanNameByDate,
  ]);

  const hasUnselectedOverlapsInRange = useMemo(
    () => points.some((p) => p.needsSelection),
    [points]
  );

  // Period statistics (recorded days only)
  const stats = useMemo(() => {
    const valid = points
      .map((p) => p.value)
      .filter((v): v is number => v !== null);
    if (valid.length === 0) {
      return { count: 0, avg: null, min: null, max: null };
    }
    const sum = valid.reduce((a, b) => a + b, 0);
    return {
      count: valid.length,
      avg: round1(sum / valid.length),
      min: Math.min(...valid),
      max: Math.max(...valid),
    };
  }, [points]);

  // Build segmented plan spans within the selected date range
  const planSegments = useMemo(() => {
    if (points.length === 0) return [];
    const segments: Array<{
      plan: TargetPlan;
      startIdx: number;
      endIdx: number;
      minVal: number | null;
      maxVal: number | null;
      targetWeight: number | null;
    }> = [];

    let idx = 0;
    while (idx < points.length) {
      const p = points[idx].plan;
      if (!p) {
        idx++;
        continue;
      }
      const startIdx = idx;
      while (idx + 1 < points.length && points[idx + 1].plan?.plan_id === p.plan_id) {
        idx++;
      }
      const endIdx = idx;
      if (metric === 'weight') {
        if (p.target_weight !== null) {
          segments.push({
            plan: p,
            startIdx,
            endIdx,
            minVal: null,
            maxVal: null,
            targetWeight: p.target_weight,
          });
        }
      } else {
        const minMap = {
          kcal: p.kcal_min,
          protein: p.protein_min,
          carbs: p.carbs_min,
          fat: p.fat_min,
        };
        const maxMap = {
          kcal: p.kcal_max,
          protein: p.protein_max,
          carbs: p.carbs_max,
          fat: p.fat_max,
        };
        segments.push({
          plan: p,
          startIdx,
          endIdx,
          minVal: minMap[metric],
          maxVal: maxMap[metric],
          targetWeight: null,
        });
      }
      idx++;
    }
    return segments;
  }, [points, metric]);

  // SVG chart geometry
  const W = 760;
  const H = 310;
  const padL = 56;
  const padR = 20;
  const padT = 24;
  const padB = 38;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const yDomain = useMemo(() => {
    const nums: number[] = [];
    for (const p of points) {
      if (p.value !== null) nums.push(p.value);
    }
    for (const seg of planSegments) {
      if (seg.minVal !== null) nums.push(seg.minVal);
      if (seg.maxVal !== null) nums.push(seg.maxVal);
      if (seg.targetWeight !== null) nums.push(seg.targetWeight);
    }
    if (nums.length === 0) {
      return metric === 'weight' ? { min: 50, max: 80 } : { min: 0, max: 2000 };
    }
    let minV = Math.min(...nums);
    let maxV = Math.max(...nums);
    if (minV === maxV) {
      const pad = metric === 'weight' ? 2 : Math.max(10, minV * 0.2);
      minV = Math.max(0, minV - pad);
      maxV = maxV + pad;
    } else {
      const span = maxV - minV;
      const pad = span * 0.14;
      minV = metric === 'weight' ? Math.max(0, minV - pad) : Math.max(0, minV - pad);
      maxV = maxV + pad;
    }
    return { min: minV, max: maxV };
  }, [points, planSegments, metric]);

  const xForIdx = (i: number) => {
    if (points.length <= 1) return padL + plotW / 2;
    return padL + (i / (points.length - 1)) * plotW;
  };

  const yForVal = (v: number) => {
    const ratio = (v - yDomain.min) / (yDomain.max - yDomain.min || 1);
    return padT + plotH - ratio * plotH;
  };

  // Build disconnected line segments strictly breaking on null (missing) days
  const linePaths = useMemo(() => {
    const paths: string[] = [];
    let currentSegment: string[] = [];

    points.forEach((pt, idx) => {
      if (pt.value === null) {
        if (currentSegment.length >= 2) {
          paths.push(`M ${currentSegment.join(' L ')}`);
        }
        currentSegment = [];
      } else {
        currentSegment.push(`${xForIdx(idx).toFixed(1)},${yForVal(pt.value).toFixed(1)}`);
      }
    });
    if (currentSegment.length >= 2) {
      paths.push(`M ${currentSegment.join(' L ')}`);
    }
    return paths;
  }, [points, yDomain]);

  const yTicks = useMemo(() => {
    const count = 4;
    const arr: number[] = [];
    for (let i = 0; i <= count; i++) {
      arr.push(yDomain.min + ((yDomain.max - yDomain.min) * i) / count);
    }
    return arr;
  }, [yDomain]);

  const xTickIndices = useMemo(() => {
    if (points.length === 0) return [];
    if (points.length <= 7) return points.map((_, i) => i);
    const maxTicks = 6;
    const step = (points.length - 1) / (maxTicks - 1);
    const set = new Set<number>();
    for (let i = 0; i < maxTicks; i++) {
      set.add(Math.round(i * step));
    }
    return Array.from(set).sort((a, b) => a - b);
  }, [points]);

  const activePoint =
    hoveredIdx !== null && points[hoveredIdx] ? points[hoveredIdx] : null;
  const meta = METRIC_META[metric];

  return (
    <div className="space-y-4 max-w-full overflow-x-hidden">
      {/* Header & Controls */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5 space-y-4 max-w-full">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 min-w-0">
          <div className="min-w-0">
            <h1 className="text-lg font-bold text-slate-900">趨勢分析</h1>
            <p className="text-xs text-slate-500 mt-0.5 break-words">
              未記錄日期自動斷線不補 0；跨計畫區間自動分段繪製目標線與達標區間帶
            </p>
          </div>

          {/* Metric Selector (flex-wrap, no horizontal scroll) */}
          <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-slate-100 w-fit max-w-full">
            {(Object.keys(METRIC_META) as TrendMetric[]).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => {
                  setMetric(m);
                  setHoveredIdx(null);
                }}
                className={`min-h-[38px] px-3 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                  metric === m
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {METRIC_META[m].label}
              </button>
            ))}
          </div>
        </div>

        {/* Date Range Picker Bar */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pt-3 border-t border-slate-100">
          <div className="flex items-center gap-1.5 flex-wrap">
            {(['7D', '14D', '30D', '90D', 'ALL'] as const).map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => applyPreset(preset)}
                className={`num min-h-[38px] px-3 rounded-lg text-xs font-semibold border transition-colors whitespace-nowrap ${
                  rangePreset === preset
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-700 border-slate-200 hover:border-slate-400'
                }`}
              >
                {preset === 'ALL' ? '全部' : preset}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <label className="text-slate-500 font-medium">自訂區間</label>
            <input
              type="date"
              value={startDate}
              onChange={(e) => {
                setStartDate(e.target.value);
                setRangePreset('CUSTOM');
                setHoveredIdx(null);
              }}
              aria-label="趨勢起始日期"
              className="num min-h-[40px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
            />
            <span className="text-slate-400">～</span>
            <input
              type="date"
              value={endDate}
              onChange={(e) => {
                setEndDate(e.target.value);
                setRangePreset('CUSTOM');
                setHoveredIdx(null);
              }}
              aria-label="趨勢結束日期"
              className="num min-h-[40px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
            />
          </div>
        </div>

        {!dateRangeValid && (
          <div className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700 font-medium">
            起始日期不可晚於結束日期，請重新選擇有效區間。
          </div>
        )}

        {/* Summary Stats Row */}
        {dateRangeValid && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2">
            <div className="rounded-lg border border-slate-200 bg-slate-50/70 px-3.5 py-2.5">
              <div className="text-[11px] text-slate-500">有紀錄天數</div>
              <div className="num text-base font-bold text-slate-900 mt-0.5">
                {stats.count} / {points.length} 天
              </div>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50/70 px-3.5 py-2.5">
              <div className="text-[11px] text-slate-500">期間平均</div>
              <div className="num text-base font-bold text-slate-900 mt-0.5">
                {stats.avg !== null
                  ? `${formatNum(stats.avg, true)} ${meta.unit}`
                  : '—'}
              </div>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50/70 px-3.5 py-2.5">
              <div className="text-[11px] text-slate-500">期間最低</div>
              <div className="num text-base font-bold text-slate-900 mt-0.5">
                {stats.min !== null
                  ? `${formatNum(stats.min, true)} ${meta.unit}`
                  : '—'}
              </div>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50/70 px-3.5 py-2.5">
              <div className="text-[11px] text-slate-500">期間最高</div>
              <div className="num text-base font-bold text-slate-900 mt-0.5">
                {stats.max !== null
                  ? `${formatNum(stats.max, true)} ${meta.unit}`
                  : '—'}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Interactive SVG Chart Card */}
      {dateRangeValid && (
        <div className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
          {/* Readout Header */}
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3 min-h-[28px]">
            <div className="flex flex-wrap items-center gap-3 text-xs">
              <span className="inline-flex items-center gap-1.5 font-semibold text-slate-800">
                <span
                  className="inline-block h-2.5 w-2.5 rounded-full"
                  style={{ backgroundColor: meta.color }}
                />
                {meta.label} ({meta.unit})
              </span>
              {planSegments.length > 0 && (
                <span className="inline-flex items-center gap-1.5 text-slate-600">
                  <span className="inline-block h-2.5 w-4 rounded-sm bg-emerald-500/20 border border-emerald-600/50" />
                  {metric === 'weight' ? '計畫目標體重線' : '計畫達標區間帶 (Min–Max)'}
                </span>
              )}
              {hasUnselectedOverlapsInRange && (
                <span className="text-amber-800 font-medium">
                  部分重疊日期尚未指定執行計畫（可於每日追蹤選擇）
                </span>
              )}
            </div>

            {activePoint ? (
              <div className="num text-xs bg-slate-900 text-white px-3 py-1 rounded-md flex flex-wrap items-center gap-2">
                <span>
                  {activePoint.date} ({formatWeekdayZh(activePoint.date)})
                </span>
                <span className="text-slate-400">·</span>
                <span className="font-bold">
                  {activePoint.value !== null
                    ? `${formatNum(activePoint.value, true)} ${meta.unit}`
                    : '未紀錄（斷線）'}
                </span>
                {activePoint.recordedPlanName && (
                  <>
                    <span className="text-slate-400">·</span>
                    <span className="text-emerald-300">
                      {activePoint.recordedPlanName}
                    </span>
                  </>
                )}
              </div>
            ) : (
              <span className="text-xs text-slate-400">
                移動游標或點擊圖表檢視單日數值
              </span>
            )}
          </div>

          {stats.count === 0 && planSegments.length === 0 ? (
            <div className="py-16 text-center text-sm text-slate-500 border border-dashed border-slate-200 rounded-lg">
              所選期間（{startDate} ～ {endDate}）尚無任何{meta.label}紀錄
            </div>
          ) : (
            <div className="w-full max-w-full overflow-hidden">
              <svg
                viewBox={`0 0 ${W} ${H}`}
                className="w-full max-w-full h-auto select-none block"
                role="img"
                aria-label={`${meta.label}趨勢圖表`}
                onMouseLeave={() => setHoveredIdx(null)}
              >
                {/* Horizontal gridlines & Y-axis labels */}
                {yTicks.map((val, i) => {
                  const y = yForVal(val);
                  return (
                    <g key={i}>
                      <line
                        x1={padL}
                        x2={W - padR}
                        y1={y}
                        y2={y}
                        stroke="#E2E8F0"
                        strokeWidth="1"
                      />
                      <text
                        x={padL - 8}
                        y={y + 4}
                        textAnchor="end"
                        fill="#64748B"
                        fontSize="11"
                        fontFamily="JetBrains Mono, monospace"
                      >
                        {formatNum(val, metric === 'weight')}
                      </text>
                    </g>
                  );
                })}

                {/* Segmented Plan Target Bands / Target Weight Lines */}
                {planSegments.map((seg, i) => {
                  const rawX1 = xForIdx(seg.startIdx);
                  const rawX2 = xForIdx(seg.endIdx);
                  const halfStep =
                    points.length > 1 ? plotW / (points.length - 1) / 2 : 16;
                  const x1 = Math.max(padL, rawX1 - (seg.startIdx === seg.endIdx ? Math.min(18, halfStep) : 0));
                  const x2 = Math.min(W - padR, rawX2 + (seg.startIdx === seg.endIdx ? Math.min(18, halfStep) : 0));

                  if (metric === 'weight' && seg.targetWeight !== null) {
                    const yT = yForVal(seg.targetWeight);
                    return (
                      <g key={`plan-w-${i}`}>
                        <line
                          x1={x1}
                          x2={x2}
                          y1={yT}
                          y2={yT}
                          stroke="#15803D"
                          strokeWidth="1.75"
                          strokeDasharray="5 4"
                        />
                        <text
                          x={x1 + 4}
                          y={Math.max(padT + 10, yT - 5)}
                          fill="#15803D"
                          fontSize="10"
                          fontWeight="600"
                        >
                          {seg.plan.phase_name} ({seg.targetWeight.toFixed(1)}kg)
                        </text>
                      </g>
                    );
                  }

                  if (seg.minVal !== null && seg.maxVal !== null) {
                    const yTop = yForVal(seg.maxVal);
                    const yBot = yForVal(seg.minVal);
                    return (
                      <g key={`plan-m-${i}`}>
                        <rect
                          x={x1}
                          y={yTop}
                          width={Math.max(2, x2 - x1)}
                          height={Math.max(1, yBot - yTop)}
                          fill="#16A34A"
                          fillOpacity="0.11"
                        />
                        <line
                          x1={x1}
                          x2={x2}
                          y1={yTop}
                          y2={yTop}
                          stroke="#15803D"
                          strokeWidth="1.25"
                          strokeDasharray="4 4"
                        />
                        <line
                          x1={x1}
                          x2={x2}
                          y1={yBot}
                          y2={yBot}
                          stroke="#15803D"
                          strokeWidth="1.25"
                          strokeDasharray="4 4"
                        />
                        <text
                          x={x1 + 4}
                          y={Math.max(padT + 10, yTop - 4)}
                          fill="#15803D"
                          fontSize="10"
                          fontWeight="600"
                        >
                          {seg.plan.phase_name}
                        </text>
                      </g>
                    );
                  }
                  return null;
                })}

                {/* Broken Line Paths (missing days leave gaps) */}
                {linePaths.map((d, i) => (
                  <path
                    key={`seg-${i}`}
                    d={d}
                    fill="none"
                    stroke={meta.color}
                    strokeWidth="2.25"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                ))}

                {/* Data Points (including isolated single recorded days) */}
                {points.map((pt, idx) => {
                  if (pt.value === null) return null;
                  const cx = xForIdx(idx);
                  const cy = yForVal(pt.value);
                  const isActive = hoveredIdx === idx;
                  return (
                    <circle
                      key={pt.date}
                      cx={cx}
                      cy={cy}
                      r={isActive ? 5.5 : points.length > 45 ? 2.8 : 3.8}
                      fill={isActive ? '#FFFFFF' : meta.color}
                      stroke={meta.color}
                      strokeWidth={isActive ? 2.5 : 1.5}
                    />
                  );
                })}

                {/* Active Hover Crosshair */}
                {hoveredIdx !== null && points[hoveredIdx] && (
                  <line
                    x1={xForIdx(hoveredIdx)}
                    x2={xForIdx(hoveredIdx)}
                    y1={padT}
                    y2={H - padB}
                    stroke="#94A3B8"
                    strokeWidth="1"
                    strokeDasharray="3 3"
                  />
                )}

                {/* X-Axis Labels */}
                {xTickIndices.map((idx) => {
                  const pt = points[idx];
                  if (!pt) return null;
                  return (
                    <text
                      key={pt.date}
                      x={xForIdx(idx)}
                      y={H - 12}
                      textAnchor="middle"
                      fill="#64748B"
                      fontSize="11"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      {pt.date.slice(5)}
                    </text>
                  );
                })}

                {/* Invisible Interactive Hit Columns */}
                {points.map((pt, idx) => {
                  const xCenter = xForIdx(idx);
                  const colW =
                    points.length > 1 ? plotW / (points.length - 1) : plotW;
                  return (
                    <rect
                      key={`hit-${pt.date}`}
                      x={Math.max(padL, xCenter - colW / 2)}
                      y={padT}
                      width={colW}
                      height={plotH}
                      fill="transparent"
                      className="cursor-pointer"
                      onMouseEnter={() => setHoveredIdx(idx)}
                      onClick={() => setHoveredIdx(idx)}
                    />
                  );
                })}
              </svg>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
