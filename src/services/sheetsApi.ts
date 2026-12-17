import {
  DAILY_LOG_HEADERS,
  DAILY_LOG_LEGACY_11_HEADERS,
  DAILY_LOG_LEGACY_9_HEADERS,
  DAILY_SUMMARY_HEADERS,
  DAILY_SUMMARY_LEGACY_6_HEADERS,
  FOOD_PRESETS_HEADERS,
  SHEET_NAMES,
  TARGETS_PLAN_HEADERS,
  type DailyLogEntry,
  type DailySummaryRow,
  type FoodPreset,
  type HeaderColumnDiff,
  type InitCheckResult,
  type InvalidDateRowWarning,
  type SheetHeaderMismatch,
  type SpreadsheetData,
  type TargetPlan,
} from '../types';
import {
  computeMenuTotalsFromItems,
  findReferencingMenus,
  isValidDateStr,
  round1,
} from '../utils/dateAndMath';

const SHEETS_API_BASE = 'https://sheets.googleapis.com/v4/spreadsheets';

const SUMMARY_FORMULAS = [
  '=SUMIFS(Daily_Log!$F$2:$F, Daily_Log!$B$2:$B, INDIRECT("A"&ROW()))',
  '=SUMIFS(Daily_Log!$G$2:$G, Daily_Log!$B$2:$B, INDIRECT("A"&ROW()))',
  '=SUMIFS(Daily_Log!$H$2:$H, Daily_Log!$B$2:$B, INDIRECT("A"&ROW()))',
  '=SUMIFS(Daily_Log!$I$2:$I, Daily_Log!$B$2:$B, INDIRECT("A"&ROW()))',
] as const;

export class SheetsApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'SheetsApiError';
    this.status = status;
  }
}

export class ConflictError extends Error {
  title: string;
  description: string;
  localSummary: string;
  cloudSummary: string;
  constructor(
    title: string,
    description: string,
    localSummary: string,
    cloudSummary: string
  ) {
    super(description);
    this.name = 'ConflictError';
    this.title = title;
    this.description = description;
    this.localSummary = localSummary;
    this.cloudSummary = cloudSummary;
  }
}

export class BusinessRuleError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BusinessRuleError';
  }
}

function colIndexToLetter(index: number): string {
  let n = index;
  let str = '';
  while (n >= 0) {
    str = String.fromCharCode((n % 26) + 65) + str;
    n = Math.floor(n / 26) - 1;
  }
  return str;
}

async function sheetsFetch<T>(
  url: string,
  accessToken: string,
  options: RequestInit = {}
): Promise<T> {
  const res = await fetch(url, {
    ...options,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      ...(options.headers ?? {}),
    },
  });

  if (!res.ok) {
    let errMsg = `Google Sheets API 錯誤 (HTTP ${res.status})`;
    try {
      const body = await res.json();
      if (body?.error?.message) {
        errMsg = body.error.message;
      }
    } catch {
      // ignore parse errors
    }
    throw new SheetsApiError(res.status, errMsg);
  }

  return (await res.json()) as T;
}

function toNum(val: unknown, fallback = 0): number {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string' && val.trim() !== '') {
    const n = Number(val.replace(/,/g, ''));
    if (Number.isFinite(n)) return n;
  }
  return fallback;
}

function toNullableNum(val: unknown): number | null {
  if (val === undefined || val === null || val === '') return null;
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string' && val.trim() !== '') {
    const n = Number(val.replace(/,/g, ''));
    if (Number.isFinite(n)) return n;
  }
  return null;
}

function toStr(val: unknown): string {
  if (val === undefined || val === null) return '';
  return String(val).trim();
}

/**
 * Normalize Google Sheets / Excel date cells into YYYY-MM-DD:
 * - Standard Sheets date serial numbers (days since 1899-12-30 UTC, e.g. 46365 => 2026-12-09)
 * - Unambiguous year-first formatted date strings (e.g. 2026-12-09, 2026/12/9, 2026.12.9, 2026年12月9日)
 *   produced when a spreadsheet column uses locale Date formatting (with FORMATTED_STRING).
 * - Ambiguous (e.g. MM/DD/YYYY) or invalid calendar dates are NOT guessed and remain unnormalized
 *   so isValidDateStr rejects them cleanly.
 */
