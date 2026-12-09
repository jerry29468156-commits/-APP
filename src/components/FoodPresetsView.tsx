import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpDown,
  ChevronDown,
  ChevronUp,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
} from 'lucide-react';
import type {
  FoodPreset,
  FoodPresetType,
  MacroValues,
  MenuEvaluation,
  MenuItemRef,
} from '../types';
import {
  computeMenuTotalsFromItems,
  formatNum,
  generateUniqueId,
  round1,
  validateMacroFields,
  validateMultiplier,
} from '../utils/dateAndMath';
import { CategorySelector } from './CategorySelector';

type PresetSortKey =
  | 'default'
  | 'name_asc'
  | 'category_asc'
  | 'kcal_asc'
  | 'kcal_desc'
  | 'protein_desc'
  | 'carbs_asc'
  | 'fat_asc';

interface FoodPresetsViewProps {
  presets: FoodPreset[];
  menuEvaluations: Map<string, MenuEvaluation>;
  pendingPresetIds: Set<string>;
  submittingKey: string | null;
  onSaveNew: (preset: FoodPreset) => Promise<boolean>;
  onEditPreset: (preset: FoodPreset) => void;
  onDeletePreset: (preset: FoodPreset) => void;
  onSyncStaleMenu: (preset: FoodPreset, computed: MacroValues) => void;
}

