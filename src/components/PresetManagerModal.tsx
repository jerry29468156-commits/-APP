import React, { useEffect, useMemo, useState } from 'react';
import { Plus, Trash2, X } from 'lucide-react';
import type { FoodPreset, FoodPresetType, MenuItemRef } from '../types';
import {
  computeMenuTotalsFromItems,
  findReferencingMenus,
  formatNum,
  generateUniqueId,
  round1,
  validateMacroFields,
  validateMultiplier,
} from '../utils/dateAndMath';
import { CategorySelector } from './CategorySelector';

interface PresetManagerModalProps {
  open: boolean;
  editingPreset: FoodPreset | null;
  initialType: FoodPresetType;
  allPresets: FoodPreset[];
  onClose: () => void;
  onSaveNew: (preset: FoodPreset) => void;
  onSaveEdit: (updated: FoodPreset, original: FoodPreset) => void;
}

export const PresetManagerModal: React.FC<PresetManagerModalProps> = ({
  open,
  editingPreset,
  initialType,
  allPresets,
  onClose,
  onSaveNew,
  onSaveEdit,
}) => {
  const isEditing = editingPreset !== null;
  const [type, setType] = useState<FoodPresetType>(initialType);
  const [category, setCategory] = useState('');
  const [name, setName] = useState('');
  const [unitLabel, setUnitLabel] = useState('');
  const [kcalStr, setKcalStr] = useState('');
  const [proteinStr, setProteinStr] = useState('');
  const [carbsStr, setCarbsStr] = useState('');
  const [fatStr, setFatStr] = useState('');
  const [menuItems, setMenuItems] = useState<Array<{ preset_id: string; qtyStr: string }>>([]);
  const [selectedSingleToAdd, setSelectedSingleToAdd] = useState('');
  const [error, setError] = useState<string | null>(null);

  // Strictly single items ONLY (prohibits nested menus)
  const singlePresets = useMemo(
    () => allPresets.filter((p) => p.type === 'single'),
    [allPresets]
  );

  const singlesMap = useMemo(() => {
    const map = new Map<string, FoodPreset>();
    for (const s of singlePresets) map.set(s.preset_id, s);
    return map;
  }, [singlePresets]);

  const referencingMenus = useMemo(() => {
    if (!editingPreset || editingPreset.type !== 'single') return [];
    return findReferencingMenus(editingPreset.preset_id, allPresets);
  }, [editingPreset, allPresets]);

  const existingCategories = useMemo(() => {
    const set = new Set<string>();
    for (const p of allPresets) {
      if (p.category.trim()) set.add(p.category.trim());
    }
    return Array.from(set).sort();
  }, [allPresets]);

  useEffect(() => {
    if (!open) return;
    setError(null);
    if (editingPreset) {
      setType(editingPreset.type);
      setCategory(editingPreset.category);
      setName(editingPreset.name);
      setUnitLabel(editingPreset.unit_label);
      setKcalStr(String(editingPreset.kcal));
      setProteinStr(String(editingPreset.protein));
      setCarbsStr(String(editingPreset.carbs));
      setFatStr(String(editingPreset.fat));

      if (editingPreset.type === 'menu') {
        try {
          const parsed = JSON.parse(editingPreset.menu_items);
          if (Array.isArray(parsed)) {
            const validRows = parsed
              .filter(
                (r) =>
                  r &&
                  typeof r === 'object' &&
                  typeof r.preset_id === 'string' &&
                  singlesMap.has(r.preset_id)
              )
              .map((r) => ({
                preset_id: r.preset_id as string,
                qtyStr: String(r.qty ?? 1),
              }));
            setMenuItems(validRows);
          } else {
            setMenuItems([]);
          }
        } catch {
          setMenuItems([]);
        }
      } else {
        setMenuItems([]);
      }
    } else {
      setType(initialType);
      setCategory(initialType === 'menu' ? '固定套餐' : '');
      setName('');
      setUnitLabel(initialType === 'menu' ? '1組套餐' : '1份');
      setKcalStr('');
      setProteinStr('');
      setCarbsStr('');
      setFatStr('');
      setMenuItems([]);
    }
    setSelectedSingleToAdd(singlePresets[0]?.preset_id ?? '');
  }, [open, editingPreset, initialType, singlePresets, singlesMap]);

  if (!open) return null;

  const validMenuRefs: MenuItemRef[] = menuItems
    .map((m) => ({ preset_id: m.preset_id, qty: Number(m.qtyStr) }))
    .filter(
      (m) => singlesMap.has(m.preset_id) && Number.isFinite(m.qty) && m.qty > 0
    );

  const computedMenuTotals = computeMenuTotalsFromItems(validMenuRefs, singlesMap);

  const handleAddSingleToMenu = () => {
    if (!selectedSingleToAdd) return;
    if (menuItems.some((m) => m.preset_id === selectedSingleToAdd)) {
      setError('此單品已在菜單清單中，可直接調整數量。');
      return;
    }
    setError(null);
    setMenuItems((prev) => [
      ...prev,
      { preset_id: selectedSingleToAdd, qtyStr: '1' },
    ]);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!name.trim()) {
      setError('請輸入名稱');
      return;
    }

    if (type === 'single') {
      const macros = {
        kcal: Number(kcalStr === '' ? NaN : kcalStr),
        protein: Number(proteinStr === '' ? 0 : proteinStr),
        carbs: Number(carbsStr === '' ? 0 : carbsStr),
        fat: Number(fatStr === '' ? 0 : fatStr),
      };
      const macroErr = validateMacroFields(macros);
      if (macroErr) {
        setError(macroErr);
        return;
      }

      const preset: FoodPreset = {
        preset_id: editingPreset ? editingPreset.preset_id : generateUniqueId('pre'),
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

      if (editingPreset) {
        onSaveEdit(preset, editingPreset);
      } else {
        onSaveNew(preset);
      }
      return;
    }

    // Menu validation
    if (menuItems.length === 0) {
      setError('常用菜單至少必須包含 1 項單品食物');
      return;
    }

    const normalizedItems: MenuItemRef[] = [];
    for (const item of menuItems) {
      if (!singlesMap.has(item.preset_id)) {
        setError('菜單包含無效或不存在的單品項目，請先移除');
        return;
      }
      const q = Number(item.qtyStr);
      const qErr = validateMultiplier(q, '單品數量');
      if (qErr) {
        setError(qErr);
        return;
      }
      normalizedItems.push({ preset_id: item.preset_id, qty: round1(q) });
    }

    const totals = computeMenuTotalsFromItems(normalizedItems, singlesMap);
    const menuPreset: FoodPreset = {
      preset_id: editingPreset ? editingPreset.preset_id : generateUniqueId('pre'),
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

    if (editingPreset) {
      onSaveEdit(menuPreset, editingPreset);
    } else {
      onSaveNew(menuPreset);
    }
  };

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
              {isEditing
                ? `編輯${type === 'menu' ? '常用菜單' : '單品食物'}`
                : `新增${type === 'menu' ? '常用菜單' : '單品食物'}`}
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              {type === 'menu'
                ? '菜單僅能由「單品食物」組成，營養素將自動加總並四捨五入至小數點後一位'
                : '基準單位數值將存入 Food_Presets，不回寫既有的 Daily_Log 歷史紀錄'}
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
          {!isEditing && (
            <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 w-fit">
              <button
                type="button"
                onClick={() => setType('single')}
                className={`min-h-[36px] px-3.5 rounded-md text-xs font-semibold transition-colors ${
                  type === 'single'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                單品食物 (single)
              </button>
              <button
                type="button"
                onClick={() => setType('menu')}
                className={`min-h-[36px] px-3.5 rounded-md text-xs font-semibold transition-colors ${
                  type === 'menu'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                常用菜單 (menu)
              </button>
            </div>
          )}

          {referencingMenus.length > 0 && (
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-700 leading-relaxed">
              此單品目前被以下 {referencingMenus.length} 個菜單引用：
              <strong className="text-slate-900">
                {referencingMenus.map((m) => `「${m.name}」`).join('、')}
              </strong>
              。存檔時將在同一批次自動重算並更新這些菜單的營養素（既有飲食紀錄不受影響）。
            </div>
          )}

          {error && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700 font-medium">
              {error}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">
                名稱 *
              </label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={
                  type === 'menu' ? '例如：超商高蛋白早餐組' : '例如：舒肥雞胸肉'
                }
                className="w-full min-h-[44px] rounded-lg border border-slate-300 px-3 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                required
              />
            </div>
            <div className="sm:col-span-2 min-w-0">
              <label className="block text-xs font-medium text-slate-700 mb-1">
                單位說明
              </label>
              <input
                type="text"
                value={unitLabel}
                onChange={(e) => setUnitLabel(e.target.value)}
                placeholder={type === 'menu' ? '1組套餐' : '1份 (100g)'}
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
                existingCategories={existingCategories}
                placeholder="例如：超商、蛋白質、主食"
              />
            </div>
          </div>

          {type === 'single' ? (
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
                  value={kcalStr}
                  onChange={(e) => setKcalStr(e.target.value)}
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
                  className="num w-full min-w-0 min-h-[44px] rounded-lg border border-slate-300 px-3 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                />
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  加入單品組成（僅可選取單品，禁止巢狀引用菜單）
                </label>
                {singlePresets.length === 0 ? (
                  <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2.5">
                    目前尚無任何單品食物，請先建立「單品食物」後再組合菜單。
                  </p>
                ) : (
                  <div className="flex items-center gap-2">
                    <select
                      value={selectedSingleToAdd}
                      onChange={(e) => setSelectedSingleToAdd(e.target.value)}
                      className="flex-1 min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                    >
                      {singlePresets.map((s) => (
                        <option key={s.preset_id} value={s.preset_id}>
                          {s.name} ({s.unit_label || '1份'} · {formatNum(s.kcal)} kcal)
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={handleAddSingleToMenu}
                      className="min-h-[44px] px-3.5 rounded-lg border border-slate-300 bg-slate-50 text-xs font-semibold text-slate-900 hover:bg-slate-100 inline-flex items-center gap-1 whitespace-nowrap"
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
                        className="flex items-center justify-between gap-2 px-3 py-2 bg-white"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-semibold text-slate-900 truncate">
                            {s.name}
                          </div>
                          <div className="num text-[11px] text-slate-500">
                            基準 {formatNum(s.kcal)} kcal · 蛋 {formatNum(s.protein)}g
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <label className="text-[11px] text-slate-500">數量</label>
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
                                prev.filter((r) => r.preset_id !== item.preset_id)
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

              {/* Live Menu Sum Preview */}
              <div className="rounded-lg bg-slate-50 border border-slate-200 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-slate-700">自動加總預覽</span>
                <div className="num flex items-center gap-3 text-slate-900 font-semibold">
                  <span>{formatNum(computedMenuTotals.kcal, true)} kcal</span>
                  <span>蛋 {formatNum(computedMenuTotals.protein, true)}g</span>
                  <span>碳 {formatNum(computedMenuTotals.carbs, true)}g</span>
                  <span>脂 {formatNum(computedMenuTotals.fat, true)}g</span>
                </div>
              </div>
            </div>
          )}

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
              {isEditing ? '下一步確認儲存' : '新增至食物庫'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