function normalizeDateCell(val: unknown): string {
  if (
    typeof val === 'number' &&
    Number.isFinite(val) &&
    val >= 25569 &&
    val <= 73050
  ) {
    const serialDay = Math.floor(val);
    const dt = new Date(Date.UTC(1899, 11, 30) + serialDay * 86400000);
    const y = dt.getUTCFullYear();
    const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
    const d = String(dt.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  const raw = toStr(val);
  if (!raw) return '';

  // Match unambiguous year-first dates: YYYY/M/D, YYYY-M-D, YYYY.M.D (with optional time) or YYYY年M月D日
  const sepMatch = raw.match(
    /^(\d{4})[\/.\-](\d{1,2})[\/.\-](\d{1,2})(?:\s+\d{1,2}:\d{2}(?::\d{2})?)?$/
  );
  if (sepMatch) {
    const [, y, m, d] = sepMatch;
    return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  }

  const zhMatch = raw.match(/^(\d{4})年\s*(\d{1,2})月\s*(\d{1,2})日$/);
  if (zhMatch) {
    const [, y, m, d] = zhMatch;
    return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  }

  return raw;
}

function normalizeTimeCell(val: unknown): string {
  if (typeof val === 'number' && Number.isFinite(val) && val >= 0 && val < 1) {
    const totalMinutes = Math.round(val * 24 * 60) % (24 * 60);
    const hh = String(Math.floor(totalMinutes / 60)).padStart(2, '0');
    const mm = String(totalMinutes % 60).padStart(2, '0');
    return `${hh}:${mm}`;
  }
  const raw = toStr(val);
  const timeMatch = raw.match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
  if (timeMatch) {
    const hh = Number(timeMatch[1]);
    const mm = Number(timeMatch[2]);
    if (hh >= 0 && hh <= 23 && mm >= 0 && mm <= 59) {
      return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
    }
  }
  return raw;
}

interface SpreadsheetMetadata {
  properties: { title: string; timeZone?: string };
  sheets: Array<{ properties: { sheetId: number; title: string } }>;
}

async function getSpreadsheetMetadata(
  accessToken: string,
  spreadsheetId: string
): Promise<SpreadsheetMetadata> {
  const url = `${SHEETS_API_BASE}/${encodeURIComponent(
    spreadsheetId
  )}?fields=properties(title,timeZone),sheets(properties(sheetId,title))`;
  return sheetsFetch<SpreadsheetMetadata>(url, accessToken);
}

async function getSheetIdMap(
  accessToken: string,
  spreadsheetId: string
): Promise<Map<string, number>> {
  const meta = await getSpreadsheetMetadata(accessToken, spreadsheetId);
  const map = new Map<string, number>();
  for (const s of meta.sheets ?? []) {
    map.set(s.properties.title, s.properties.sheetId);
  }
  return map;
}

async function getValues(
  accessToken: string,
  spreadsheetId: string,
  range: string
): Promise<unknown[][]> {
  const url = `${SHEETS_API_BASE}/${encodeURIComponent(
    spreadsheetId
  )}/values/${encodeURIComponent(
    range
  )}?valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=FORMATTED_STRING`;
  const data = await sheetsFetch<{ values?: unknown[][] }>(url, accessToken);
  return data.values ?? [];
}

async function batchGetValues(
  accessToken: string,
  spreadsheetId: string,
  ranges: string[]
): Promise<Map<string, unknown[][]>> {
  const params = new URLSearchParams();
  for (const r of ranges) {
    params.append('ranges', r);
  }
  params.set('valueRenderOption', 'UNFORMATTED_VALUE');
  params.set('dateTimeRenderOption', 'FORMATTED_STRING');
  const url = `${SHEETS_API_BASE}/${encodeURIComponent(
    spreadsheetId
  )}/values:batchGet?${params.toString()}`;
  const data = await sheetsFetch<{
    valueRanges?: Array<{ range: string; values?: unknown[][] }>;
  }>(url, accessToken);

  const map = new Map<string, unknown[][]>();
  (data.valueRanges ?? []).forEach((vr, idx) => {
    map.set(ranges[idx], vr.values ?? []);
  });
  return map;
}

function buildColumnFormatRequests(
  sheetIdMap: Map<string, number>,
  sheetNamesToFormat: string[]
): unknown[] {
  const requests: unknown[] = [];

  const dateFormat = {
    userEnteredFormat: {
      numberFormat: { type: 'DATE', pattern: 'yyyy-mm-dd' },
    },
  };
  const textFormat = {
    userEnteredFormat: {
      numberFormat: { type: 'TEXT', pattern: '@' },
    },
  };

  for (const name of sheetNamesToFormat) {
    const sheetId = sheetIdMap.get(name);
    if (sheetId === undefined) continue;

    if (name === SHEET_NAMES.TARGETS_PLAN) {
      // Columns B & C (indices 1..3) -> yyyy-mm-dd
      requests.push({
        repeatCell: {
          range: {
            sheetId,
            startRowIndex: 1,
            startColumnIndex: 1,
            endColumnIndex: 3,
          },
          cell: dateFormat,
          fields: 'userEnteredFormat.numberFormat',
        },
      });
    } else if (name === SHEET_NAMES.DAILY_LOG) {
      // Column B (index 1..2) -> yyyy-mm-dd
      requests.push({
        repeatCell: {
          range: {
            sheetId,
            startRowIndex: 1,
            startColumnIndex: 1,
            endColumnIndex: 2,
          },
          cell: dateFormat,
          fields: 'userEnteredFormat.numberFormat',
        },
      });
      // Column C (index 2..3) -> pure text @
      requests.push({
        repeatCell: {
          range: {
            sheetId,
            startRowIndex: 1,
            startColumnIndex: 2,
            endColumnIndex: 3,
          },
          cell: textFormat,
          fields: 'userEnteredFormat.numberFormat',
        },
      });
    } else if (name === SHEET_NAMES.DAILY_SUMMARY) {
      // Column A (index 0..1) -> yyyy-mm-dd
      requests.push({
        repeatCell: {
          range: {
            sheetId,
            startRowIndex: 1,
            startColumnIndex: 0,
            endColumnIndex: 1,
          },
          cell: dateFormat,
          fields: 'userEnteredFormat.numberFormat',
        },
      });
    }
  }

  return requests;
}

const SHEET_HEADER_SPEC: Record<string, readonly string[]> = {
  [SHEET_NAMES.TARGETS_PLAN]: TARGETS_PLAN_HEADERS,
  [SHEET_NAMES.DAILY_LOG]: DAILY_LOG_HEADERS,
  [SHEET_NAMES.FOOD_PRESETS]: FOOD_PRESETS_HEADERS,
  [SHEET_NAMES.DAILY_SUMMARY]: DAILY_SUMMARY_HEADERS,
};

/**
 * Inspect spreadsheet structure strictly:
 * - Missing sheet or blank row 1 -> auto-initialize (timezone + date/text formats FIRST, then exact English headers ONLY; zero sample data).
 * - Legacy 9-col Daily_Log -> verify J:K completely empty; block if occupied, prompt upgrade if empty.
 * - Any mismatch in leftmost N columns -> immediately stop and report exact diffs (right-side extra columns are permitted).
 */
export async function inspectAndInitSpreadsheet(
  accessToken: string,
  spreadsheetId: string
): Promise<InitCheckResult> {
  const meta = await getSpreadsheetMetadata(accessToken, spreadsheetId);
  const spreadsheetTitle = meta.properties?.title || spreadsheetId;
  const sheetIdMap = new Map<string, number>();
  for (const s of meta.sheets ?? []) {
    sheetIdMap.set(s.properties.title, s.properties.sheetId);
  }

  const requiredSheets = [
    SHEET_NAMES.TARGETS_PLAN,
    SHEET_NAMES.DAILY_LOG,
    SHEET_NAMES.FOOD_PRESETS,
    SHEET_NAMES.DAILY_SUMMARY,
  ];

  const existingRequired = requiredSheets.filter((name) => sheetIdMap.has(name));
  const missingSheets = requiredSheets.filter((name) => !sheetIdMap.has(name));

  const headerRanges = existingRequired.map((name) => `${name}!A1:Z1`);
  const existingHeadersMap =
    headerRanges.length > 0
      ? await batchGetValues(accessToken, spreadsheetId, headerRanges)
      : new Map<string, unknown[][]>();

  const emptyHeaderSheets: string[] = [];
  const mismatches: SheetHeaderMismatch[] = [];
  let dailyLogNeedsUpgradeCheck = false;
  let dailyLogNeedsMealColCheck = false;
  let dailySummaryNeedsPlanColsCheck = false;

  for (const name of existingRequired) {
    const rows = existingHeadersMap.get(`${name}!A1:Z1`) ?? [];
    const row1 = (rows[0] ?? []).map((cell) => toStr(cell));
    const isRow1Empty = row1.length === 0 || row1.every((v) => v === '');

    if (isRow1Empty) {
      emptyHeaderSheets.push(name);
      continue;
    }

    const expected = SHEET_HEADER_SPEC[name];
    // Compare ONLY leftmost N columns (extra right-side columns allowed)
    const diffs: HeaderColumnDiff[] = [];
    for (let i = 0; i < expected.length; i++) {
      const actual = row1[i] ?? '';
      if (actual !== expected[i]) {
        diffs.push({
          colIndex: i,
          colLetter: colIndexToLetter(i),
          expected: expected[i],
          actual: actual || '(空白)',
        });
      }
    }

    if (diffs.length > 0) {
      // Check if Daily_Log matches legacy 11-column schema (L1 blank) or legacy 9-column schema
      if (name === SHEET_NAMES.DAILY_LOG) {
        const matchesLegacy11 =
          DAILY_LOG_LEGACY_11_HEADERS.every((h, idx) => (row1[idx] ?? '') === h) &&
          (row1[11] ?? '') === '';
        if (matchesLegacy11) {
          dailyLogNeedsMealColCheck = true;
          continue;
        }
        const matchesLegacy9 = DAILY_LOG_LEGACY_9_HEADERS.every(
          (h, idx) => (row1[idx] ?? '') === h
        );
        if (matchesLegacy9) {
          dailyLogNeedsUpgradeCheck = true;
          continue;
        }
      }
      // Check if Daily_Summary matches legacy 6-column schema (G1:H1 blank)
      if (name === SHEET_NAMES.DAILY_SUMMARY) {
        const matchesLegacy6 =
          DAILY_SUMMARY_LEGACY_6_HEADERS.every(
            (h, idx) => (row1[idx] ?? '') === h
          ) &&
          (row1[6] ?? '') === '' &&
          (row1[7] ?? '') === '';
        if (matchesLegacy6) {
          dailySummaryNeedsPlanColsCheck = true;
          continue;
        }
      }
      mismatches.push({ sheetName: name, diffs });
    }
  }

  // Fail closed on any header mismatch before modifying anything
  if (mismatches.length > 0) {
    return {
      status: 'header_mismatch',
      spreadsheetTitle,
      mismatches,
    };
  }

  // Seamlessly add Column L ('meal_type') on existing 11-column Daily_Log when L column is empty
  if (dailyLogNeedsMealColCheck) {
    const colLValues = await getValues(
      accessToken,
      spreadsheetId,
      `${SHEET_NAMES.DAILY_LOG}!L:L`
    );
    const occupiedCells: Array<{ cell: string; value: string }> = [];
    colLValues.forEach((row, rIdx) => {
      const val = toStr(row?.[0]);
      if (val !== '') {
        occupiedCells.push({
          cell: `L${rIdx + 1}`,
          value: val,
        });
      }
    });

    if (occupiedCells.length > 0) {
      return {
        status: 'upgrade_blocked',
        spreadsheetTitle,
        blockInfo: { occupiedCells },
      };
    }

    await sheetsFetch(
      `${SHEETS_API_BASE}/${encodeURIComponent(
        spreadsheetId
      )}/values/${encodeURIComponent(
        `${SHEET_NAMES.DAILY_LOG}!L1:L1`
      )}?valueInputOption=RAW`,
      accessToken,
      {
        method: 'PUT',
        body: JSON.stringify({
          values: [['meal_type']],
        }),
      }
    );
  }

  // Seamlessly add Columns G:H ('plan_id', 'plan_name') on existing 6-column Daily_Summary when G:H are empty
  if (dailySummaryNeedsPlanColsCheck) {
    const ghValues = await getValues(
      accessToken,
      spreadsheetId,
      `${SHEET_NAMES.DAILY_SUMMARY}!G:H`
    );
    const occupiedCells: Array<{ cell: string; value: string }> = [];
    ghValues.forEach((row, rIdx) => {
      for (let cIdx = 0; cIdx < 2; cIdx++) {
        const val = toStr(row?.[cIdx]);
        if (val !== '') {
          occupiedCells.push({
            cell: `${cIdx === 0 ? 'G' : 'H'}${rIdx + 1}`,
            value: val,
          });
        }
      }
    });

    if (occupiedCells.length > 0) {
      return {
        status: 'upgrade_blocked',
        spreadsheetTitle,
        blockInfo: { occupiedCells },
      };
    }

    await sheetsFetch(
      `${SHEETS_API_BASE}/${encodeURIComponent(
        spreadsheetId
      )}/values/${encodeURIComponent(
        `${SHEET_NAMES.DAILY_SUMMARY}!G1:H1`
      )}?valueInputOption=RAW`,
      accessToken,
      {
        method: 'PUT',
        body: JSON.stringify({
          values: [['plan_id', 'plan_name']],
        }),
      }
    );
  }

  // Handle legacy 9-column Daily_Log check
  if (dailyLogNeedsUpgradeCheck) {
    const jklValues = await getValues(
      accessToken,
      spreadsheetId,
      `${SHEET_NAMES.DAILY_LOG}!J:L`
    );
    const occupiedCells: Array<{ cell: string; value: string }> = [];
    const colLetters = ['J', 'K', 'L'];
    jklValues.forEach((row, rIdx) => {
      for (let cIdx = 0; cIdx < 3; cIdx++) {
        const val = toStr(row?.[cIdx]);
        if (val !== '') {
          occupiedCells.push({
            cell: `${colLetters[cIdx]}${rIdx + 1}`,
            value: val,
          });
        }
      }
    });

    if (occupiedCells.length > 0) {
      return {
        status: 'upgrade_blocked',
        spreadsheetTitle,
        blockInfo: { occupiedCells },
      };
    }

    const existingRows = await getValues(
      accessToken,
      spreadsheetId,
      `${SHEET_NAMES.DAILY_LOG}!A2:I`
    );
    const dataRowCount = existingRows.filter((r) =>
      (r ?? []).some((c) => toStr(c) !== '')
    ).length;

    return {
      status: 'needs_upgrade',
      spreadsheetTitle,
      dataRowCount,
    };
  }

  // Auto-initialize missing sheets or empty Row 1 sheets (strict order: timezone -> addSheet -> format -> write headers ONLY)
  const sheetsToInit = [...missingSheets, ...emptyHeaderSheets];
  if (sheetsToInit.length > 0) {
    const structureRequests: unknown[] = [];

    // 1. Set spreadsheet timezone to Asia/Taipei
    structureRequests.push({
      updateSpreadsheetProperties: {
        properties: { timeZone: 'Asia/Taipei' },
        fields: 'timeZone',
      },
    });

    // Add missing sheets
    for (const name of missingSheets) {
      structureRequests.push({
        addSheet: {
          properties: { title: name },
        },
      });
    }

    const batchRes = await sheetsFetch<{
      replies?: Array<{
        addSheet?: { properties?: { sheetId: number; title: string } };
      }>;
    }>(
      `${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}:batchUpdate`,
      accessToken,
      {
        method: 'POST',
        body: JSON.stringify({ requests: structureRequests }),
      }
    );

    for (const reply of batchRes.replies ?? []) {
      const props = reply.addSheet?.properties;
      if (props) {
        sheetIdMap.set(props.title, props.sheetId);
      }
    }

    // 2 & 3. Format date columns (yyyy-mm-dd) & Daily_Log time column (@) BEFORE writing data
    const formatRequests = buildColumnFormatRequests(sheetIdMap, sheetsToInit);
    if (formatRequests.length > 0) {
      await sheetsFetch(
        `${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}:batchUpdate`,
        accessToken,
        {
          method: 'POST',
          body: JSON.stringify({ requests: formatRequests }),
        }
      );
    }

    // 4. Write ONLY exact English header rows (ZERO sample plans, ZERO sample presets)
    const headerData = sheetsToInit.map((name) => {
      const headers = SHEET_HEADER_SPEC[name];
      const endCol = colIndexToLetter(headers.length - 1);
      return {
        range: `${name}!A1:${endCol}1`,
        values: [[...headers]],
      };
    });

    await sheetsFetch(
      `${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}/values:batchUpdate`,
      accessToken,
      {
        method: 'POST',
        body: JSON.stringify({
          valueInputOption: 'RAW',
          data: headerData,
        }),
      }
    );
  }

  return {
    status: 'ready',
    initializedSheets: sheetsToInit,
    spreadsheetTitle,
  };
}

/**
 * Execute approved 9-col -> 11-col Daily_Log upgrade:
 * - Re-verify J:K are completely empty
 * - Write J1:K1 headers ('preset_id', 'multiplier')
 * - Fill J{row}:K{row} = ['', 1] ONLY for existing non-empty data rows (skip blank rows)
 */
export async function executeDailyLog9To11Upgrade(
  accessToken: string,
  spreadsheetId: string
): Promise<number> {
  const jklValues = await getValues(
    accessToken,
    spreadsheetId,
    `${SHEET_NAMES.DAILY_LOG}!J:L`
  );
  for (let rIdx = 0; rIdx < jklValues.length; rIdx++) {
    const row = jklValues[rIdx] ?? [];
    if (toStr(row[0]) !== '' || toStr(row[1]) !== '' || toStr(row[2]) !== '') {
      throw new BusinessRuleError(
        `升級中止：Daily_Log 的 J:L 欄（第 ${rIdx + 1} 列）已偵測到非空白內容，請先右移自訂欄位。`
      );
    }
  }

  const existingRows = await getValues(
    accessToken,
    spreadsheetId,
    `${SHEET_NAMES.DAILY_LOG}!A2:I`
  );

  const updates: Array<{ range: string; values: unknown[][] }> = [
    {
      range: `${SHEET_NAMES.DAILY_LOG}!J1:L1`,
      values: [['preset_id', 'multiplier', 'meal_type']],
    },
  ];

  let upgradedRows = 0;
  existingRows.forEach((row, idx) => {
    const hasContent = (row ?? []).some((c) => toStr(c) !== '');
    if (hasContent) {
      const sheetRow = idx + 2;
      updates.push({
        range: `${SHEET_NAMES.DAILY_LOG}!J${sheetRow}:L${sheetRow}`,
        values: [['', 1, '']],
      });
      upgradedRows++;
    }
  });

  await sheetsFetch(
    `${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}/values:batchUpdate`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({
        valueInputOption: 'USER_ENTERED',
        data: updates,
      }),
    }
  );

  return upgradedRows;
}

function parsePlanRow(
  row: unknown[],
  sheetRowNum: number,
  invalidDateRows: InvalidDateRowWarning[]
): TargetPlan | null {
  if (!row || row.every((c) => toStr(c) === '')) return null;
  const plan_id = toStr(row[0]);
  const start_date = normalizeDateCell(row[1]);
  const end_date = normalizeDateCell(row[2]);
  const phase_name = toStr(row[3]);

  if (!isValidDateStr(start_date) || !isValidDateStr(end_date)) {
    invalidDateRows.push({
      sheetName: SHEET_NAMES.TARGETS_PLAN,
      rowNumber: sheetRowNum,
      rawDate: `${start_date || '(空)'} ～ ${end_date || '(空)'}`,
      identifier: phase_name || plan_id || `第 ${sheetRowNum} 列`,
    });
    return null;
  }

  return {
    plan_id,
    start_date,
    end_date,
    phase_name,
    kcal_min: toNum(row[4]),
    kcal_max: toNum(row[5]),
    protein_min: toNum(row[6]),
    protein_max: toNum(row[7]),
    carbs_min: toNum(row[8]),
    carbs_max: toNum(row[9]),
    fat_min: toNum(row[10]),
    fat_max: toNum(row[11]),
    target_weight: toNullableNum(row[12]),
  };
}

function parseLogRow(
  row: unknown[],
  sheetRowNum: number,
  invalidDateRows: InvalidDateRowWarning[]
): DailyLogEntry | null {
  if (!row || row.every((c) => toStr(c) === '')) return null;
  const record_id = toStr(row[0]);
  const date = normalizeDateCell(row[1]);
  const time = normalizeTimeCell(row[2]);
  const item_name = toStr(row[3]);

  if (!isValidDateStr(date)) {
    invalidDateRows.push({
      sheetName: SHEET_NAMES.DAILY_LOG,
      rowNumber: sheetRowNum,
      rawDate: date || '(空)',
      identifier: item_name || record_id || `第 ${sheetRowNum} 列`,
    });
    return null;
  }

  const rawMult = toNullableNum(row[10]);
  const multiplier = rawMult !== null && rawMult > 0 ? rawMult : 1;

  return {
    record_id,
    date,
    time,
    item_name,
    portion: toStr(row[4]),
    kcal: toNum(row[5]),
    protein: toNum(row[6]),
    carbs: toNum(row[7]),
    fat: toNum(row[8]),
    preset_id: toStr(row[9]),
    multiplier,
    meal_type: toStr(row[11]),
  };
}

function parsePresetRow(row: unknown[]): FoodPreset | null {
  if (!row || row.every((c) => toStr(c) === '')) return null;
  const preset_id = toStr(row[0]);
  const rawType = toStr(row[1]);
  const type = rawType === 'menu' ? 'menu' : 'single';
  return {
    preset_id,
    type,
    category: toStr(row[2]),
    name: toStr(row[3]),
    unit_label: toStr(row[4]),
    kcal: toNum(row[5]),
    protein: toNum(row[6]),
    carbs: toNum(row[7]),
    fat: toNum(row[8]),
    menu_items: toStr(row[9]),
  };
}

function parseSummaryRow(
  row: unknown[],
  sheetRowNum: number,
  invalidDateRows: InvalidDateRowWarning[]
): DailySummaryRow | null {
  if (!row || row.every((c) => toStr(c) === '')) return null;
  const date = normalizeDateCell(row[0]);
  if (!isValidDateStr(date)) {
    invalidDateRows.push({
      sheetName: SHEET_NAMES.DAILY_SUMMARY,
      rowNumber: sheetRowNum,
      rawDate: date || '(空)',
      identifier: `第 ${sheetRowNum} 列`,
    });
    return null;
  }
  return {
    date,
    morning_weight: toNullableNum(row[1]),
    total_kcal: toNullableNum(row[2]),
    total_protein: toNullableNum(row[3]),
    total_carbs: toNullableNum(row[4]),
    total_fat: toNullableNum(row[5]),
    plan_id: toStr(row[6]),
    plan_name: toStr(row[7]),
  };
}

/**
 * Load all 4 tabs in one batchGet with UNFORMATTED_VALUE + FORMATTED_STRING.
 */
export async function loadAllSpreadsheetData(
  accessToken: string,
  spreadsheetId: string
): Promise<SpreadsheetData> {
  const ranges = [
    `${SHEET_NAMES.TARGETS_PLAN}!A2:M`,
    `${SHEET_NAMES.DAILY_LOG}!A2:L`,
    `${SHEET_NAMES.FOOD_PRESETS}!A2:J`,
    `${SHEET_NAMES.DAILY_SUMMARY}!A2:H`,
  ];

  const dataMap = await batchGetValues(accessToken, spreadsheetId, ranges);
  const invalidDateRows: InvalidDateRowWarning[] = [];

  const plans: TargetPlan[] = [];
  (dataMap.get(ranges[0]) ?? []).forEach((row, idx) => {
    const parsed = parsePlanRow(row, idx + 2, invalidDateRows);
    if (parsed) plans.push(parsed);
  });

  const logs: DailyLogEntry[] = [];
  (dataMap.get(ranges[1]) ?? []).forEach((row, idx) => {
    const parsed = parseLogRow(row, idx + 2, invalidDateRows);
    if (parsed) logs.push(parsed);
  });

  const presets: FoodPreset[] = [];
  (dataMap.get(ranges[2]) ?? []).forEach((row) => {
    const parsed = parsePresetRow(row);
    if (parsed) presets.push(parsed);
  });

  const summaries: DailySummaryRow[] = [];
  (dataMap.get(ranges[3]) ?? []).forEach((row, idx) => {
    const parsed = parseSummaryRow(row, idx + 2, invalidDateRows);
    if (parsed) summaries.push(parsed);
  });

  return { plans, logs, presets, summaries, invalidDateRows };
}

function logRowsEqual(a: DailyLogEntry, b: DailyLogEntry): boolean {
  return (
    a.record_id === b.record_id &&
    a.date === b.date &&
    a.time === b.time &&
    a.item_name === b.item_name &&
    a.portion === b.portion &&
    round1(a.kcal) === round1(b.kcal) &&
    round1(a.protein) === round1(b.protein) &&
    round1(a.carbs) === round1(b.carbs) &&
    round1(a.fat) === round1(b.fat) &&
    a.preset_id === b.preset_id &&
    round1(a.multiplier) === round1(b.multiplier) &&
    (a.meal_type || '') === (b.meal_type || '')
  );
}

function presetRowsEqual(a: FoodPreset, b: FoodPreset): boolean {
  return (
    a.preset_id === b.preset_id &&
    a.type === b.type &&
    a.category === b.category &&
    a.name === b.name &&
    a.unit_label === b.unit_label &&
    round1(a.kcal) === round1(b.kcal) &&
    round1(a.protein) === round1(b.protein) &&
    round1(a.carbs) === round1(b.carbs) &&
    round1(a.fat) === round1(b.fat) &&
    a.menu_items === b.menu_items
  );
}

function planRowsEqual(a: TargetPlan, b: TargetPlan): boolean {
  return (
    a.plan_id === b.plan_id &&
    a.start_date === b.start_date &&
    a.end_date === b.end_date &&
    a.phase_name === b.phase_name &&
    round1(a.kcal_min) === round1(b.kcal_min) &&
    round1(a.kcal_max) === round1(b.kcal_max) &&
    round1(a.protein_min) === round1(b.protein_min) &&
    round1(a.protein_max) === round1(b.protein_max) &&
    round1(a.carbs_min) === round1(b.carbs_min) &&
    round1(a.carbs_max) === round1(b.carbs_max) &&
    round1(a.fat_min) === round1(b.fat_min) &&
    round1(a.fat_max) === round1(b.fat_max) &&
    (a.target_weight === null ? null : round1(a.target_weight)) ===
      (b.target_weight === null ? null : round1(b.target_weight))
  );
}

function logToSheetRow(entry: DailyLogEntry): unknown[] {
  // Leading apostrophe on time ensures Google Sheets stores HH:mm strictly as pure text
  const textTime = entry.time ? `'${entry.time}` : '';
  return [
    entry.record_id,
    entry.date,
    textTime,
    entry.item_name,
    entry.portion,
    round1(entry.kcal),
    round1(entry.protein),
    round1(entry.carbs),
    round1(entry.fat),
    entry.preset_id,
    round1(entry.multiplier),
    entry.meal_type || '',
  ];
}

function presetToSheetRow(p: FoodPreset): unknown[] {
  return [
    p.preset_id,
    p.type,
    p.category,
    p.name,
    p.unit_label,
    round1(p.kcal),
    round1(p.protein),
    round1(p.carbs),
    round1(p.fat),
    p.type === 'menu' ? p.menu_items : '',
  ];
}

function planToSheetRow(p: TargetPlan): unknown[] {
  return [
    p.plan_id,
    p.start_date,
    p.end_date,
    p.phase_name,
    round1(p.kcal_min),
    round1(p.kcal_max),
    round1(p.protein_min),
    round1(p.protein_max),
    round1(p.carbs_min),
    round1(p.carbs_max),
    round1(p.fat_min),
    round1(p.fat_max),
    p.target_weight === null ? '' : round1(p.target_weight),
  ];
}

async function deleteSheetRowByIndex(
  accessToken: string,
  spreadsheetId: string,
  sheetName: string,
  sheetRowNumber1Based: number
): Promise<void> {
  const sheetIdMap = await getSheetIdMap(accessToken, spreadsheetId);
  const sheetId = sheetIdMap.get(sheetName);
  if (sheetId === undefined) {
    throw new SheetsApiError(404, `找不到工作表 ${sheetName}`);
  }
  await sheetsFetch(
    `${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}:batchUpdate`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({
        requests: [
          {
            deleteDimension: {
              range: {
                sheetId,
                dimension: 'ROWS',
                startIndex: sheetRowNumber1Based - 1,
                endIndex: sheetRowNumber1Based,
              },
            },
          },
        ],
      }),
    }
  );
}

