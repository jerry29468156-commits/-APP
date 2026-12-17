import type {
  DailyLogEntry,
  FoodPreset,
  MacroValues,
  MealType,
  MenuEvaluation,
  MenuItemRef,
  TargetPlan,
} from '../types';

export const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Round to 1 decimal place consistently across all nutrition calculations.
 */
export function round1(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round((value + Number.EPSILON) * 10) / 10;
}

/**
 * Format numeric value with up to 1 decimal place (fixed 1 decimal for alignment when requested).
 */
export function formatNum(value: number, fixed1 = false): string {
  const r = round1(value);
  return fixed1 ? r.toFixed(1) : Number.isInteger(r) ? String(r) : r.toFixed(1);
}

/**
 * Get current date string (yyyy-MM-dd) strictly in Asia/Taipei timezone.
 */
export function getTaipeiToday(): string {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Taipei',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  return formatter.format(new Date());
}

/**
 * Get current 24-hour HH:mm string strictly in Asia/Taipei timezone.
 */
export function getTaipeiNowHHmm(): string {
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Taipei',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  const parts = formatter.formatToParts(new Date());
  const hh = parts.find((p) => p.type === 'hour')?.value ?? '00';
  const mm = parts.find((p) => p.type === 'minute')?.value ?? '00';
  return `${hh === '24' ? '00' : hh}:${mm}`;
}

/**
 * Pick a sensible default meal type from current Asia/Taipei time (or supplied HH:mm).
 */
export function getDefaultMealTypeByTime(hhmm = getTaipeiNowHHmm()): MealType {
  const hour = Number(hhmm.split(':')[0]);
  if (!Number.isFinite(hour)) return '午餐';
  if (hour >= 5 && hour < 11) return '早餐';
  if (hour >= 11 && hour < 15) return '午餐';
  if (hour >= 15 && hour < 17) return '點心';
  if (hour >= 17 && hour < 21) return '晚餐';
  return '宵夜';
}

