export const BUILTIN_DEFAULT_SPREADSHEET_ID =
  '1NALNkHDBGUOhKaBFt2JOew943YUqZU57p3cKF_vlE80';

export const STORAGE_KEY_SPREADSHEET_ID = 'diet_tracker_spreadsheet_id';
export const STORAGE_KEY_SELECTED_PLAN_BY_DATE = 'diet_tracker_selected_plan_by_date';

export const SHEETS_SCOPE = 'https://www.googleapis.com/auth/spreadsheets';

export const SHEET_NAMES = {
  TARGETS_PLAN: 'Targets_Plan',
  DAILY_LOG: 'Daily_Log',
  FOOD_PRESETS: 'Food_Presets',
  DAILY_SUMMARY: 'Daily_Summary',
} as const;

export const TARGETS_PLAN_HEADERS = [
  'plan_id',
  'start_date',
  'end_date',
  'phase_name',
  'kcal_min',
  'kcal_max',
  'protein_min',
  'protein_max',
  'carbs_min',
  'carbs_max',
  'fat_min',
  'fat_max',
  'target_weight',
] as const;

export const MEAL_TYPES = ['早餐', '午餐', '晚餐', '點心', '宵夜'] as const;
export type MealType = (typeof MEAL_TYPES)[number];

export const DAILY_LOG_HEADERS = [
  'record_id',
  'date',
  'time',
  'item_name',
  'portion',
  'kcal',
  'protein',
  'carbs',
  'fat',
  'preset_id',
  'multiplier',
  'meal_type',
] as const;

export const DAILY_LOG_LEGACY_11_HEADERS = [
  'record_id',
  'date',
  'time',
  'item_name',
  'portion',
  'kcal',
  'protein',
  'carbs',
  'fat',
  'preset_id',
  'multiplier',
] as const;

export const DAILY_LOG_LEGACY_9_HEADERS = [
  'record_id',
  'date',
  'time',
  'item_name',
  'portion',
  'kcal',
  'protein',
  'carbs',
  'fat',
] as const;

export const FOOD_PRESETS_HEADERS = [
  'preset_id',
  'type',
  'category',
  'name',
  'unit_label',
  'kcal',
  'protein',
  'carbs',
  'fat',
  'menu_items',
] as const;

export const DAILY_SUMMARY_HEADERS = [
  'date',
  'morning_weight',
  'total_kcal',
  'total_protein',
  'total_carbs',
  'total_fat',
  'plan_id',
  'plan_name',
] as const;

export const DAILY_SUMMARY_LEGACY_6_HEADERS = [
  'date',
  'morning_weight',
  'total_kcal',
  'total_protein',
  'total_carbs',
  'total_fat',
] as const;

export function getConfiguredSpreadsheetId(): string {
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY_SPREADSHEET_ID)?.trim();
    if (saved) return saved;
  } catch {
    // Ignore storage access issues
  }
  const envId = (import.meta.env.VITE_DEFAULT_SPREADSHEET_ID as string | undefined)?.trim();
  if (envId) return envId;
  return BUILTIN_DEFAULT_SPREADSHEET_ID;
}

export function getSpreadsheetIdSource(): 'localStorage' | 'env' | 'default' {
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY_SPREADSHEET_ID)?.trim();
    if (saved) return 'localStorage';
  } catch {
    // Ignore
  }
  const envId = (import.meta.env.VITE_DEFAULT_SPREADSHEET_ID as string | undefined)?.trim();
  if (envId) return 'env';
  return 'default';
}

export interface MacroValues {
  kcal: number;
  protein: number;
  carbs: number;
  fat: number;
}

export interface TargetPlan {
  plan_id: string;
  start_date: string;
  end_date: string;
  phase_name: string;
  kcal_min: number;
  kcal_max: number;
  protein_min: number;
  protein_max: number;
  carbs_min: number;
  carbs_max: number;
  fat_min: number;
  fat_max: number;
  target_weight: number | null;
}

export interface DailyLogEntry {
  record_id: string;
  date: string;
  time: string;
  item_name: string;
  portion: string;
  kcal: number;
  protein: number;
  carbs: number;
  fat: number;
  preset_id: string;
  multiplier: number;
  meal_type: string;
}

export type FoodPresetType = 'single' | 'menu';

export interface MenuItemRef {
  preset_id: string;
  qty: number;
}