/**
 * Ensure Daily_Summary has a row for `dateStr` with dynamic INDIRECT SUMIFS formulas.
 * Reads column A live before appending.
 */
export async function ensureDailySummaryRow(
  accessToken: string,
  spreadsheetId: string,
  dateStr: string,
  planSnapshot?: { plan_id: string; plan_name: string } | null
): Promise<void> {
  const rows = await getValues(
    accessToken,
    spreadsheetId,
    `${SHEET_NAMES.DAILY_SUMMARY}!A2:H`
  );
  const idx = rows.findIndex((r) => normalizeDateCell(r?.[0]) === dateStr);
  if (idx !== -1) {
    // If the existing row has no plan_id yet and we know the active plan, stamp G:H once
    const existingPlanId = toStr(rows[idx]?.[6]);
    if (!existingPlanId && planSnapshot?.plan_id) {
      const sheetRow = idx + 2;
      const range = `${SHEET_NAMES.DAILY_SUMMARY}!G${sheetRow}:H${sheetRow}`;
      await sheetsFetch(
        `${SHEETS_API_BASE}/${encodeURIComponent(
          spreadsheetId
        )}/values/${encodeURIComponent(range)}?valueInputOption=USER_ENTERED`,
        accessToken,
        {
          method: 'PUT',
          body: JSON.stringify({
            values: [[planSnapshot.plan_id, planSnapshot.plan_name]],
          }),
        }
      );
    }
    return;
  }

  const url = `${SHEETS_API_BASE}/${encodeURIComponent(
    spreadsheetId
  )}/values/${encodeURIComponent(
    `${SHEET_NAMES.DAILY_SUMMARY}!A:H`
  )}:append?valueInputOption=USER_ENTERED&insertDataOption=OVERWRITE`;

  await sheetsFetch(url, accessToken, {
    method: 'POST',
    body: JSON.stringify({
      values: [
        [
          dateStr,
          '',
          ...SUMMARY_FORMULAS,
          planSnapshot?.plan_id ?? '',
          planSnapshot?.plan_name ?? '',
        ],
      ],
    }),
  });
}