export function isValidDateStr(value: string): boolean {
  if (!DATE_REGEX.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

/**
 * Shift a yyyy-MM-dd date string by N days safely in UTC calendar arithmetic.
 */
export function shiftDateStr(dateStr: string, deltaDays: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

/**
 * Generate all yyyy-MM-dd dates inclusive from startDate to endDate.
 */
export function enumerateDateRange(startDate: string, endDate: string): string[] {
  if (!isValidDateStr(startDate) || !isValidDateStr(endDate) || startDate > endDate) {
    return [];
  }
  const result: string[] = [];
  let current = startDate;
  let guard = 0;
  while (current <= endDate && guard < 3660) {
    result.push(current);
    current = shiftDateStr(current, 1);
    guard++;
  }
  return result;
}

export function formatWeekdayZh(dateStr: string): string {
  if (!isValidDateStr(dateStr)) return '';
  const [y, m, d] = dateStr.split('-').map(Number);
  const day = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  const names = ['日', '一', '二', '三', '四', '五', '六'];
  return `週${names[day]}`;
}

export function generateUniqueId(prefix: 'rec' | 'pre' | 'plan'): string {
  const rand = Math.random().toString(36).slice(2, 6);
  return `${prefix}_${Date.now()}_${rand}`;
}

/**
 * Directly sum already-rounded stored Daily_Log values so totals match Google Sheets SUMIFS identically.
 */
export function sumDailyLogs(logs: DailyLogEntry[]): MacroValues {
  let kcal = 0;
  let protein = 0;
  let carbs = 0;
  let fat = 0;
  for (const row of logs) {
    kcal += row.kcal;
    protein += row.protein;
    carbs += row.carbs;
    fat += row.fat;
  }
  return {
    kcal: round1(kcal),
    protein: round1(protein),
    carbs: round1(carbs),
    fat: round1(fat),
  };
}

/**
 * Multiply preset nutrition values by portion multiplier, rounding each to 1 decimal place.
 */
export function scaleMacros(base: MacroValues, multiplier: number): MacroValues {
  return {
    kcal: round1(base.kcal * multiplier),
    protein: round1(base.protein * multiplier),
    carbs: round1(base.carbs * multiplier),
    fat: round1(base.fat * multiplier),
  };
}

/**
 * Recalculate an existing Daily_Log entry's macros when multiplier changes,
 * using ONLY the entry's own stored values with divide-by-zero protection.
 */
export function recalculateLogEntryForMultiplier(
  current: MacroValues,
  oldMultiplier: number,
  newMultiplier: number
): MacroValues {
  const safeOld =
    Number.isFinite(oldMultiplier) && oldMultiplier > 0 ? oldMultiplier : 1;
  return {
    kcal: round1((current.kcal / safeOld) * newMultiplier),
    protein: round1((current.protein / safeOld) * newMultiplier),
    carbs: round1((current.carbs / safeOld) * newMultiplier),
    fat: round1((current.fat / safeOld) * newMultiplier),
  };
}

/**
 * Build or update the portion display string cleanly when multiplier changes.
 * Example: "1 × 1份(100g)" -> "2 × 1份(100g)".
 */
export function buildPortionLabel(multiplier: number, unitLabel: string): string {
  const cleanUnit = unitLabel.trim() || '1份';
  const multStr = Number.isInteger(multiplier)
    ? String(multiplier)
    : String(round1(multiplier));
  return `${multStr} × ${cleanUnit}`;
}

export function updatePortionDisplayForMultiplier(
  currentPortion: string,
  newMultiplier: number
): string {
  const multStr = Number.isInteger(newMultiplier)
    ? String(newMultiplier)
    : String(round1(newMultiplier));
  const trimmed = currentPortion.trim();
  const match = trimmed.match(/^(\d+(?:\.\d+)?)\s*[×xX*]\s*(.+)$/);
  if (match) {
    return `${multStr} × ${match[2].trim()}`;
  }
  if (!trimmed) {
    return `${multStr} × 1份`;
  }
  return `${multStr} × ${trimmed}`;
}

/**
 * Parse and validate menu_items JSON safely, computing Σ(single * qty) rounded once to 1 decimal.
 */
export function evaluateMenuPreset(
  menu: FoodPreset,
  singlesById: Map<string, FoodPreset>
): MenuEvaluation {
  let parsed: unknown;
  try {
    parsed = JSON.parse(menu.menu_items);
  } catch {
    return {
      status: 'corrupt',
      items: [],
      resolvedItems: [],
      computedTotals: null,
      errorReason: 'menu_items JSON 格式損壞，無法解析',
    };
  }

  if (!Array.isArray(parsed) || parsed.length === 0) {
    return {
      status: 'corrupt',
      items: [],
      resolvedItems: [],
      computedTotals: null,
      errorReason: '菜單組成清單為空或格式非陣列',
    };
  }

  const items: MenuItemRef[] = [];
  const resolvedItems: Array<{ preset: FoodPreset; qty: number }> = [];
  let sumKcal = 0;
  let sumProtein = 0;
  let sumCarbs = 0;
  let sumFat = 0;

  for (const rawItem of parsed) {
    if (
      !rawItem ||
      typeof rawItem !== 'object' ||
      typeof (rawItem as Record<string, unknown>).preset_id !== 'string'
    ) {
      return {
        status: 'corrupt',
        items: [],
        resolvedItems: [],
        computedTotals: null,
        errorReason: '菜單組成項目缺少有效的 preset_id',
      };
    }

    const presetId = ((rawItem as Record<string, unknown>).preset_id as string).trim();
    const qty = Number((rawItem as Record<string, unknown>).qty);
    if (!Number.isFinite(qty) || qty < 0.1 || qty > 10) {
      return {
        status: 'corrupt',
        items: [],
        resolvedItems: [],
        computedTotals: null,
        errorReason: `項目 ${presetId} 的數量 qty (${String((rawItem as Record<string, unknown>).qty)}) 超出 0.1–10 範圍`,
      };
    }

    const refSingle = singlesById.get(presetId);
    if (!refSingle || refSingle.type !== 'single') {
      return {
        status: 'corrupt',
        items: [],
        resolvedItems: [],
        computedTotals: null,
        errorReason: `參照到不存在或非單品的項目 (${presetId})`,
      };
    }

    items.push({ preset_id: presetId, qty });
    resolvedItems.push({ preset: refSingle, qty });
    sumKcal += refSingle.kcal * qty;
    sumProtein += refSingle.protein * qty;
    sumCarbs += refSingle.carbs * qty;
    sumFat += refSingle.fat * qty;
  }

  const computedTotals: MacroValues = {
    kcal: round1(sumKcal),
    protein: round1(sumProtein),
    carbs: round1(sumCarbs),
    fat: round1(sumFat),
  };

  const isStale =
    round1(menu.kcal) !== computedTotals.kcal ||
    round1(menu.protein) !== computedTotals.protein ||
    round1(menu.carbs) !== computedTotals.carbs ||
    round1(menu.fat) !== computedTotals.fat;

  return {
    status: isStale ? 'stale' : 'ok',
    items,
    resolvedItems,
    computedTotals,
  };
}

/**
 * Compute menu totals directly from an array of MenuItemRef + singles map.
 */
export function computeMenuTotalsFromItems(
  items: MenuItemRef[],
  singlesById: Map<string, FoodPreset>
): MacroValues {
  let kcal = 0;
  let protein = 0;
  let carbs = 0;
  let fat = 0;
  for (const item of items) {
    const s = singlesById.get(item.preset_id);
    if (!s) continue;
    kcal += s.kcal * item.qty;
    protein += s.protein * item.qty;
    carbs += s.carbs * item.qty;
    fat += s.fat * item.qty;
  }
  return {
    kcal: round1(kcal),
    protein: round1(protein),
    carbs: round1(carbs),
    fat: round1(fat),
  };
}

/**
 * Detect any overlapping date ranges among loaded TargetPlans.
 */
export interface PlanOverlapPair {
  planA: TargetPlan;
  planB: TargetPlan;
}

export function findAllPlanOverlaps(plans: TargetPlan[]): PlanOverlapPair[] {
  const overlaps: PlanOverlapPair[] = [];
  for (let i = 0; i < plans.length; i++) {
    for (let j = i + 1; j < plans.length; j++) {
      const a = plans[i];
      const b = plans[j];
      if (a.start_date <= b.end_date && b.start_date <= a.end_date) {
        overlaps.push({ planA: a, planB: b });
      }
    }
  }
  return overlaps;
}

export function findOverlappingPlanForCandidate(
  startDate: string,
  endDate: string,
  existingPlans: TargetPlan[],
  excludePlanId?: string
): TargetPlan | null {
  for (const p of existingPlans) {
    if (excludePlanId && p.plan_id === excludePlanId) continue;
    if (startDate <= p.end_date && p.start_date <= endDate) {
      return p;
    }
  }
  return null;
}

/**
 * Return all plans covering the given date (start_date <= dateStr <= end_date).
 */
export function getMatchingPlansForDate(
  plans: TargetPlan[],
  dateStr: string
): TargetPlan[] {
  return plans.filter(
    (p) => p.start_date <= dateStr && dateStr <= p.end_date
  );
}

/**
 * Resolve active plan for a date:
 * - 0 matching plans -> activePlan: null, needsSelection: false
 * - 1 matching plan  -> activePlan: that plan, needsSelection: false
 * - >1 matching plans -> uses user's explicit selection in selectedPlanByDate[dateStr];
 *   if not yet selected, returns activePlan: null with needsSelection: true.
 */
export function resolvePlanForDate(
  plans: TargetPlan[],
  dateStr: string,
  selectedPlanByDate: Record<string, string>
): {
  activePlan: TargetPlan | null;
  matchingPlans: TargetPlan[];
  needsSelection: boolean;
} {
  const matchingPlans = getMatchingPlansForDate(plans, dateStr);
  const chosenId = selectedPlanByDate[dateStr];

  if (chosenId) {
    const matchedChosen =
      matchingPlans.find((p) => p.plan_id === chosenId) ??
      plans.find((p) => p.plan_id === chosenId) ??
      null;
    if (matchedChosen) {
      return {
        activePlan: matchedChosen,
        matchingPlans,
        needsSelection: false,
      };
    }
  }

  if (matchingPlans.length === 0) {
    return { activePlan: null, matchingPlans, needsSelection: false };
  }
  if (matchingPlans.length === 1) {
    return { activePlan: matchingPlans[0], matchingPlans, needsSelection: false };
  }
  return {
    activePlan: null,
    matchingPlans,
    needsSelection: true,
  };
}

/**
 * Find all menus referencing a given single preset_id.
 */
export function findReferencingMenus(
  singlePresetId: string,
  allPresets: FoodPreset[]
): FoodPreset[] {
  const referencing: FoodPreset[] = [];
  for (const p of allPresets) {
    if (p.type !== 'menu') continue;
    try {
      const parsed = JSON.parse(p.menu_items);
      if (
        Array.isArray(parsed) &&
        parsed.some(
          (item) =>
            item &&
            typeof item === 'object' &&
            (item as Record<string, unknown>).preset_id === singlePresetId
        )
      ) {
        referencing.push(p);
      }
    } catch {
      // Ignore corrupt JSON for reference scan
    }
  }
  return referencing;
}

export function validateMorningWeight(val: number): string | null {
  if (!Number.isFinite(val)) return '請輸入有效的體重數值';
  if (val < 20 || val > 300) return '晨間體重必須介於 20 至 300 kg 之間';
  return null;
}

export function validateMultiplier(val: number, label = '份量倍率'): string | null {
  if (!Number.isFinite(val)) return `請輸入有效的${label}`;
  if (val < 0.1 || val > 10) return `${label}必須介於 0.1 至 10 之間`;
  return null;
}

export function validateMacroFields(macros: MacroValues): string | null {
  if (
    !Number.isFinite(macros.kcal) ||
    !Number.isFinite(macros.protein) ||
    !Number.isFinite(macros.carbs) ||
    !Number.isFinite(macros.fat)
  ) {
    return '熱量與三大營養素必須為有效數字';
  }
  if (macros.kcal < 0 || macros.protein < 0 || macros.carbs < 0 || macros.fat < 0) {
    return '熱量與三大營養素不可小於 0';
  }
  return null;
}

export function validatePlanInput(
  plan: Omit<TargetPlan, 'plan_id'>
): string | null {
  if (!plan.phase_name.trim()) return '請輸入階段計畫名稱';
  if (!isValidDateStr(plan.start_date) || !isValidDateStr(plan.end_date)) {
    return '起始與結束日期格式必須為 YYYY-MM-DD';
  }
  if (plan.start_date > plan.end_date) {
    return '起始日期不可晚於結束日期';
  }

  const pairs: Array<[string, number, number]> = [
    ['熱量', plan.kcal_min, plan.kcal_max],
    ['蛋白質', plan.protein_min, plan.protein_max],
    ['碳水化合物', plan.carbs_min, plan.carbs_max],
    ['脂肪', plan.fat_min, plan.fat_max],
  ];

  for (const [label, min, max] of pairs) {
    if (!Number.isFinite(min) || !Number.isFinite(max)) {
      return `${label}下限與上限皆為必填`;
    }
    if (min < 0) return `${label}下限不可小於 0`;
    if (max <= 0) return `${label}上限必須大於 0`;
    if (min > max) return `${label}下限不可大於上限`;
  }

  if (plan.target_weight !== null) {
    const wErr = validateMorningWeight(plan.target_weight);
    if (wErr) return `目標體重異常：${wErr}`;
  }

  return null;
}