export interface FoodPreset {
  preset_id: string;
  type: FoodPresetType;
  category: string;
  name: string;
  unit_label: string;
  kcal: number;
  protein: number;
  carbs: number;
  fat: number;
  menu_items: string;
}

export interface MenuEvaluation {
  status: 'ok' | 'corrupt' | 'stale';
  items: MenuItemRef[];
  resolvedItems: Array<{ preset: FoodPreset; qty: number }>;
  computedTotals: MacroValues | null;
  errorReason?: string;
}

export interface DailySummaryRow {
  date: string;
  morning_weight: number | null;
  total_kcal: number | null;
  total_protein: number | null;
  total_carbs: number | null;
  total_fat: number | null;
  plan_id: string;
  plan_name: string;
}

export interface InvalidDateRowWarning {
  sheetName: string;
  rowNumber: number;
  rawDate: string;
  identifier: string;
}

export interface HeaderColumnDiff {
  colIndex: number;
  colLetter: string;
  expected: string;
  actual: string;
}

export interface SheetHeaderMismatch {
  sheetName: string;
  diffs: HeaderColumnDiff[];
}

export interface UpgradeBlockInfo {
  occupiedCells: Array<{ cell: string; value: string }>;
}

export interface SpreadsheetData {
  plans: TargetPlan[];
  logs: DailyLogEntry[];
  presets: FoodPreset[];
  summaries: DailySummaryRow[];
  invalidDateRows: InvalidDateRowWarning[];
}

export type InitCheckResult =
  | { status: 'ready'; initializedSheets: string[]; spreadsheetTitle: string }
  | { status: 'needs_upgrade'; spreadsheetTitle: string; dataRowCount: number }
  | { status: 'upgrade_blocked'; spreadsheetTitle: string; blockInfo: UpgradeBlockInfo }
  | { status: 'header_mismatch'; spreadsheetTitle: string; mismatches: SheetHeaderMismatch[] };

export type PendingWriteOp =
  | {
      id: string;
      createdAt: number;
      kind: 'add_log';
      label: string;
      entry: DailyLogEntry;
      planSnapshot?: { plan_id: string; plan_name: string } | null;
    }
  | {
      id: string;
      createdAt: number;
      kind: 'update_log';
      label: string;
      updated: DailyLogEntry;
      originalSnapshot: DailyLogEntry;
    }
  | {
      id: string;
      createdAt: number;
      kind: 'delete_log';
      label: string;
      recordId: string;
      originalSnapshot: DailyLogEntry;
    }
  | {
      id: string;
      createdAt: number;
      kind: 'upsert_weight';
      label: string;
      date: string;
      weight: number;
      originalWeight: number | null;
      planSnapshot?: { plan_id: string; plan_name: string } | null;
    }
  | {
      id: string;
      createdAt: number;
      kind: 'upsert_daily_plan';
      label: string;
      date: string;
      planId: string;
      planName: string;
    }
  | {
      id: string;
      createdAt: number;
      kind: 'add_preset';
      label: string;
      preset: FoodPreset;
    }
  | {
      id: string;
      createdAt: number;
      kind: 'update_preset';
      label: string;
      updated: FoodPreset;
      originalSnapshot: FoodPreset;
    }
  | {
      id: string;
      createdAt: number;
      kind: 'sync_menu';
      label: string;
      updated: FoodPreset;
      originalSnapshot: FoodPreset;
    }
  | {
      id: string;
      createdAt: number;
      kind: 'delete_preset';
      label: string;
      presetId: string;
      originalSnapshot: FoodPreset;
    }
  | {
      id: string;
      createdAt: number;
      kind: 'add_plan';
      label: string;
      plan: TargetPlan;
    }
  | {
      id: string;
      createdAt: number;
      kind: 'update_plan';
      label: string;
      updated: TargetPlan;
      originalSnapshot: TargetPlan;
    }
  | {
      id: string;
      createdAt: number;
      kind: 'delete_plan';
      label: string;
      planId: string;
      originalSnapshot: TargetPlan;
    };

export interface ConflictDetail {
  title: string;
  description: string;
  localSummary: string;
  cloudSummary: string;
  op: PendingWriteOp;
  fromQueue: boolean;
}

export interface ToastMessage {
  id: string;
  type: 'success' | 'error' | 'warning' | 'info';
  text: string;
}

export type ActiveTab = 'daily' | 'presets' | 'trends' | 'plans';