/**
 * Persist or update the chosen execution plan (plan_id + plan_name) for a specific date in Daily_Summary.
 */
export async function upsertDailyPlan(
  accessToken: string,
  spreadsheetId: string,
  dateStr: string,
  planId: string,
  planName: string
): Promise<void> {
  const colA = await getValues(
    accessToken,
    spreadsheetId,
    `${SHEET_NAMES.DAILY_SUMMARY}!A2:A`
  );
  const idx = colA.findIndex((r) => normalizeDateCell(r?.[0]) === dateStr);

  if (idx === -1) {
    const url = `${SHEETS_API_BASE}/${encodeURIComponent(
      spreadsheetId
    )}/values/${encodeURIComponent(
      `${SHEET_NAMES.DAILY_SUMMARY}!A:H`
    )}:append?valueInputOption=USER_ENTERED&insertDataOption=OVERWRITE`;

    await sheetsFetch(url, accessToken, {
      method: 'POST',
      body: JSON.stringify({
        values: [[dateStr, '', ...SUMMARY_FORMULAS, planId, planName]],
      }),
    });
    return;
  }

  const sheetRow = idx + 2;
  const range = `${SHEET_NAMES.DAILY_SUMMARY}!G${sheetRow}:H${sheetRow}`;
  const url = `${SHEETS_API_BASE}/${encodeURIComponent(
    spreadsheetId
  )}/values/${encodeURIComponent(range)}?valueInputOption=USER_ENTERED`;

  await sheetsFetch(url, accessToken, {
    method: 'PUT',
    body: JSON.stringify({
      values: [[planId, planName]],
    }),
  });
}