export const FoodPresetsView: React.FC<FoodPresetsViewProps> = ({
  presets,
  menuEvaluations,
  pendingPresetIds,
  submittingKey,
  onSaveNew,
  onEditPreset,
  onDeletePreset,
  onSyncStaleMenu,
}) => {
  // Creation form state (preserved if write fails or encounters HTTP 401)
  const [formType, setFormType] = useState<FoodPresetType>('single');
  const [category, setCategory] = useState('');
  const [name, setName] = useState('');
  const [unitLabel, setUnitLabel] = useState('1份');
  const [kcalStr, setKcalStr] = useState('');
  const [proteinStr, setProteinStr] = useState('');
  const [carbsStr, setCarbsStr] = useState('');
  const [fatStr, setFatStr] = useState('');
  const [menuItems, setMenuItems] = useState<
    Array<{ preset_id: string; qtyStr: string }>
  >([]);
  const [selectedSingleToAdd, setSelectedSingleToAdd] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  // List filter & sort state
  const [typeFilter, setTypeFilter] = useState<'all' | 'menu' | 'single'>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState<PresetSortKey>('default');
  const [expandedMenus, setExpandedMenus] = useState<Record<string, boolean>>(
    {}
  );

  // Strictly single items ONLY (prohibits nested menus)
  const singlePresets = useMemo(
    () => presets.filter((p) => p.type === 'single'),
    [presets]
  );

  const singlesMap = useMemo(() => {
    const map = new Map<string, FoodPreset>();
    for (const s of singlePresets) map.set(s.preset_id, s);
    return map;
  }, [singlePresets]);

  useEffect(() => {
    if (
      singlePresets.length > 0 &&
      (!selectedSingleToAdd || !singlesMap.has(selectedSingleToAdd))
    ) {
      setSelectedSingleToAdd(singlePresets[0].preset_id);
    }
  }, [singlePresets, singlesMap, selectedSingleToAdd]);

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

  const validMenuRefs: MenuItemRef[] = menuItems
    .map((m) => ({ preset_id: m.preset_id, qty: Number(m.qtyStr) }))
    .filter(
      (m) => singlesMap.has(m.preset_id) && Number.isFinite(m.qty) && m.qty > 0
    );

  const computedMenuTotals = computeMenuTotalsFromItems(
    validMenuRefs,
    singlesMap
  );

  const handleSwitchFormType = (nextType: FoodPresetType) => {
    setFormType(nextType);
    setFormError(null);
    if (nextType === 'menu') {
      if (!category.trim()) setCategory('固定套餐');
      if (!unitLabel.trim() || unitLabel.trim() === '1份') {
        setUnitLabel('1組套餐');
      }
    } else {
      if (category.trim() === '固定套餐') setCategory('');
      if (!unitLabel.trim() || unitLabel.trim() === '1組套餐') {
        setUnitLabel('1份');
      }
    }
  };

  const handleAddSingleToMenu = () => {
    if (!selectedSingleToAdd) return;
    if (menuItems.some((m) => m.preset_id === selectedSingleToAdd)) {
      setFormError('此單品已在菜單清單中，可直接調整數量。');
      return;
    }
    setFormError(null);
    setMenuItems((prev) => [
      ...prev,
      { preset_id: selectedSingleToAdd, qtyStr: '1' },
    ]);
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (!name.trim()) {
      setFormError('請輸入名稱');
      return;
    }

    if (formType === 'single') {
      const macros = {
        kcal: Number(kcalStr === '' ? NaN : kcalStr),
        protein: Number(proteinStr === '' ? 0 : proteinStr),
        carbs: Number(carbsStr === '' ? 0 : carbsStr),
        fat: Number(fatStr === '' ? 0 : fatStr),
      };
      const macroErr = validateMacroFields(macros);
      if (macroErr) {
        setFormError(macroErr);
        return;
      }

      const preset: FoodPreset = {
        preset_id: generateUniqueId('pre'),
        type: 'single',
        category: category.trim() || '未分類',
        name: name.trim(),
        unit_label: unitLabel.trim() || '1份',
        kcal: round1(macros.kcal),
        protein: round1(macros.protein),
        carbs: round1(macros.carbs),
        fat: round1(macros.fat),
        menu_items: '',
      };

      const ok = await onSaveNew(preset);
      if (ok) {
        setName('');
        setCategory('');
        setUnitLabel('1份');
        setKcalStr('');
        setProteinStr('');
        setCarbsStr('');
        setFatStr('');
      }
      return;
    }

    // Menu validation
    if (menuItems.length === 0) {
      setFormError('常用菜單至少必須包含 1 項單品食物');
      return;
    }

    const normalizedItems: MenuItemRef[] = [];
    for (const item of menuItems) {
      if (!singlesMap.has(item.preset_id)) {
        setFormError('菜單包含無效或不存在的單品項目，請先移除');
        return;
      }
      const q = Number(item.qtyStr);
      const qErr = validateMultiplier(q, '單品數量');
      if (qErr) {
        setFormError(qErr);
        return;
      }
      normalizedItems.push({ preset_id: item.preset_id, qty: round1(q) });
    }

    const totals = computeMenuTotalsFromItems(normalizedItems, singlesMap);
    const menuPreset: FoodPreset = {
      preset_id: generateUniqueId('pre'),
      type: 'menu',
      category: category.trim() || '固定套餐',
      name: name.trim(),
      unit_label: unitLabel.trim() || '1組套餐',
      kcal: totals.kcal,
      protein: totals.protein,
      carbs: totals.carbs,
      fat: totals.fat,
      menu_items: JSON.stringify(normalizedItems),
    };

    const ok = await onSaveNew(menuPreset);
    if (ok) {
      setName('');
      setCategory('固定套餐');
      setUnitLabel('1組套餐');
      setMenuItems([]);
    }
  };

  return (
    <div className="space-y-4 max-w-full overflow-x-hidden">
      {/* Page Title */}
      <div className="min-w-0">
        <h1 className="text-lg font-bold text-slate-900">食材庫管理</h1>
        <p className="text-xs text-slate-500 mt-0.5 break-words">
          建立與管理常用單品食物及固定菜單組合（寫入 Food_Presets）；修改單品時將自動重算關聯菜單，既有歷史飲食紀錄保持原快照不變
        </p>
      </div>

      {/* 2-Column Layout on Wide Screens (>= 1024px), Stacked on Smaller Screens */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start max-w-full">
        {/* Left: Create Single / Menu Preset Form */}
        <section className="lg:col-span-5 lg:sticky lg:top-20 min-w-0 max-w-full rounded-xl border border-slate-200 bg-white overflow-hidden">
          <div className="px-4 py-3.5 border-b border-slate-100 space-y-2.5">
            <h2 className="text-sm font-semibold text-slate-900">
              新增單品／常用菜單
            </h2>
            <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-slate-100 w-fit max-w-full">
              <button
                type="button"
                onClick={() => handleSwitchFormType('single')}
                className={`min-h-[36px] px-3 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                  formType === 'single'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                新增單品
              </button>
              <button
                type="button"
                onClick={() => handleSwitchFormType('menu')}
                className={`min-h-[36px] px-3 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                  formType === 'menu'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                新增常用菜單
              </button>
            </div>
          </div>

          <form onSubmit={handleCreateSubmit} className="p-4 space-y-3.5">
            {formError && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700 font-medium break-words">
                {formError}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="sm:col-span-2 min-w-0">
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  名稱 *
                </label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={
                    formType === 'menu'
                      ? '例如：超商高蛋白早餐組'
                      : '例如：舒肥雞胸肉'
                  }
                  className="w-full min-w-0 min-h-[44px] rounded-lg border border-slate-300 px-3 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                  required
                />
              </div>

              <div className="sm:col-span-2 min-w-0">
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  基準單位說明
                </label>
                <input
                  type="text"
                  value={unitLabel}
                  onChange={(e) => setUnitLabel(e.target.value)}
                  placeholder={formType === 'menu' ? '1組套餐' : '1份 (100g)'}
                  className="w-full min-w-0 min-h-[44px] rounded-lg border border-slate-300 px-3 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                />
              </div>

              <div className="sm:col-span-2 min-w-0">
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  分類標籤（可直接點選已有分類或輸入新分類）
                </label>
                <CategorySelector
                  value={category}
                  onChange={setCategory}
                  existingCategories={categories}
                  placeholder="例如：超商、蛋白質、主食"
                />
              </div>
            </div>

            {formType === 'single' ? (
              <div className="grid grid-cols-2 gap-2.5">
                <div className="min-w-0">
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    熱量 (kcal) *
                  </label>
                  <input
                    type="number"
                    inputMode="decimal"
                    step="0.1"
                    min="0"
                    value={kcalStr}
                    onChange={(e) => setKcalStr(e.target.value)}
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
                    value={proteinStr}
                    onChange={(e) => setProteinStr(e.target.value)}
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
                    value={carbsStr}
                    onChange={(e) => setCarbsStr(e.target.value)}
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
                    value={fatStr}
                    onChange={(e) => setFatStr(e.target.value)}
                    placeholder="0"
                    className="num w-full min-w-0 min-h-[44px] rounded-lg border border-slate-300 px-3 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                  />
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="min-w-0">
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    加入單品組成（僅可選取單品，禁止巢狀引用菜單）
                  </label>
                  {singlePresets.length === 0 ? (
                    <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2.5 break-words">
                      目前尚無任何單品食物，請先切換至「新增單品」建立食物項目後再組合菜單。
                    </p>
                  ) : (
                    <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
                      <select
                        value={selectedSingleToAdd}
                        onChange={(e) => setSelectedSingleToAdd(e.target.value)}
                        className="flex-1 min-w-0 w-full min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                      >
                        {singlePresets.map((s) => (
                          <option key={s.preset_id} value={s.preset_id}>
                            {s.name} ({s.unit_label || '1份'} ·{' '}
                            {formatNum(s.kcal)} kcal)
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={handleAddSingleToMenu}
                        className="min-h-[44px] px-3.5 rounded-lg border border-slate-300 bg-slate-50 text-xs font-semibold text-slate-900 hover:bg-slate-100 inline-flex items-center gap-1 whitespace-nowrap shrink-0"
                      >
                        <Plus className="h-4 w-4" />
                        加入
                      </button>
                    </div>
                  )}
                </div>

                {menuItems.length > 0 && (
                  <div className="rounded-lg border border-slate-200 divide-y divide-slate-100 overflow-hidden">
                    {menuItems.map((item) => {
                      const s = singlesMap.get(item.preset_id);
                      if (!s) return null;
                      return (
                        <div
                          key={item.preset_id}
                          className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-white"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="text-xs font-semibold text-slate-900 break-words">
                              {s.name}
                            </div>
                            <div className="num text-[11px] text-slate-500">
                              基準 {formatNum(s.kcal)} kcal · 蛋{' '}
                              {formatNum(s.protein)}g
                            </div>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <label className="text-[11px] text-slate-500">
                              數量
                            </label>
                            <input
                              type="number"
                              inputMode="decimal"
                              step="0.1"
                              min="0.1"
                              max="10"
                              value={item.qtyStr}
                              onChange={(e) =>
                                setMenuItems((prev) =>
                                  prev.map((row) =>
                                    row.preset_id === item.preset_id
                                      ? { ...row, qtyStr: e.target.value }
                                      : row
                                  )
                                )
                              }
                              className="num w-16 min-h-[38px] rounded-md border border-slate-300 px-2 text-xs text-center text-slate-900"
                            />
                            <button
                              type="button"
                              onClick={() =>
                                setMenuItems((prev) =>
                                  prev.filter(
                                    (r) => r.preset_id !== item.preset_id
                                  )
                                )
                              }
                              className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-md text-slate-400 hover:text-red-700 hover:bg-red-50"
                              aria-label={`移除 ${s.name}`}
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                <div className="rounded-lg bg-slate-50 border border-slate-200 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-slate-700">
                    自動加總預覽
                  </span>
                  <div className="num flex flex-wrap items-center gap-x-3 gap-y-1 text-slate-900 font-semibold">
                    <span>{formatNum(computedMenuTotals.kcal, true)} kcal</span>
                    <span>
                      蛋 {formatNum(computedMenuTotals.protein, true)}g
                    </span>
                    <span>碳 {formatNum(computedMenuTotals.carbs, true)}g</span>
                    <span>脂 {formatNum(computedMenuTotals.fat, true)}g</span>
                  </div>
                </div>
              </div>
            )}

            <button
              type="submit"
              disabled={submittingKey !== null}
              className="w-full min-h-[44px] px-4 rounded-lg bg-slate-900 text-white text-sm font-semibold hover:bg-slate-800 transition-colors disabled:opacity-40 inline-flex items-center justify-center gap-1.5"
            >
              <Plus className="h-4 w-4" />
              {submittingKey?.startsWith('add_preset_')
                ? '寫入中...'
                : formType === 'menu'
                ? '新增常用菜單至食物庫'
                : '新增單品至食物庫'}
            </button>
          </form>
        </section>

        {/* Right: Full Preset Management List */}
        <section className="lg:col-span-7 min-w-0 max-w-full rounded-xl border border-slate-200 bg-white overflow-hidden">
          <div className="px-4 py-3.5 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-baseline gap-2 min-w-0">
              <h2 className="text-sm font-semibold text-slate-900">
                常用食物庫列表
              </h2>
              <span className="num text-xs text-slate-500">
                顯示 {filteredPresets.length} / 共 {presets.length} 筆
              </span>
            </div>

            <div className="flex items-center gap-1.5 min-w-0">
              <ArrowUpDown className="h-3.5 w-3.5 text-slate-400 shrink-0" />
              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as PresetSortKey)}
                aria-label="食材庫排序方式"
                className="min-h-[38px] max-w-full rounded-lg border border-slate-200 bg-slate-50/70 px-2.5 text-xs font-medium text-slate-800 focus:bg-white focus:border-slate-900 focus:outline-none"
              >
                <option value="default">排序：預設順序</option>
                <option value="name_asc">排序：名稱（筆畫／A→Z）</option>
                <option value="category_asc">排序：分類</option>
                <option value="kcal_asc">排序：熱量（低 → 高）</option>
                <option value="kcal_desc">排序：熱量（高 → 低）</option>
                <option value="protein_desc">排序：蛋白質（高 → 低）</option>
                <option value="carbs_asc">排序：碳水（低 → 高）</option>
                <option value="fat_asc">排序：脂肪（低 → 高）</option>
              </select>
            </div>
          </div>

          <div className="p-4 space-y-3.5">
            {/* Type Filter + Search */}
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

            {/* Wrapped Category Filter Tags (No horizontal scroll) */}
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

            {/* Presets List */}
            {filteredPresets.length === 0 ? (
              <div className="rounded-lg border border-dashed border-slate-200 bg-slate-50/50 px-5 py-10 text-center">
                <p className="text-sm font-medium text-slate-700">
                  {presets.length === 0
                    ? '常用食物庫目前是空的'
                    : '找不到符合篩選條件的食物或菜單'}
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  {presets.length === 0
                    ? '請使用左側（或上方）表單建立您的第一筆單品食物或常用菜單。'
                    : '請嘗試清除搜尋關鍵字或切換其他分類。'}
                </p>
              </div>
            ) : (
              <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
                {filteredPresets.map((preset) => {
                  const evalInfo =
                    preset.type === 'menu'
                      ? menuEvaluations.get(preset.preset_id)
                      : undefined;
                  const isCorrupt = evalInfo?.status === 'corrupt';
                  const isStale = evalInfo?.status === 'stale';
                  const isExpanded = !!expandedMenus[preset.preset_id];
                  const isSyncing =
                    submittingKey === `sync_menu_${preset.preset_id}`;
                  const isPending = pendingPresetIds.has(preset.preset_id);

                  return (
                    <div
                      key={preset.preset_id}
                      className="p-3.5 sm:p-4 bg-white hover:bg-slate-50/40 transition-colors min-w-0"
                    >
                      <div className="flex items-start justify-between gap-2.5">
                        <div className="min-w-0 flex-1">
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

                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            disabled={submittingKey !== null}
                            onClick={() => onEditPreset(preset)}
                            className="min-h-[40px] px-2.5 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1 disabled:opacity-40 whitespace-nowrap"
                            title="編輯項目"
                            aria-label={`編輯 ${preset.name}`}
                          >
                            <Pencil className="h-3.5 w-3.5" />
                            <span>編輯</span>
                          </button>
                          <button
                            type="button"
                            disabled={submittingKey !== null}
                            onClick={() => onDeletePreset(preset)}
                            className="min-h-[40px] px-2.5 rounded-lg border border-red-200 bg-white text-xs font-semibold text-red-700 hover:bg-red-50 inline-flex items-center gap-1 disabled:opacity-40 whitespace-nowrap"
                            title="刪除項目"
                            aria-label={`刪除 ${preset.name}`}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            <span>刪除</span>
                          </button>
                        </div>
                      </div>

                      {/* Macro Summary */}
                      <div className="mt-2 flex flex-wrap items-center gap-x-3.5 gap-y-1 num text-xs text-slate-700">
                        <span className="font-bold text-slate-900">
                          {formatNum(preset.kcal, true)} kcal
                        </span>
                        <span>蛋 {formatNum(preset.protein, true)}g</span>
                        <span>碳 {formatNum(preset.carbs, true)}g</span>
                        <span>脂 {formatNum(preset.fat, true)}g</span>
                      </div>

                      {/* Menu Anomaly Notices */}
                      {isCorrupt && evalInfo?.errorReason && (
                        <div className="mt-2.5 rounded-lg border border-red-200 bg-red-50/80 px-3 py-2 text-xs text-red-800 flex flex-wrap items-center justify-between gap-2">
                          <span className="break-words min-w-0 flex-1">
                            {evalInfo.errorReason}（修正前不可加入紀錄）
                          </span>
                          <button
                            type="button"
                            onClick={() => onEditPreset(preset)}
                            className="min-h-[34px] px-2.5 rounded-md bg-white border border-red-200 text-red-800 font-semibold hover:bg-red-100 whitespace-nowrap shrink-0"
                          >
                            編輯修正
                          </button>
                        </div>
                      )}

                      {isStale && evalInfo?.computedTotals && (
                        <div className="mt-2.5 rounded-lg border border-amber-200 bg-amber-50/90 px-3 py-2 text-xs text-amber-900 flex flex-wrap items-center justify-between gap-2">
                          <span className="num break-words min-w-0 flex-1">
                            最新加總為{' '}
                            {formatNum(evalInfo.computedTotals.kcal, true)} kcal
                            （蛋{' '}
                            {formatNum(evalInfo.computedTotals.protein, true)}g
                            / 碳{' '}
                            {formatNum(evalInfo.computedTotals.carbs, true)}g /
                            脂 {formatNum(evalInfo.computedTotals.fat, true)}g）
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

                      {/* Expandable Menu Composition */}
                      {preset.type === 'menu' && !isCorrupt && evalInfo && (
                        <div className="mt-2">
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
                              {evalInfo.resolvedItems.map(
                                ({ preset: s, qty }) => (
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
                                      {formatNum(round1(s.kcal * qty), true)}{' '}
                                      kcal
                                    </span>
                                  </div>
                                )
                              )}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
};
