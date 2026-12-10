import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpDown,
  ChevronDown,
  ChevronUp,
  RefreshCw,
  Search,
} from 'lucide-react';
import {
  MEAL_TYPES,
  type FoodPreset,
  type MacroValues,
  type MealType,
  type MenuEvaluation,
} from '../types';
import {
  buildPortionLabel,
  formatNum,
  getDefaultMealTypeByTime,
  round1,
  scaleMacros,
  validateMacroFields,
  validateMultiplier,
} from '../utils/dateAndMath';
import { CategorySelector } from './CategorySelector';

type QuickSortKey =
  | 'default'
  | 'name_asc'
  | 'category_asc'
  | 'kcal_asc'
  | 'kcal_desc'
  | 'protein_desc'
  | 'carbs_asc'
  | 'fat_asc';

const QUICK_MULTS = [0.5, 1, 1.5, 2];

export interface ManualLogPayload {
  item_name: string;
  portion: string;
  unit_label: string;
  kcal: number;
  protein: number;
  carbs: number;
  fat: number;
  multiplier: number;
  meal_type: string;
  saveToPresets: boolean;
  category: string;
}

interface QuickFoodPanelProps {
  presets: FoodPreset[];
  menuEvaluations: Map<string, MenuEvaluation>;
  pendingPresetIds: Set<string>;
  submittingKey: string | null;
  onAddFromPreset: (
    preset: FoodPreset,
    multiplier: number,
    mealType: string
  ) => Promise<boolean>;
  onAddManual: (payload: ManualLogPayload) => Promise<boolean>;
  onSyncStaleMenu: (preset: FoodPreset, computed: MacroValues) => void;
  onGoToPresets: () => void;
}