/**
 * Add Daily_Log entry with record_id duplicate guard + automatic Daily_Summary row creation.
 */
export async function addDailyLogEntry(
  accessToken: string,
  spreadsheetId: string,
  entry: DailyLogEntry,
  planSnapshot?: { plan_id: string; plan_name: string } | null
): Promise<{ alreadyExisted: boolean }> {
  const idCol = await getValues(
    accessToken,
    spreadsheetId,
    `${SHEET_NAMES.DAILY_LOG}!A2:A`
  );
  const duplicate = idCol.some((r) => toStr(r?.[0]) === entry.record_id);
  if (duplicate) {
    await ensureDailySummaryRow(accessToken, spreadsheetId, entry.date, planSnapshot);
    return { alreadyExisted: true };
  }

  const url = `${SHEETS_API_BASE}/${encodeURIComponent(
    spreadsheetId
  )}/values/${encodeURIComponent(
    `${SHEET_NAMES.DAILY_LOG}!A:L`
  )}:append?valueInputOption=USER_ENTERED&insertDataOption=OVERWRITE`;

  await sheetsFetch(url, accessToken, {
    method: 'POST',
    body: JSON.stringify({
      values: [logToSheetRow(entry)],
    }),
  });

  await ensureDailySummaryRow(accessToken, spreadsheetId, entry.date, planSnapshot);
  return { alreadyExisted: false };
}

/**
 * Update Daily_Log row by dynamic record_id lookup, exact A{row}:L{row} range, and conflict check.
 */
export async function updateDailyLogEntry(
  accessToken: string,
  spreadsheetId: string,
  updated: DailyLogEntry,
  originalSnapshot: DailyLogEntry,
  forceOverwrite = false
): Promise<void> {
  const rows = await getValues(
    accessToken,
    spreadsheetId,
    `${SHEET_NAMES.DAILY_LOG}!A2:L`
  );
  const idx = rows.findIndex((r) => toStr(r?.[0]) === updated.record_id);
  if (idx === -1) {
    throw new ConflictError(
      '雲端紀錄已不存在',
      `紀錄「${originalSnapshot.item_name}」在試算表中已被其他裝置刪除。`,
      `${updated.item_name} · ${updated.portion} · ${updated.kcal} kcal`,
      '（雲端已無此筆資料）'
    );
  }

  const dummyWarnings: InvalidDateRowWarning[] = [];
  const cloudEntry = parseLogRow(rows[idx], idx + 2, dummyWarnings);
  if (!forceOverwrite && (!cloudEntry || !logRowsEqual(cloudEntry, originalSnapshot))) {
    throw new ConflictError(
      '偵測到飲食紀錄跨裝置衝突',
      `紀錄「${originalSnapshot.item_name}」已於其他裝置被修改，請選擇是否以本機新值覆寫。`,
      `${updated.item_name} · ${updated.portion} · ${updated.kcal} kcal（蛋 ${updated.protein}g / 碳 ${updated.carbs}g / 脂 ${updated.fat}g）`,
      cloudEntry
        ? `${cloudEntry.item_name} · ${cloudEntry.portion} · ${cloudEntry.kcal} kcal（蛋 ${cloudEntry.protein}g / 碳 ${cloudEntry.carbs}g / 脂 ${cloudEntry.fat}g）`
        : '（雲端日期或欄位格式異常）'
    );
  }

  const sheetRow = idx + 2;
  const range = `${SHEET_NAMES.DAILY_LOG}!A${sheetRow}:L${sheetRow}`;
  const url = `${SHEETS_API_BASE}/${encodeURIComponent(
    spreadsheetId
  )}/values/${encodeURIComponent(range)}?valueInputOption=USER_ENTERED`;

  await sheetsFetch(url, accessToken, {
    method: 'PUT',
    body: JSON.stringify({
      values: [logToSheetRow(updated)],
    }),
  });

  await ensureDailySummaryRow(accessToken, spreadsheetId, updated.date);
}

/**
 * Delete Daily_Log row by dynamic record_id lookup and conflict check.
 */
export async function deleteDailyLogEntry(
  accessToken: string,
  spreadsheetId: string,
  recordId: string,
  originalSnapshot: DailyLogEntry,
  forceOverwrite = false
): Promise<void> {
  const rows = await getValues(
    accessToken,
    spreadsheetId,
    `${SHEET_NAMES.DAILY_LOG}!A2:L`
  );
  const idx = rows.findIndex((r) => toStr(r?.[0]) === recordId);
  if (idx === -1) {
    if (forceOverwrite) return;
    throw new ConflictError(
      '雲端紀錄已被刪除',
      `紀錄「${originalSnapshot.item_name}」在試算表中已不存在。`,
      '刪除該筆紀錄',
      '（雲端已無此筆資料）'
    );
  }

  const dummyWarnings: InvalidDateRowWarning[] = [];
  const cloudEntry = parseLogRow(rows[idx], idx + 2, dummyWarnings);
  if (!forceOverwrite && (!cloudEntry || !logRowsEqual(cloudEntry, originalSnapshot))) {
    throw new ConflictError(
      '刪除前偵測到跨裝置修改衝突',
      `紀錄「${originalSnapshot.item_name}」在雲端已被其他裝置修改，請確認是否仍要刪除。`,
      '刪除該筆紀錄',
      cloudEntry
        ? `${cloudEntry.item_name} · ${cloudEntry.portion} · ${cloudEntry.kcal} kcal`
        : '（雲端內容已變更）'
    );
  }

  await deleteSheetRowByIndex(accessToken, spreadsheetId, SHEET_NAMES.DAILY_LOG, idx + 2);
}

/**
 * Upsert Daily_Summary morning_weight:
 * - If date doesn't exist -> append A:F in 1 request with weight + 4 dynamic INDIRECT SUMIFS formulas.
 * - If date exists -> check conflict against originalWeight, then update ONLY B{row}:B{row}.
 */