export const QuickFoodPanel: React.FC<QuickFoodPanelProps> = ({
  presets,
  menuEvaluations,
  pendingPresetIds,
  submittingKey,
  onAddFromPreset,
  onAddManual,
  onSyncStaleMenu,
  onGoToPresets,
}) => {
  const [panelMode, setPanelMode] = useState<'quick' | 'manual'>('quick');
  const [selectedMeal, setSelectedMeal] = useState<MealType>(() =>
    getDefaultMealTypeByTime()
  );
  const [typeFilter, setTypeFilter] = useState<'all' | 'menu' | 'single'>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState<QuickSortKey>('default');
  const [multipliers, setMultipliers] = useState<Record<string, string>>({});
  const [expandedMenus, setExpandedMenus] = useState<Record<string, boolean>>(
    {}
  );
  const [cardError, setCardError] = useState<Record<string, string>>({});

  // Manual entry form state (preserved on 401 or error)
  const [manualName, setManualName] = useState('');
  const [manualUnit, setManualUnit] = useState('1份');
  const [manualMult, setManualMult] = useState('1');
  const [manualKcal, setManualKcal] = useState('');
  const [manualProtein, setManualProtein] = useState('');
  const [manualCarbs, setManualCarbs] = useState('');
  const [manualFat, setManualFat] = useState('');
  const [saveToPresets, setSaveToPresets] = useState(false);
  const [manualCategory, setManualCategory] = useState('自訂');
  const [manualError, setManualError] = useState<string | null>(null);

  const categories = useMemo(() => {
    const set = new Set<string>();
    for (const p of presets) {
      if (p.category.trim()) set.add(p.category.trim());
    }
    return Array.from(set).sort();
  }, [presets]);

  const filteredPresets = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = presets.filter((p) => {
      if (typeFilter !== 'all' && p.type !== typeFilter) return false;
      if (categoryFilter !== 'ALL' && p.category.trim() !== categoryFilter) {
        return false;
      }
      if (q) {
        const hay = `${p.name} ${p.category} ${p.unit_label}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (sortBy === 'default') return list;

    return [...list].sort((a, b) => {
      switch (sortBy) {
        case 'name_asc':
          return a.name.localeCompare(b.name, 'zh-Hant');
        case 'category_asc': {
          const catCmp = (a.category || '未分類').localeCompare(
            b.category || '未分類',
            'zh-Hant'
          );
          return catCmp !== 0 ? catCmp : a.name.localeCompare(b.name, 'zh-Hant');
        }
        case 'kcal_asc':
          return a.kcal - b.kcal;
        case 'kcal_desc':
          return b.kcal - a.kcal;
        case 'protein_desc':
          return b.protein - a.protein;
        case 'carbs_asc':
          return a.carbs - b.carbs;
        case 'fat_asc':
          return a.fat - b.fat;
        default:
          return 0;
      }
    });
  }, [presets, typeFilter, categoryFilter, searchQuery, sortBy]);

  const getMultiplierStr = (id: string) => multipliers[id] ?? '1';

  const getParsedMultiplier = (id: string): number => {
    const n = Number(getMultiplierStr(id));
    return Number.isFinite(n) && n > 0 ? n : 1;
  };

  const handleQuickAdd = async (preset: FoodPreset) => {
    const rawStr = getMultiplierStr(preset.preset_id);
    const multNum = Number(rawStr);
    const err = validateMultiplier(multNum);
    if (err) {
      setCardError((prev) => ({ ...prev, [preset.preset_id]: err }));
      return;
    }

    if (preset.type === 'menu') {
      const evaluation = menuEvaluations.get(preset.preset_id);
      if (evaluation?.status === 'corrupt') {
        setCardError((prev) => ({
          ...prev,
          [preset.preset_id]:
            '此菜單組成資料異常，請前往「食材庫管理」編輯修正後再加入紀錄。',
        }));
        return;
      }
      if (evaluation?.status === 'stale') {
        setCardError((prev) => ({
          ...prev,
          [preset.preset_id]:
            '此菜單數值尚未同步最新單品，請先點擊「同步菜單數值」。',
        }));
        return;
      }
    }

    setCardError((prev) => {
      const next = { ...prev };
      delete next[preset.preset_id];
      return next;
    });

    await onAddFromPreset(preset, round1(multNum), selectedMeal);
  };

  const handleManualSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setManualError(null);

    const name = manualName.trim();
    if (!name) {
      setManualError('請輸入食物名稱');
      return;
    }

    const mult = Number(manualMult);
    const multErr = validateMultiplier(mult);
    if (multErr) {
      setManualError(multErr);
      return;
    }

    const baseMacros: MacroValues = {
      kcal: Number(manualKcal === '' ? NaN : manualKcal),
      protein: Number(manualProtein === '' ? 0 : manualProtein),
      carbs: Number(manualCarbs === '' ? 0 : manualCarbs),
      fat: Number(manualFat === '' ? 0 : manualFat),
    };
    const macroErr = validateMacroFields(baseMacros);
    if (macroErr) {
      setManualError(macroErr);
      return;
    }

    const scaled = scaleMacros(baseMacros, round1(mult));
    const unitLabel = manualUnit.trim() || '1份';
    const ok = await onAddManual({
      item_name: name,
      portion: buildPortionLabel(round1(mult), unitLabel),
      unit_label: unitLabel,
      kcal: scaled.kcal,
      protein: scaled.protein,
      carbs: scaled.carbs,
      fat: scaled.fat,
      multiplier: round1(mult),
      meal_type: selectedMeal,
      saveToPresets,
      category: manualCategory.trim() || '自訂',
    });

    if (ok) {
      setManualName('');
      setManualKcal('');
      setManualProtein('');
      setManualCarbs('');
      setManualFat('');
      setManualMult('1');
      setSaveToPresets(false);
    }
  };

  return (
    <section className="w-full max-w-full rounded-xl border border-slate-200 bg-white overflow-hidden">
      {/* Section Header & Mode Switch (Pure Daily Logging — Preset CRUD lives in 食材庫管理) */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 px-4 py-3.5 border-b border-slate-100">
        <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-slate-100 max-w-full">
          <button
            type="button"
            onClick={() => setPanelMode('quick')}
            className={`min-h-[38px] px-3.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
              panelMode === 'quick'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            常用快選
          </button>
          <button
            type="button"
            onClick={() => setPanelMode('manual')}
            className={`min-h-[38px] px-3.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
              panelMode === 'manual'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            手動輸入紀錄
          </button>
        </div>

        {panelMode === 'quick' && (
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <span className="num text-xs text-slate-500 whitespace-nowrap">
              顯示 {filteredPresets.length} / {presets.length} 項
            </span>
            <div className="flex items-center gap-1 min-w-0">
              <ArrowUpDown className="h-3.5 w-3.5 text-slate-400 shrink-0" />
              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as QuickSortKey)}
                aria-label="常用快選排序方式"
                className="min-h-[36px] max-w-full rounded-lg border border-slate-200 bg-slate-50/70 px-2 text-xs font-medium text-slate-800 focus:bg-white focus:border-slate-900 focus:outline-none"
              >
                <option value="default">預設順序</option>
                <option value="name_asc">名稱（筆畫／A→Z）</option>
                <option value="category_asc">分類</option>
                <option value="kcal_asc">熱量（低 → 高）</option>
                <option value="kcal_desc">熱量（高 → 低）</option>
                <option value="protein_desc">蛋白質（高 → 低）</option>
                <option value="carbs_asc">碳水（低 → 高）</option>
                <option value="fat_asc">脂肪（低 → 高）</option>
              </select>
            </div>
          </div>
        )}
      </div>

      {/* Unified Meal Type Selector Bar (applies to both Quick Select & Manual Entry) */}
      <div className="px-4 py-2.5 bg-slate-50/70 border-b border-slate-100 flex flex-wrap items-center gap-2 min-w-0">
        <span className="text-xs font-semibold text-slate-600 whitespace-nowrap shrink-0">
          紀錄餐別
        </span>
        <div
          className="flex flex-wrap items-center gap-1.5 min-w-0"
          role="radiogroup"
          aria-label="選擇紀錄餐別"
        >
          {MEAL_TYPES.map((meal) => {
            const active = selectedMeal === meal;
            return (
              <button
                key={meal}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => setSelectedMeal(meal)}
                className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold border transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-slate-900 text-white border-slate-900 shadow-xs'
                    : 'bg-white text-slate-700 border-slate-200 hover:border-slate-400'
                }`}
              >
                {meal}
              </button>
            );
          })}
        </div>
      </div>

      {panelMode === 'quick' ? (
        <div className="p-4 space-y-3">
          {/* Type Tabs + Search */}
          <div className="flex flex-col sm:flex-row gap-2.5">
            <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-slate-100 shrink-0 w-fit max-w-full">
              {(
                [
                  ['all', '全部'],
                  ['menu', '常用菜單'],
                  ['single', '單品食物'],
                ] as const
              ).map(([val, label]) => (
                <button
                  key={val}
                  type="button"
                  onClick={() => setTypeFilter(val)}
                  className={`min-h-[36px] px-3 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                    typeFilter === val
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="relative flex-1 min-w-0">
              <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="搜尋食物名稱、分類或單位..."
                className="w-full min-w-0 min-h-[44px] rounded-lg border border-slate-200 bg-slate-50/50 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-slate-900 focus:outline-none"
              />
            </div>
          </div>

          {/* Wrapped Category Filter Tags (Zero Horizontal Scroll) */}
          {categories.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setCategoryFilter('ALL')}
                className={`min-h-[34px] px-2.5 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
                  categoryFilter === 'ALL'
                    ? 'bg-slate-900 text-white'
                    : 'bg-slate-100 text-slate-600 hover:text-slate-900'
                }`}
              >
                全部分類
              </button>
              {categories.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCategoryFilter(cat)}
                  className={`min-h-[34px] px-2.5 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
                    categoryFilter === cat
                      ? 'bg-slate-900 text-white'
                      : 'bg-slate-100 text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>
          )}

          {/* Scroll-Bounded Quick Select List (max-h-72 overflow-y-auto) */}
          {filteredPresets.length === 0 ? (
            <div className="rounded-lg border border-dashed border-slate-200 bg-slate-50/50 px-5 py-7 text-center space-y-2">
              <p className="text-sm font-medium text-slate-700">
                {presets.length === 0
                  ? '常用食物庫目前是空的'
                  : '找不到符合篩選條件的食物或菜單'}
              </p>
              <p className="text-xs text-slate-500 break-words">
                {presets.length === 0
                  ? '可前往「食材庫管理」分頁建立常用單品與菜單，或先切換至「手動輸入紀錄」。'
                  : '請嘗試清除搜尋關鍵字或切換其他分類。'}
              </p>
              {presets.length === 0 && (
                <button
                  type="button"
                  onClick={onGoToPresets}
                  className="mt-1 min-h-[40px] px-4 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-800 hover:bg-slate-50"
                >
                  前往食材庫管理
                </button>
              )}
            </div>
          ) : (
            <div className="max-h-72 overflow-y-auto overscroll-contain divide-y divide-slate-100 border border-slate-200 rounded-xl">
              {filteredPresets.map((preset) => {
                const multStr = getMultiplierStr(preset.preset_id);
                const multNum = getParsedMultiplier(preset.preset_id);
                const preview = scaleMacros(preset, multNum);
                const evalInfo =
                  preset.type === 'menu'
                    ? menuEvaluations.get(preset.preset_id)
                    : undefined;
                const isCorrupt = evalInfo?.status === 'corrupt';
                const isStale = evalInfo?.status === 'stale';
                const isMenuBlocked = isCorrupt || isStale;
                const isExpanded = !!expandedMenus[preset.preset_id];
                const isSubmitting =
                  submittingKey === `add_preset_${preset.preset_id}`;
                const isSyncing =
                  submittingKey === `sync_menu_${preset.preset_id}`;
                const isPending = pendingPresetIds.has(preset.preset_id);

                return (
                  <div
                    key={preset.preset_id}
                    className="p-3.5 bg-white hover:bg-slate-50/40 transition-colors min-w-0"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <h3 className="text-sm font-semibold text-slate-900 break-words">
                          {preset.name}
                        </h3>
                        {isPending && (
                          <span className="text-[11px] font-semibold text-amber-800 bg-amber-100 px-1.5 py-0.5 rounded">
                            待重新授權同步（未寫入 Sheets）
                          </span>
                        )}
                        {isCorrupt && (
                          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#B91C1C] bg-[#FEE2E2] px-2 py-0.5 rounded">
                            <AlertTriangle className="h-3 w-3 shrink-0" />
                            組成資料異常
                          </span>
                        )}
                        {isStale && (
                          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#B45309] bg-[#FEF3C7] px-2 py-0.5 rounded">
                            <AlertTriangle className="h-3 w-3 shrink-0" />
                            菜單數值需更新
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 text-xs text-slate-500 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 break-words">
                        <span>
                          {preset.type === 'menu' ? '常用菜單' : '單品'}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{preset.category || '未分類'}</span>
                        <span aria-hidden="true">·</span>
                        <span>{preset.unit_label || '1份'}</span>
                      </div>
                    </div>

                    {/* Menu Anomaly Notices */}
                    {isCorrupt && evalInfo?.errorReason && (
                      <div className="mt-2 rounded-lg border border-red-200 bg-red-50/80 px-3 py-2 text-xs text-red-800 flex flex-wrap items-center justify-between gap-2">
                        <span className="break-words min-w-0 flex-1">
                          {evalInfo.errorReason}（修正前不可加入紀錄）
                        </span>
                        <button
                          type="button"
                          onClick={onGoToPresets}
                          className="min-h-[34px] px-2.5 rounded-md bg-white border border-red-200 text-red-800 font-semibold hover:bg-red-100 whitespace-nowrap shrink-0"
                        >
                          前往食材庫修正
                        </button>
                      </div>
                    )}

                    {isStale && evalInfo?.computedTotals && (
                      <div className="mt-2 rounded-lg border border-amber-200 bg-amber-50/90 px-3 py-2 text-xs text-amber-900 flex flex-wrap items-center justify-between gap-2">
                        <span className="num break-words min-w-0 flex-1">
                          最新加總為{' '}
                          {formatNum(evalInfo.computedTotals.kcal, true)} kcal（
                          蛋 {formatNum(evalInfo.computedTotals.protein, true)}g
                          / 碳 {formatNum(evalInfo.computedTotals.carbs, true)}g
                          / 脂 {formatNum(evalInfo.computedTotals.fat, true)}g）
                        </span>
                        <button
                          type="button"
                          disabled={isSyncing}
                          onClick={() =>
                            onSyncStaleMenu(preset, evalInfo.computedTotals!)
                          }
                          className="min-h-[36px] px-3 rounded-md bg-amber-800 text-white font-semibold hover:bg-amber-900 disabled:opacity-50 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                        >
                          <RefreshCw
                            className={`h-3.5 w-3.5 ${
                              isSyncing ? 'animate-spin' : ''
                            }`}
                          />
                          {isSyncing ? '同步中...' : '同步菜單數值'}
                        </button>
                      </div>
                    )}

                    {/* Macro Live Preview */}
                    <div className="mt-2 flex flex-wrap items-center gap-x-3.5 gap-y-1 num text-xs text-slate-700">
                      <span className="font-bold text-slate-900">
                        {formatNum(preview.kcal, true)} kcal
                      </span>
                      <span>蛋 {formatNum(preview.protein, true)}g</span>
                      <span>碳 {formatNum(preview.carbs, true)}g</span>
                      <span>脂 {formatNum(preview.fat, true)}g</span>
                    </div>

                    {/* Menu Items Expand Toggle */}
                    {preset.type === 'menu' && !isCorrupt && evalInfo && (
                      <div className="mt-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedMenus((prev) => ({
                              ...prev,
                              [preset.preset_id]: !prev[preset.preset_id],
                            }))
                          }
                          className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-900 py-1"
                        >
                          {isExpanded ? (
                            <>
                              收合菜單明細 <ChevronUp className="h-3.5 w-3.5" />
                            </>
                          ) : (
                            <>
                              展開明細（{evalInfo.resolvedItems.length} 項單品）
                              <ChevronDown className="h-3.5 w-3.5" />
                            </>
                          )}
                        </button>
                        {isExpanded && (
                          <div className="mt-1.5 rounded-lg bg-slate-50 border border-slate-200 px-3 py-2 text-xs text-slate-700 space-y-1">
                            {evalInfo.resolvedItems.map(({ preset: s, qty }) => (
                              <div
                                key={s.preset_id}
                                className="flex flex-wrap items-center justify-between gap-2"
                              >
                                <span className="break-words min-w-0">
                                  {s.name}{' '}
                                  <span className="text-slate-400">
                                    ({s.unit_label || '1份'})
                                  </span>
                                </span>
                                <span className="num text-slate-600 whitespace-nowrap shrink-0">
                                  × {formatNum(qty)} ·{' '}
                                  {formatNum(round1(s.kcal * qty), true)} kcal
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    {/* Wrapped Multiplier Controls + Add Button */}
                    <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1 min-w-0">
                        {QUICK_MULTS.map((q) => {
                          const active = Number(multStr) === q;
                          return (
                            <button
                              key={q}
                              type="button"
                              onClick={() =>
                                setMultipliers((prev) => ({
                                  ...prev,
                                  [preset.preset_id]: String(q),
                                }))
                              }
                              className={`num min-h-[38px] min-w-[42px] px-2 rounded-lg text-xs font-semibold border transition-colors ${
                                active
                                  ? 'bg-slate-900 text-white border-slate-900'
                                  : 'bg-white text-slate-700 border-slate-200 hover:border-slate-400'
                              }`}
                            >
                              {q}x
                            </button>
                          );
                        })}
                        <input
                          type="number"
                          inputMode="decimal"
                          step="0.1"
                          min="0.1"
                          max="10"
                          value={multStr}
                          onChange={(e) =>
                            setMultipliers((prev) => ({
                              ...prev,
                              [preset.preset_id]: e.target.value,
                            }))
                          }
                          aria-label={`${preset.name} 份量倍率`}
                          className="num w-[64px] min-h-[38px] rounded-lg border border-slate-300 bg-white px-2 text-xs text-center text-slate-900 focus:border-slate-900 focus:outline-none"
                        />
                      </div>

                      <button
                        type="button"
                        disabled={
                          isSubmitting ||
                          isMenuBlocked ||
                          submittingKey !== null
                        }
                        onClick={() => handleQuickAdd(preset)}
                        className="min-h-[40px] px-4 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 transition-colors disabled:opacity-40 whitespace-nowrap shrink-0"
                      >
                        {isSubmitting ? '寫入中...' : '加入紀錄'}
                      </button>
                    </div>

                    {cardError[preset.preset_id] && (
                      <p className="mt-2 text-xs text-red-600 font-medium break-words">
                        {cardError[preset.preset_id]}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        /* Manual Entry Form (Pure Daily_Log entry — creating presets is done in 食材庫管理) */
        <form onSubmit={handleManualSubmit} className="p-4 space-y-3.5">
          {manualError && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700 font-medium break-words">
              {manualError}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="min-w-0">
              <label className="block text-xs font-medium text-slate-700 mb-1">
                食物名稱 *
              </label>
              <input
                type="text"
                value={manualName}
                onChange={(e) => setManualName(e.target.value)}
                placeholder="例如：香煎鮭魚排"
                className="w-full min-w-0 min-h-[44px] rounded-lg border border-slate-300 px-3 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                required
              />
            </div>
            <div className="grid grid-cols-2 gap-2 min-w-0">
              <div className="min-w-0">
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  單位說明
                </label>
                <input
                  type="text"
                  value={manualUnit}
                  onChange={(e) => setManualUnit(e.target.value)}
                  placeholder="1份 (100g)"
                  className="w-full min-w-0 min-h-[44px] rounded-lg border border-slate-300 px-3 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                />
              </div>
              <div className="min-w-0">
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  倍率 (0.1–10)
                </label>
                <input
                  type="number"
                  inputMode="decimal"
                  step="0.1"
                  min="0.1"
                  max="10"
                  value={manualMult}
                  onChange={(e) => setManualMult(e.target.value)}
                  className="num w-full min-w-0 min-h-[44px] rounded-lg border border-slate-300 px-3 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                />
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <div className="min-w-0">
              <label className="block text-xs font-medium text-slate-700 mb-1">
                熱量 (kcal) *
              </label>
              <input
                type="number"
                inputMode="decimal"
                step="0.1"
                min="0"
                value={manualKcal}
                onChange={(e) => setManualKcal(e.target.value)}
                placeholder="0"
                required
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
                value={manualProtein}
                onChange={(e) => setManualProtein(e.target.value)}
                placeholder="0"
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
                value={manualCarbs}
                onChange={(e) => setManualCarbs(e.target.value)}
                placeholder="0"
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
                value={manualFat}
                onChange={(e) => setManualFat(e.target.value)}
                placeholder="0"
                className="num w-full min-w-0 min-h-[44px] rounded-lg border border-slate-300 px-3 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
              />
            </div>
          </div>

          {/* Save to Food_Presets option */}
          <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 space-y-2.5 max-w-full">
            <label className="flex items-center gap-2.5 cursor-pointer min-h-[32px] min-w-0">
              <input
                type="checkbox"
                checked={saveToPresets}
                onChange={(e) => setSaveToPresets(e.target.checked)}
                className="h-4 w-4 shrink-0 rounded border-slate-300 text-slate-900 focus:ring-slate-900"
              />
              <span className="text-xs font-semibold text-slate-800 break-words min-w-0">
                同時儲存至常用食材庫（以 1x 基準值存入單品）
              </span>
            </label>
            {saveToPresets && (
              <div className="min-w-0">
                <label className="block text-xs text-slate-600 mb-1">
                  分類標籤（可直接點選已有分類或輸入新分類）
                </label>
                <CategorySelector
                  value={manualCategory}
                  onChange={setManualCategory}
                  existingCategories={categories}
                  placeholder="例如：超商、蛋白質、主食、飲品"
                  compact
                />
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="num text-xs text-slate-600 min-w-0">
              {manualKcal !== '' && Number(manualMult) > 0 && (
                <span>
                  預計寫入：
                  <strong className="text-slate-900 ml-1">
                    {formatNum(
                      round1(Number(manualKcal || 0) * Number(manualMult || 1)),
                      true
                    )}{' '}
                    kcal
                  </strong>
                </span>
              )}
            </div>
            <button
              type="submit"
              disabled={submittingKey !== null}
              className="min-h-[44px] px-5 rounded-lg bg-slate-900 text-white text-sm font-semibold hover:bg-slate-800 transition-colors disabled:opacity-40 whitespace-nowrap shrink-0"
            >
              {submittingKey === 'add_manual' ? '寫入中...' : '加入當日紀錄'}
            </button>
          </div>
        </form>
      )}
    </section>
  );
};