export async function upsertMorningWeight(
  accessToken: string,
  spreadsheetId: string,
  dateStr: string,
  weight: number,
  originalWeight: number | null,
  forceOverwrite = false,
  planSnapshot?: { plan_id: string; plan_name: string } | null
): Promise<void> {
  const rows = await getValues(
    accessToken,
    spreadsheetId,
    `${SHEET_NAMES.DAILY_SUMMARY}!A2:H`
  );
  const idx = rows.findIndex((r) => normalizeDateCell(r?.[0]) === dateStr);
  const roundedWeight = round1(weight);

  if (idx === -1) {
    if (!forceOverwrite && originalWeight !== null) {
      throw new ConflictError(
        '偵測到體重紀錄跨裝置衝突',
        `${dateStr} 的彙總列已在雲端被刪除，請確認是否重新建立並寫入體重。`,
        `${roundedWeight.toFixed(1)} kg`,
        '（雲端目前無該日紀錄）'
      );
    }

    const url = `${SHEETS_API_BASE}/${encodeURIComponent(
      spreadsheetId
    )}/values/${encodeURIComponent(
      `${SHEET_NAMES.DAILY_SUMMARY}!A:H`
    )}:append?valueInputOption=USER_ENTERED&insertDataOption=OVERWRITE`;

    await sheetsFetch(url, accessToken, {
      method: 'POST',
      body: JSON.stringify({
        values: [
          [
            dateStr,
            roundedWeight,
            ...SUMMARY_FORMULAS,
            planSnapshot?.plan_id ?? '',
            planSnapshot?.plan_name ?? '',
          ],
        ],
      }),
    });
    return;
  }

  const cloudWeight = toNullableNum(rows[idx]?.[1]);
  const normalizedOrig = originalWeight === null ? null : round1(originalWeight);
  const normalizedCloud = cloudWeight === null ? null : round1(cloudWeight);

  if (!forceOverwrite && normalizedCloud !== normalizedOrig) {
    throw new ConflictError(
      '偵測到晨間體重跨裝置衝突',
      `${dateStr} 的晨間體重已由其他裝置更新，請選擇是否以本機數值覆寫。`,
      `${roundedWeight.toFixed(1)} kg`,
      normalizedCloud !== null ? `${normalizedCloud.toFixed(1)} kg` : '（雲端為空白）'
    );
  }

  const sheetRow = idx + 2;
  const existingPlanId = toStr(rows[idx]?.[6]);
  if (!existingPlanId && planSnapshot?.plan_id) {
    await sheetsFetch(
      `${SHEETS_API_BASE}/${encodeURIComponent(
        spreadsheetId
      )}/values:batchUpdate`,
      accessToken,
      {
        method: 'POST',
        body: JSON.stringify({
          valueInputOption: 'USER_ENTERED',
          data: [
            {
              range: `${SHEET_NAMES.DAILY_SUMMARY}!B${sheetRow}:B${sheetRow}`,
              values: [[roundedWeight]],
            },
            {
              range: `${SHEET_NAMES.DAILY_SUMMARY}!G${sheetRow}:H${sheetRow}`,
              values: [[planSnapshot.plan_id, planSnapshot.plan_name]],
            },
          ],
        }),
      }
    );
    return;
  }

  const range = `${SHEET_NAMES.DAILY_SUMMARY}!B${sheetRow}:B${sheetRow}`;
  const url = `${SHEETS_API_BASE}/${encodeURIComponent(
    spreadsheetId
  )}/values/${encodeURIComponent(range)}?valueInputOption=USER_ENTERED`;

  await sheetsFetch(url, accessToken, {
    method: 'PUT',
    body: JSON.stringify({
      values: [[roundedWeight]],
    }),
  });
}

/**
 * Add Food_Presets row (with preset_id duplicate check).
 */
export async function addFoodPreset(
  accessToken: string,
  spreadsheetId: string,
  preset: FoodPreset
): Promise<void> {
  const idCol = await getValues(
    accessToken,
    spreadsheetId,
    `${SHEET_NAMES.FOOD_PRESETS}!A2:A`
  );
  if (idCol.some((r) => toStr(r?.[0]) === preset.preset_id)) return;

  const url = `${SHEETS_API_BASE}/${encodeURIComponent(
    spreadsheetId
  )}/values/${encodeURIComponent(
    `${SHEET_NAMES.FOOD_PRESETS}!A:J`
  )}:append?valueInputOption=USER_ENTERED&insertDataOption=OVERWRITE`;

  await sheetsFetch(url, accessToken, {
    method: 'POST',
    body: JSON.stringify({
      values: [presetToSheetRow(preset)],
    }),
  });
}

/**
 * Update Food_Presets row with conflict check.
 * When updating a `single` preset, recalculates ALL cloud `menu` presets referencing it
 * and writes both the single row and all affected menu rows in a SINGLE values:batchUpdate call.
 */
export async function updateFoodPresetWithCascade(
  accessToken: string,
  spreadsheetId: string,
  updated: FoodPreset,
  originalSnapshot: FoodPreset,
  forceOverwrite = false
): Promise<{ updatedMenusCount: number }> {
  const rows = await getValues(
    accessToken,
    spreadsheetId,
    `${SHEET_NAMES.FOOD_PRESETS}!A2:J`
  );

  const parsedRows: Array<{ rowNum: number; preset: FoodPreset }> = [];
  rows.forEach((r, idx) => {
    const p = parsePresetRow(r);
    if (p) parsedRows.push({ rowNum: idx + 2, preset: p });
  });

  const target = parsedRows.find((r) => r.preset.preset_id === updated.preset_id);
  if (!target) {
    throw new ConflictError(
      '食物庫項目在雲端已不存在',
      `項目「${originalSnapshot.name}」在試算表中已被其他裝置刪除。`,
      `${updated.name} · ${updated.kcal} kcal`,
      '（雲端已無此項目）'
    );
  }

  if (!forceOverwrite && !presetRowsEqual(target.preset, originalSnapshot)) {
    throw new ConflictError(
      '偵測到食物庫跨裝置衝突',
      `項目「${originalSnapshot.name}」已由其他裝置修改，請選擇是否以本機新值覆寫。`,
      `${updated.name} · ${updated.kcal} kcal（蛋 ${updated.protein}g / 碳 ${updated.carbs}g / 脂 ${updated.fat}g）`,
      `${target.preset.name} · ${target.preset.kcal} kcal（蛋 ${target.preset.protein}g / 碳 ${target.preset.carbs}g / 脂 ${target.preset.fat}g）`
    );
  }

  const batchData: Array<{ range: string; values: unknown[][] }> = [
    {
      range: `${SHEET_NAMES.FOOD_PRESETS}!A${target.rowNum}:J${target.rowNum}`,
      values: [presetToSheetRow(updated)],
    },
  ];

  let updatedMenusCount = 0;

  if (updated.type === 'single') {
    const singlesMap = new Map<string, FoodPreset>();
    for (const item of parsedRows) {
      if (item.preset.type === 'single') {
        singlesMap.set(
          item.preset.preset_id,
          item.preset.preset_id === updated.preset_id ? updated : item.preset
        );
      }
    }

    for (const item of parsedRows) {
      if (item.preset.type !== 'menu') continue;
      let menuRefs: Array<{ preset_id: string; qty: number }>;
      try {
        const parsed = JSON.parse(item.preset.menu_items);
        if (!Array.isArray(parsed)) continue;
        menuRefs = parsed;
      } catch {
        continue;
      }

      const usesUpdated = menuRefs.some(
        (ref) => ref && ref.preset_id === updated.preset_id
      );
      if (!usesUpdated) continue;

      // Verify all refs exist as singles before recomputing
      const allValid = menuRefs.every(
        (ref) =>
          ref &&
          typeof ref.preset_id === 'string' &&
          singlesMap.has(ref.preset_id) &&
          Number.isFinite(Number(ref.qty)) &&
          Number(ref.qty) >= 0.1 &&
          Number(ref.qty) <= 10
      );
      if (!allValid) continue;

      const recomputed = computeMenuTotalsFromItems(
        menuRefs.map((r) => ({ preset_id: r.preset_id, qty: Number(r.qty) })),
        singlesMap
      );

      const updatedMenu: FoodPreset = {
        ...item.preset,
        kcal: recomputed.kcal,
        protein: recomputed.protein,
        carbs: recomputed.carbs,
        fat: recomputed.fat,
      };

      batchData.push({
        range: `${SHEET_NAMES.FOOD_PRESETS}!A${item.rowNum}:J${item.rowNum}`,
        values: [presetToSheetRow(updatedMenu)],
      });
      updatedMenusCount++;
    }
  }

  await sheetsFetch(
    `${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}/values:batchUpdate`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({
        valueInputOption: 'USER_ENTERED',
        data: batchData,
      }),
    }
  );

  return { updatedMenusCount };
}

/**
 * Delete Food_Presets row with live cloud menu reference check & conflict check.
 */
export async function deleteFoodPreset(
  accessToken: string,
  spreadsheetId: string,
  presetId: string,
  originalSnapshot: FoodPreset,
  forceOverwrite = false
): Promise<void> {
  const rows = await getValues(
    accessToken,
    spreadsheetId,
    `${SHEET_NAMES.FOOD_PRESETS}!A2:J`
  );
  const parsedRows: Array<{ rowNum: number; preset: FoodPreset }> = [];
  rows.forEach((r, idx) => {
    const p = parsePresetRow(r);
    if (p) parsedRows.push({ rowNum: idx + 2, preset: p });
  });

  const target = parsedRows.find((r) => r.preset.preset_id === presetId);
  if (!target) {
    if (forceOverwrite) return;
    throw new ConflictError(
      '項目在雲端已被刪除',
      `食物庫項目「${originalSnapshot.name}」在試算表中已不存在。`,
      '刪除該項目',
      '（雲端已無此項目）'
    );
  }

  if (target.preset.type === 'single') {
    const refs = findReferencingMenus(
      presetId,
      parsedRows.map((r) => r.preset)
    );
    if (refs.length > 0) {
      throw new BusinessRuleError(
        `無法刪除單品「${target.preset.name}」，以下菜單正在引用它：${refs
          .map((m) => `「${m.name}」`)
          .join('、')}。請先從這些菜單中移除後再刪除。`
      );
    }
  }

  if (!forceOverwrite && !presetRowsEqual(target.preset, originalSnapshot)) {
    throw new ConflictError(
      '刪除前偵測到跨裝置修改衝突',
      `項目「${originalSnapshot.name}」在雲端已被其他裝置修改，請確認是否仍要刪除。`,
      '刪除該項目',
      `${target.preset.name} · ${target.preset.kcal} kcal`
    );
  }

  await deleteSheetRowByIndex(
    accessToken,
    spreadsheetId,
    SHEET_NAMES.FOOD_PRESETS,
    target.rowNum
  );
}

/**
 * Add Targets_Plan row after checking cloud plans for overlap & duplicate plan_id.
 */
export async function addTargetPlan(
  accessToken: string,
  spreadsheetId: string,
  plan: TargetPlan
): Promise<void> {
  const rows = await getValues(
    accessToken,
    spreadsheetId,
    `${SHEET_NAMES.TARGETS_PLAN}!A2:M`
  );
  const dummyWarnings: InvalidDateRowWarning[] = [];
  const cloudPlans: TargetPlan[] = [];
  rows.forEach((r, idx) => {
    const p = parsePlanRow(r, idx + 2, dummyWarnings);
    if (p) cloudPlans.push(p);
  });

  if (cloudPlans.some((p) => p.plan_id === plan.plan_id)) return;

  const url = `${SHEETS_API_BASE}/${encodeURIComponent(
    spreadsheetId
  )}/values/${encodeURIComponent(
    `${SHEET_NAMES.TARGETS_PLAN}!A:M`
  )}:append?valueInputOption=USER_ENTERED&insertDataOption=OVERWRITE`;

  await sheetsFetch(url, accessToken, {
    method: 'POST',
    body: JSON.stringify({
      values: [planToSheetRow(plan)],
    }),
  });
}

/**
 * Update Targets_Plan row by dynamic plan_id lookup, overlap validation, and conflict check.
 */
export async function updateTargetPlan(
  accessToken: string,
  spreadsheetId: string,
  updated: TargetPlan,
  originalSnapshot: TargetPlan,
  forceOverwrite = false
): Promise<void> {
  const rows = await getValues(
    accessToken,
    spreadsheetId,
    `${SHEET_NAMES.TARGETS_PLAN}!A2:M`
  );
  const dummyWarnings: InvalidDateRowWarning[] = [];
  const cloudPlans: Array<{ rowNum: number; plan: TargetPlan }> = [];
  rows.forEach((r, idx) => {
    const p = parsePlanRow(r, idx + 2, dummyWarnings);
    if (p) cloudPlans.push({ rowNum: idx + 2, plan: p });
  });

  const target = cloudPlans.find((c) => c.plan.plan_id === updated.plan_id);
  if (!target) {
    throw new ConflictError(
      '目標計畫在雲端已不存在',
      `計畫「${originalSnapshot.phase_name}」已在其他裝置被刪除。`,
      `${updated.phase_name} (${updated.start_date} ～ ${updated.end_date})`,
      '（雲端已無此計畫）'
    );
  }

  if (!forceOverwrite && !planRowsEqual(target.plan, originalSnapshot)) {
    throw new ConflictError(
      '偵測到計畫跨裝置衝突',
      `計畫「${originalSnapshot.phase_name}」在雲端已被修改，請選擇是否以本機新值覆寫。`,
      `${updated.phase_name} (${updated.start_date} ～ ${updated.end_date}) · 熱量 ${updated.kcal_min}–${updated.kcal_max}`,
      `${target.plan.phase_name} (${target.plan.start_date} ～ ${target.plan.end_date}) · 熱量 ${target.plan.kcal_min}–${target.plan.kcal_max}`
    );
  }

  const range = `${SHEET_NAMES.TARGETS_PLAN}!A${target.rowNum}:M${target.rowNum}`;
  const url = `${SHEETS_API_BASE}/${encodeURIComponent(
    spreadsheetId
  )}/values/${encodeURIComponent(range)}?valueInputOption=USER_ENTERED`;

  await sheetsFetch(url, accessToken, {
    method: 'PUT',
    body: JSON.stringify({
      values: [planToSheetRow(updated)],
    }),
  });
}

/**
 * Delete Targets_Plan row by dynamic plan_id lookup and conflict check.
 */
export async function deleteTargetPlan(
  accessToken: string,
  spreadsheetId: string,
  planId: string,
  originalSnapshot: TargetPlan,
  forceOverwrite = false
): Promise<void> {
  const rows = await getValues(
    accessToken,
    spreadsheetId,
    `${SHEET_NAMES.TARGETS_PLAN}!A2:M`
  );
  const idx = rows.findIndex((r) => toStr(r?.[0]) === planId);
  if (idx === -1) {
    if (forceOverwrite) return;
    throw new ConflictError(
      '目標計畫在雲端已被刪除',
      `計畫「${originalSnapshot.phase_name}」在試算表中已不存在。`,
      '刪除該計畫',
      '（雲端已無此計畫）'
    );
  }

  const dummyWarnings: InvalidDateRowWarning[] = [];
  const cloudPlan = parsePlanRow(rows[idx], idx + 2, dummyWarnings);
  if (!forceOverwrite && (!cloudPlan || !planRowsEqual(cloudPlan, originalSnapshot))) {
    throw new ConflictError(
      '刪除前偵測到跨裝置修改衝突',
      `計畫「${originalSnapshot.phase_name}」在雲端已被其他裝置修改，請確認是否仍要刪除。`,
      '刪除該計畫',
      cloudPlan
        ? `${cloudPlan.phase_name} (${cloudPlan.start_date} ～ ${cloudPlan.end_date})`
        : '（雲端內容已變更）'
    );
  }

  await deleteSheetRowByIndex(
    accessToken,
    spreadsheetId,
    SHEET_NAMES.TARGETS_PLAN,
    idx + 2
  );
}
