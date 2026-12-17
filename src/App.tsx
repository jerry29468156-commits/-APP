import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  LogOut,
  RefreshCw,
  Save,
  Settings,
  X,
} from 'lucide-react';
import {
  STORAGE_KEY_SELECTED_PLAN_BY_DATE,
  getConfiguredSpreadsheetId,
  type ActiveTab,
  type ConflictDetail,
  type DailyLogEntry,
  type FoodPreset,
  type FoodPresetType,
  type InitCheckResult,
  type MacroValues,
  type PendingWriteOp,
  type SpreadsheetData,
  type TargetPlan,
  type ToastMessage,
} from './types';
import {
  buildPortionLabel,
  evaluateMenuPreset,
  findAllPlanOverlaps,
  findReferencingMenus,
  formatNum,
  formatWeekdayZh,
  generateUniqueId,
  getTaipeiNowHHmm,
  getTaipeiToday,
  resolvePlanForDate,
  round1,
  scaleMacros,
  shiftDateStr,
  sumDailyLogs,
  validateMorningWeight,
} from './utils/dateAndMath';
import {
  clearAccessToken,
  getAccessToken,
  googleSignIn,
  initAuth,
  isIOSStandalonePWA,
  logout,
} from './services/auth';
import {
  BusinessRuleError,
  ConflictError,
  SheetsApiError,
  addDailyLogEntry,
  addFoodPreset,
  addTargetPlan,
  deleteDailyLogEntry,
  deleteFoodPreset,
  deleteTargetPlan,
  executeDailyLog9To11Upgrade,
  inspectAndInitSpreadsheet,
  loadAllSpreadsheetData,
  updateDailyLogEntry,
  updateFoodPresetWithCascade,
  updateTargetPlan,
  upsertDailyPlan,
  upsertMorningWeight,
} from './services/sheetsApi';
import { GoogleSignInButton } from './components/GoogleSignInButton';
import { ConfirmModal, ConflictModal } from './components/ConfirmModal';
import {
  MacroProgressCards,
  MobileStickySummary,
} from './components/MacroProgressCards';
import {
  QuickFoodPanel,
  type ManualLogPayload,
} from './components/QuickFoodPanel';
import { DailyLogList } from './components/DailyLogList';
import { PresetManagerModal } from './components/PresetManagerModal';
import { FoodPresetsView } from './components/FoodPresetsView';
import { PlansView } from './components/PlansView';
import { TrendsView } from './components/TrendsView';
import { SettingsModal } from './components/SettingsModal';
import { PWAInstallButton } from './components/PWAInstallButton';

interface ConfirmDialogState {
  title: string;
  description: string;
  details?: string[];
  confirmLabel?: string;
  tone?: 'default' | 'danger' | 'warning';
  onConfirm: () => Promise<void> | void;
  onCancel?: () => void;
}

const EMPTY_DATA: SpreadsheetData = {
  plans: [],
  logs: [],
  presets: [],
  summaries: [],
  invalidDateRows: [],
};

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [needsAuth, setNeedsAuth] = useState<boolean>(true);
  const [isSigningIn, setIsSigningIn] = useState<boolean>(false);
  const [tokenExpired, setTokenExpired] = useState<boolean>(false);

  const [spreadsheetId, setSpreadsheetId] = useState<string>(() =>
    getConfiguredSpreadsheetId()
  );
  const [spreadsheetTitle, setSpreadsheetTitle] = useState<string>('');
  const [settingsOpen, setSettingsOpen] = useState<boolean>(false);

  const [activeTab, setActiveTab] = useState<ActiveTab>('daily');
  const [selectedDate, setSelectedDate] = useState<string>(() =>
    getTaipeiToday()
  );
  const [selectedPlanByDate, setSelectedPlanByDate] = useState<
    Record<string, string>
  >(() => {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY_SELECTED_PLAN_BY_DATE);
      if (!raw) return {};
      const parsed: unknown = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const clean: Record<string, string> = {};
        for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
          if (typeof v === 'string' && v.trim()) {
            clean[k] = v.trim();
          }
        }
        return clean;
      }
      return {};
    } catch {
      return {};
    }
  });
  const [mobileSummaryExpanded, setMobileSummaryExpanded] =
    useState<boolean>(false);

  const [data, setData] = useState<SpreadsheetData>(EMPTY_DATA);
  const [hasLoadedOnce, setHasLoadedOnce] = useState<boolean>(false);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<{
    status?: number;
    message: string;
  } | null>(null);
  const [initIssue, setInitIssue] = useState<InitCheckResult | null>(null);

  const [weightInput, setWeightInput] = useState<string>('');
  const [submittingKey, setSubmittingKey] = useState<string | null>(null);

  // In-memory Pending Write Queue (HTTP 401 recovery)
  const [pendingQueue, setPendingQueue] = useState<PendingWriteOp[]>([]);
  const [isReplayingQueue, setIsReplayingQueue] = useState<boolean>(false);
  const [conflictState, setConflictState] = useState<ConflictDetail | null>(
    null
  );

  // Modals & Toasts
  const [confirmDialog, setConfirmDialog] =
    useState<ConfirmDialogState | null>(null);
  const [presetModalState, setPresetModalState] = useState<{
    open: boolean;
    editing: FoodPreset | null;
    initialType: FoodPresetType;
  }>({ open: false, editing: null, initialType: 'single' });
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const queueRef = useRef<PendingWriteOp[]>([]);
  queueRef.current = pendingQueue;

  const pushToast = useCallback(
    (type: ToastMessage['type'], text: string) => {
      const id = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      setToasts((prev) => [...prev.slice(-3), { id, type, text }]);
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 4500);
    },
    []
  );

  // Bind beforeunload warning whenever pendingQueue is non-empty (Acceptance Criterion #12)
  useEffect(() => {
    if (pendingQueue.length === 0) return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [pendingQueue.length]);

  // Derived Sets of items currently awaiting re-auth sync
  const pendingMarkers = useMemo(() => {
    const recordIds = new Set<string>();
    const presetIds = new Set<string>();
    const planIds = new Set<string>();
    const weightDates = new Set<string>();
    const planDates = new Set<string>();
    for (const op of pendingQueue) {
      if (op.kind === 'add_log') recordIds.add(op.entry.record_id);
      else if (op.kind === 'update_log') recordIds.add(op.updated.record_id);
      else if (op.kind === 'delete_log') recordIds.add(op.recordId);
      else if (op.kind === 'upsert_weight') weightDates.add(op.date);
      else if (op.kind === 'upsert_daily_plan') planDates.add(op.date);
      else if (op.kind === 'add_preset') presetIds.add(op.preset.preset_id);
      else if (op.kind === 'update_preset' || op.kind === 'sync_menu')
        presetIds.add(op.updated.preset_id);
      else if (op.kind === 'delete_preset') presetIds.add(op.presetId);
      else if (op.kind === 'add_plan') planIds.add(op.plan.plan_id);
      else if (op.kind === 'update_plan') planIds.add(op.updated.plan_id);
      else if (op.kind === 'delete_plan') planIds.add(op.planId);
    }
    return { recordIds, presetIds, planIds, weightDates, planDates };
  }, [pendingQueue]);

  // Core spreadsheet loader
  const syncFromSpreadsheet = useCallback(
    async (tokenOverride?: string, sheetIdOverride?: string) => {
      const token = tokenOverride ?? getAccessToken();
      const targetId = sheetIdOverride ?? spreadsheetId;
      if (!token) {
        setNeedsAuth(true);
        return;
      }

      setIsLoading(true);
      setLoadError(null);
      setInitIssue(null);

      try {
        const initRes = await inspectAndInitSpreadsheet(token, targetId);
        setSpreadsheetTitle(initRes.spreadsheetTitle);

        if (initRes.status !== 'ready') {
          setInitIssue(initRes);
          setIsLoading(false);
          return;
        }

        if (initRes.initializedSheets.length > 0) {
          pushToast(
            'info',
            `已自動建立標題列：${initRes.initializedSheets.join('、')}（未寫入範例資料）`
          );
        }

        const loaded = await loadAllSpreadsheetData(token, targetId);
        setData(loaded);
        // Hydrate per-date plan memory from Google Sheets Daily_Summary (Single Source of Truth)
        setSelectedPlanByDate((prev) => {
          let changed = false;
          const merged = { ...prev };
          for (const s of loaded.summaries) {
            if (s.plan_id && merged[s.date] !== s.plan_id) {
              merged[s.date] = s.plan_id;
              changed = true;
            }
          }
          if (changed) {
            try {
              window.localStorage.setItem(
                STORAGE_KEY_SELECTED_PLAN_BY_DATE,
                JSON.stringify(merged)
              );
            } catch {
              // Ignore storage quota errors
            }
          }
          return changed ? merged : prev;
        });
        setHasLoadedOnce(true);
        setTokenExpired(false);
        setNeedsAuth(false);
      } catch (err) {
        if (err instanceof SheetsApiError) {
          if (err.status === 401) {
            clearAccessToken();
            setTokenExpired(true);
            if (!hasLoadedOnce) setNeedsAuth(true);
            pushToast('warning', 'Google 存取授權已過期，請點擊「重新連線」。');
          } else if (err.status === 403 || err.status === 404) {
            setLoadError({
              status: err.status,
              message:
                err.status === 404
                  ? '找不到指定的 Google 試算表，請檢查 Spreadsheet ID 是否正確。'
                  : '目前 Google 帳號沒有存取此試算表的權限，請確認檔案共用設定或更換 Spreadsheet ID。',
            });
          } else {
            setLoadError({ status: err.status, message: err.message });
          }
        } else {
          setLoadError({
            message:
              err instanceof Error ? err.message : '載入試算表時發生未知錯誤',
          });
        }
      } finally {
        setIsLoading(false);
      }
    },
    [spreadsheetId, hasLoadedOnce, pushToast]
  );

  // Firebase Auth listener
  useEffect(() => {
    const unsubscribe = initAuth(
      (authedUser, token) => {
        setUser(authedUser);
        setNeedsAuth(false);
        setTokenExpired(false);
        void syncFromSpreadsheet(token);
      },
      (maybeUser) => {
        setUser(maybeUser);
        if (!hasLoadedOnce) {
          setNeedsAuth(true);
        }
      }
    );
    return unsubscribe;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Derived data for selected date
  const planOverlaps = useMemo(
    () => findAllPlanOverlaps(data.plans),
    [data.plans]
  );

  // Effective per-date plan map merges cloud Daily_Summary (authoritative) over local fallback
  const effectiveSelectedPlanByDate = useMemo(() => {
    const merged: Record<string, string> = { ...selectedPlanByDate };
    for (const s of data.summaries) {
      if (s.plan_id) {
        merged[s.date] = s.plan_id;
      }
    }
    return merged;
  }, [selectedPlanByDate, data.summaries]);

  const {
    activePlan,
    matchingPlans,
    needsSelection: needsPlanSelection,
  } = useMemo(
    () =>
      resolvePlanForDate(data.plans, selectedDate, effectiveSelectedPlanByDate),
    [data.plans, selectedDate, effectiveSelectedPlanByDate]
  );

  const selectedDayLogs = useMemo(() => {
    return data.logs
      .filter((l) => l.date === selectedDate)
      .sort((a, b) => a.time.localeCompare(b.time));
  }, [data.logs, selectedDate]);

  const selectedDayTotals = useMemo(
    () => sumDailyLogs(selectedDayLogs),
    [selectedDayLogs]
  );

  const selectedDaySummary = useMemo(
    () => data.summaries.find((s) => s.date === selectedDate) ?? null,
    [data.summaries, selectedDate]
  );

  const savedMorningWeight = selectedDaySummary?.morning_weight ?? null;

  useEffect(() => {
    setWeightInput(
      savedMorningWeight !== null ? savedMorningWeight.toFixed(1) : ''
    );
  }, [selectedDate, savedMorningWeight]);

  // Menu evaluations (corrupt JSON / stale sum detection on load)
  const menuEvaluations = useMemo(() => {
    const singlesMap = new Map<string, FoodPreset>();
    for (const p of data.presets) {
      if (p.type === 'single') singlesMap.set(p.preset_id, p);
    }
    const map = new Map<string, ReturnType<typeof evaluateMenuPreset>>();
    for (const p of data.presets) {
      if (p.type === 'menu') {
        map.set(p.preset_id, evaluateMenuPreset(p, singlesMap));
      }
    }
    return map;
  }, [data.presets]);

  // Apply optimistic update locally so UI stays responsive & reflects queued 401 ops
  const applyOpLocally = useCallback((op: PendingWriteOp) => {
    setData((prev) => {
      switch (op.kind) {
        case 'add_log': {
          const exists = prev.logs.some(
            (l) => l.record_id === op.entry.record_id
          );
          const logs = exists ? prev.logs : [...prev.logs, op.entry];
          const hasSummary = prev.summaries.some(
            (s) => s.date === op.entry.date
          );
          const summaries = hasSummary
            ? prev.summaries.map((s) =>
                s.date === op.entry.date
                  ? {
                      ...s,
                      plan_id: s.plan_id || op.planSnapshot?.plan_id || '',
                      plan_name:
                        s.plan_name || op.planSnapshot?.plan_name || '',
                    }
                  : s
              )
            : [
                ...prev.summaries,
                {
                  date: op.entry.date,
                  morning_weight: null,
                  total_kcal: null,
                  total_protein: null,
                  total_carbs: null,
                  total_fat: null,
                  plan_id: op.planSnapshot?.plan_id ?? '',
                  plan_name: op.planSnapshot?.plan_name ?? '',
                },
              ];
          return { ...prev, logs, summaries };
        }
        case 'update_log':
          return {
            ...prev,
            logs: prev.logs.map((l) =>
              l.record_id === op.updated.record_id ? op.updated : l
            ),
          };
        case 'delete_log':
          return {
            ...prev,
            logs: prev.logs.filter((l) => l.record_id !== op.recordId),
          };
        case 'upsert_weight': {
          const exists = prev.summaries.some((s) => s.date === op.date);
          const summaries = exists
            ? prev.summaries.map((s) =>
                s.date === op.date
                  ? {
                      ...s,
                      morning_weight: op.weight,
                      plan_id: s.plan_id || op.planSnapshot?.plan_id || '',
                      plan_name: s.plan_name || op.planSnapshot?.plan_name || '',
                    }
                  : s
              )
            : [
                ...prev.summaries,
                {
                  date: op.date,
                  morning_weight: op.weight,
                  total_kcal: null,
                  total_protein: null,
                  total_carbs: null,
                  total_fat: null,
                  plan_id: op.planSnapshot?.plan_id ?? '',
                  plan_name: op.planSnapshot?.plan_name ?? '',
                },
              ];
          return { ...prev, summaries };
        }
        case 'upsert_daily_plan': {
          const exists = prev.summaries.some((s) => s.date === op.date);
          const summaries = exists
            ? prev.summaries.map((s) =>
                s.date === op.date
                  ? { ...s, plan_id: op.planId, plan_name: op.planName }
                  : s
              )
            : [
                ...prev.summaries,
                {
                  date: op.date,
                  morning_weight: null,
                  total_kcal: null,
                  total_protein: null,
                  total_carbs: null,
                  total_fat: null,
                  plan_id: op.planId,
                  plan_name: op.planName,
                },
              ];
          return { ...prev, summaries };
        }
        case 'add_preset':
          return {
            ...prev,
            presets: prev.presets.some(
              (p) => p.preset_id === op.preset.preset_id
            )
              ? prev.presets
              : [...prev.presets, op.preset],
          };
        case 'update_preset':
        case 'sync_menu':
          return {
            ...prev,
            presets: prev.presets.map((p) =>
              p.preset_id === op.updated.preset_id ? op.updated : p
            ),
          };
        case 'delete_preset':
          return {
            ...prev,
            presets: prev.presets.filter((p) => p.preset_id !== op.presetId),
          };
        case 'add_plan':
          return {
            ...prev,
            plans: prev.plans.some((p) => p.plan_id === op.plan.plan_id)
              ? prev.plans
              : [...prev.plans, op.plan],
          };
        case 'update_plan':
          return {
            ...prev,
            plans: prev.plans.map((p) =>
              p.plan_id === op.updated.plan_id ? op.updated : p
            ),
          };
        case 'delete_plan':
          return {
            ...prev,
            plans: prev.plans.filter((p) => p.plan_id !== op.planId),
          };
      }
    });
  }, []);

  // Execute a single write operation against Google Sheets API
  const executeSingleOp = useCallback(
    async (
      token: string,
      op: PendingWriteOp,
      forceOverwrite = false
    ): Promise<string> => {
      switch (op.kind) {
        case 'add_log': {
          const res = await addDailyLogEntry(
            token,
            spreadsheetId,
            op.entry,
            op.planSnapshot
          );
          return res.alreadyExisted
            ? `紀錄「${op.entry.item_name}」已存在（防重複略過）`
            : `已加入紀錄「${op.entry.item_name}」`;
        }
        case 'update_log':
          await updateDailyLogEntry(
            token,
            spreadsheetId,
            op.updated,
            op.originalSnapshot,
            forceOverwrite
          );
          return `已更新紀錄「${op.updated.item_name}」`;
        case 'delete_log':
          await deleteDailyLogEntry(
            token,
            spreadsheetId,
            op.recordId,
            op.originalSnapshot,
            forceOverwrite
          );
          return `已刪除紀錄「${op.originalSnapshot.item_name}」`;
        case 'upsert_weight':
          await upsertMorningWeight(
            token,
            spreadsheetId,
            op.date,
            op.weight,
            op.originalWeight,
            forceOverwrite,
            op.planSnapshot
          );
          return `已儲存 ${op.date} 晨間體重 ${op.weight.toFixed(1)} kg`;
        case 'upsert_daily_plan':
          await upsertDailyPlan(
            token,
            spreadsheetId,
            op.date,
            op.planId,
            op.planName
          );
          return `已記憶 ${op.date} 執行計畫「${op.planName}」`;
        case 'add_preset':
          await addFoodPreset(token, spreadsheetId, op.preset);
          return `已新增${op.preset.type === 'menu' ? '菜單' : '單品'}「${
            op.preset.name
          }」`;
        case 'update_preset': {
          const res = await updateFoodPresetWithCascade(
            token,
            spreadsheetId,
            op.updated,
            op.originalSnapshot,
            forceOverwrite
          );
          return res.updatedMenusCount > 0
            ? `已更新「${op.updated.name}」，並同步重算 ${res.updatedMenusCount} 個關聯菜單`
            : `已更新「${op.updated.name}」`;
        }
        case 'sync_menu':
          await updateFoodPresetWithCascade(
            token,
            spreadsheetId,
            op.updated,
            op.originalSnapshot,
            forceOverwrite
          );
          return `已同步菜單「${op.updated.name}」的最新營養素數值`;
        case 'delete_preset':
          await deleteFoodPreset(
            token,
            spreadsheetId,
            op.presetId,
            op.originalSnapshot,
            forceOverwrite
          );
          return `已刪除「${op.originalSnapshot.name}」`;
        case 'add_plan':
          await addTargetPlan(token, spreadsheetId, op.plan);
          return `已建立計畫「${op.plan.phase_name}」`;
        case 'update_plan':
          await updateTargetPlan(
            token,
            spreadsheetId,
            op.updated,
            op.originalSnapshot,
            forceOverwrite
          );
          return `已更新計畫「${op.updated.phase_name}」`;
        case 'delete_plan':
          await deleteTargetPlan(
            token,
            spreadsheetId,
            op.planId,
            op.originalSnapshot,
            forceOverwrite
          );
          return `已刪除計畫「${op.originalSnapshot.phase_name}」`;
      }
    },
    [spreadsheetId]
  );

  // Replay pending 401 write queue sequentially with conflict pause support
  const replayPendingQueue = useCallback(
    async (freshToken: string, startingQueue?: PendingWriteOp[]) => {
      const items = startingQueue ?? [...queueRef.current];
      if (items.length === 0) return;

      setIsReplayingQueue(true);
      let remaining = [...items];
      let completedCount = 0;

      try {
        while (remaining.length > 0) {
          const current = remaining[0];
          try {
            await executeSingleOp(freshToken, current, false);
            remaining = remaining.slice(1);
            setPendingQueue(remaining);
            completedCount++;
          } catch (err) {
            if (err instanceof ConflictError) {
              setConflictState({
                title: err.title,
                description: err.description,
                localSummary: err.localSummary,
                cloudSummary: err.cloudSummary,
                op: current,
                fromQueue: true,
              });
              return;
            }
            if (err instanceof SheetsApiError && err.status === 401) {
              clearAccessToken();
              setTokenExpired(true);
              pushToast('warning', '授權再次過期，請重新連線以繼續補送。');
              return;
            }
            if (err instanceof BusinessRuleError) {
              pushToast('error', `補送中止：${err.message}`);
              remaining = remaining.slice(1);
              setPendingQueue(remaining);
              continue;
            }
            pushToast(
              'error',
              `補送「${current.label}」失敗：${
                err instanceof Error ? err.message : '未知錯誤'
              }`
            );
            return;
          }
        }

        if (completedCount > 0) {
          pushToast(
            'success',
            `重新連線成功，已自動補送 ${completedCount} 筆待同步資料。`
          );
        }
        await syncFromSpreadsheet(freshToken);
      } finally {
        setIsReplayingQueue(false);
      }
    },
    [executeSingleOp, pushToast, syncFromSpreadsheet]
  );

  // Unified write dispatcher: handles 401 queueing, conflict detection, & reload sync
  const dispatchWriteOp = useCallback(
    async (
      op: PendingWriteOp,
      lockKey: string,
      forceOverwrite = false
    ): Promise<boolean> => {
      setSubmittingKey(lockKey);
      const token = getAccessToken();

      if (!token) {
        setTokenExpired(true);
        applyOpLocally(op);
        setPendingQueue((prev) => [...prev, op]);
        pushToast(
          'warning',
          '授權已過期：已保留您的變更於待同步佇列，請點擊「重新連線」補送。'
        );
        setSubmittingKey(null);
        return false;
      }

      try {
        const msg = await executeSingleOp(token, op, forceOverwrite);
        applyOpLocally(op);
        pushToast('success', msg);
        // Refresh full state from Sheets so cascade updates & latest cloud state stay 100% synced
        const fresh = await loadAllSpreadsheetData(token, spreadsheetId);
        setData(fresh);
        return true;
      } catch (err) {
        if (err instanceof SheetsApiError && err.status === 401) {
          clearAccessToken();
          setTokenExpired(true);
          applyOpLocally(op);
          setPendingQueue((prev) => [...prev, op]);
          pushToast(
            'warning',
            'Access Token 已過期（HTTP 401）：變更已保留並標記為待同步，請點擊「重新連線」自動補送。'
          );
          return false;
        }
        if (err instanceof ConflictError) {
          setConflictState({
            title: err.title,
            description: err.description,
            localSummary: err.localSummary,
            cloudSummary: err.cloudSummary,
            op,
            fromQueue: false,
          });
          return false;
        }
        if (err instanceof BusinessRuleError) {
          pushToast('error', err.message);
          return false;
        }
        pushToast(
          'error',
          err instanceof Error ? err.message : '寫入 Google Sheets 失敗'
        );
        return false;
      } finally {
        setSubmittingKey(null);
      }
    },
    [applyOpLocally, executeSingleOp, pushToast, spreadsheetId]
  );

  // Sign-in / Reconnect handler
  const handleGoogleSignIn = async () => {
    setIsSigningIn(true);
    try {
      const result = await googleSignIn();
      setUser(result.user);
      setNeedsAuth(false);
      setTokenExpired(false);

      if (queueRef.current.length > 0) {
        await replayPendingQueue(result.accessToken);
      } else {
        await syncFromSpreadsheet(result.accessToken);
      }
    } catch (err) {
      pushToast(
        'error',
        err instanceof Error ? err.message : 'Google 登入失敗或已取消'
      );
    } finally {
      setIsSigningIn(false);
    }
  };

  const handleLogout = async () => {
    if (pendingQueue.length > 0) {
      setConfirmDialog({
        title: '確定要登出嗎？',
        description: `目前尚有 ${pendingQueue.length} 筆待重新授權同步的資料，登出後將會清除未同步佇列。`,
        confirmLabel: '仍要登出',
        tone: 'warning',
        onConfirm: async () => {
          setConfirmDialog(null);
          setPendingQueue([]);
          await logout();
          setUser(null);
          setNeedsAuth(true);
          setHasLoadedOnce(false);
          setData(EMPTY_DATA);
          setInitIssue(null);
        },
      });
      return;
    }
    await logout();
    setUser(null);
    setNeedsAuth(true);
    setHasLoadedOnce(false);
    setData(EMPTY_DATA);
    setInitIssue(null);
  };

  // Conflict modal handlers
  const handleConflictForceOverwrite = async () => {
    if (!conflictState) return;
    const { op, fromQueue } = conflictState;
    const token = getAccessToken();
    setConflictState(null);

    if (fromQueue) {
      if (!token) {
        setTokenExpired(true);
        return;
      }
      setIsReplayingQueue(true);
      try {
        const msg = await executeSingleOp(token, op, true);
        pushToast('success', `${msg}（已覆寫）`);
        const nextQueue = queueRef.current.filter((item) => item.id !== op.id);
        setPendingQueue(nextQueue);
        if (nextQueue.length > 0) {
          await replayPendingQueue(token, nextQueue);
        } else {
          await syncFromSpreadsheet(token);
        }
      } catch (err) {
        if (err instanceof SheetsApiError && err.status === 401) {
          clearAccessToken();
          setTokenExpired(true);
          pushToast('warning', '授權已過期，請重新連線。');
        } else {
          pushToast(
            'error',
            err instanceof Error ? err.message : '強制覆寫失敗'
          );
        }
      } finally {
        setIsReplayingQueue(false);
      }
    } else {
      await dispatchWriteOp(op, `force_${op.id}`, true);
    }
  };

  const handleConflictDiscardAndReload = async () => {
    if (!conflictState) return;
    const { op, fromQueue } = conflictState;
    setConflictState(null);

    if (fromQueue) {
      const nextQueue = queueRef.current.filter((item) => item.id !== op.id);
      setPendingQueue(nextQueue);
      pushToast('info', `已放棄衝突操作「${op.label}」並重新載入雲端值。`);
      const token = getAccessToken();
      if (token) {
        if (nextQueue.length > 0) {
          await replayPendingQueue(token, nextQueue);
        } else {
          await syncFromSpreadsheet(token);
        }
      }
    } else {
      pushToast('info', '已放棄本機變更並重新載入雲端最新資料。');
      await syncFromSpreadsheet();
    }
  };

  // Legacy 9-to-11 upgrade execution handler
  const handleConfirmLegacyUpgrade = () => {
    if (!initIssue || initIssue.status !== 'needs_upgrade') return;
    setConfirmDialog({
      title: '確認升級 Daily_Log 為 11 欄結構',
      description: `將在 Daily_Log 的 J1:K1 補上 preset_id 與 multiplier 標題，並僅針對既有 ${initIssue.dataRowCount} 筆有資料的列補填 multiplier = 1（空白列不填入）。`,
      confirmLabel: '同意並執行升級',
      tone: 'warning',
      onConfirm: async () => {
        setConfirmDialog(null);
        const token = getAccessToken();
        if (!token) {
          setNeedsAuth(true);
          return;
        }
        setIsLoading(true);
        try {
          const count = await executeDailyLog9To11Upgrade(token, spreadsheetId);
          pushToast(
            'success',
            `升級完成！已補齊標題並更新 ${count} 筆既有紀錄的 multiplier。`
          );
          await syncFromSpreadsheet(token);
        } catch (err) {
          pushToast(
            'error',
            err instanceof Error ? err.message : '升級 Daily_Log 失敗'
          );
          await syncFromSpreadsheet(token);
        } finally {
          setIsLoading(false);
        }
      },
    });
  };

  // --- Feature Handlers ---

  // 0. Select & persist execution plan for selectedDate into Google Sheets Daily_Summary
  const handleSelectPlanForDate = useCallback(
    (planId: string) => {
      const targetPlan = data.plans.find((p) => p.plan_id === planId);
      setSelectedPlanByDate((prev) => {
        const next = { ...prev, [selectedDate]: planId };
        try {
          window.localStorage.setItem(
            STORAGE_KEY_SELECTED_PLAN_BY_DATE,
            JSON.stringify(next)
          );
        } catch {
          // Ignore storage quota errors
        }
        return next;
      });

      if (!targetPlan) return;
      void dispatchWriteOp(
        {
          id: generateUniqueId('plan'),
          createdAt: Date.now(),
          kind: 'upsert_daily_plan',
          label: `記憶 ${selectedDate} 計畫 ${targetPlan.phase_name}`,
          date: selectedDate,
          planId: targetPlan.plan_id,
          planName: targetPlan.phase_name,
        },
        `daily_plan_${selectedDate}`
      );
    },
    [data.plans, dispatchWriteOp, selectedDate]
  );

  // 1. Add Log from Food Preset (with >3000 kcal secondary confirmation)
  const handleAddFromPreset = async (
    preset: FoodPreset,
    multiplier: number,
    mealType: string
  ): Promise<boolean> => {
    const scaled = scaleMacros(preset, multiplier);
    const entry: DailyLogEntry = {
      record_id: generateUniqueId('rec'),
      date: selectedDate,
      time: getTaipeiNowHHmm(),
      item_name: preset.name,
      portion: buildPortionLabel(multiplier, preset.unit_label),
      kcal: scaled.kcal,
      protein: scaled.protein,
      carbs: scaled.carbs,
      fat: scaled.fat,
      preset_id: preset.preset_id,
      multiplier,
      meal_type: mealType,
    };

    const planSnapshot = activePlan
      ? { plan_id: activePlan.plan_id, plan_name: activePlan.phase_name }
      : null;

    const run = () =>
      dispatchWriteOp(
        {
          id: generateUniqueId('rec'),
          createdAt: Date.now(),
          kind: 'add_log',
          label: `新增${mealType ? `${mealType}` : ''}紀錄 ${entry.item_name}`,
          entry,
          planSnapshot,
        },
        `add_preset_${preset.preset_id}`
      );

    if (entry.kcal > 3000) {
      return new Promise<boolean>((resolve) => {
        setConfirmDialog({
          title: '單筆高熱量確認（超過 3,000 kcal）',
          description: `您即將加入「${entry.item_name}」，計算後單筆熱量高達 ${formatNum(
            entry.kcal,
            true
          )} kcal，請確認數值與倍率 (${multiplier}x) 是否正確。`,
          confirmLabel: '確認寫入紀錄',
          tone: 'warning',
          onConfirm: async () => {
            setConfirmDialog(null);
            const ok = await run();
            resolve(ok);
          },
          onCancel: () => {
            setConfirmDialog(null);
            resolve(false);
          },
        });
      });
    }

    return run();
  };

  // 2. Add Manual Log (+ optional save 1x baseline to Food_Presets)
  const handleAddManual = async (
    payload: ManualLogPayload
  ): Promise<boolean> => {
    const entry: DailyLogEntry = {
      record_id: generateUniqueId('rec'),
      date: selectedDate,
      time: getTaipeiNowHHmm(),
      item_name: payload.item_name,
      portion: payload.portion,
      kcal: round1(payload.kcal),
      protein: round1(payload.protein),
      carbs: round1(payload.carbs),
      fat: round1(payload.fat),
      preset_id: '',
      multiplier: round1(payload.multiplier),
      meal_type: payload.meal_type,
    };

    const planSnapshot = activePlan
      ? { plan_id: activePlan.plan_id, plan_name: activePlan.phase_name }
      : null;

    const run = async (): Promise<boolean> => {
      const ok = await dispatchWriteOp(
        {
          id: generateUniqueId('rec'),
          createdAt: Date.now(),
          kind: 'add_log',
          label: `新增${payload.meal_type ? `${payload.meal_type}` : ''}手動紀錄 ${entry.item_name}`,
          entry,
          planSnapshot,
        },
        'add_manual'
      );

      if (payload.saveToPresets) {
        const safeMult = payload.multiplier > 0 ? payload.multiplier : 1;
        const singlePreset: FoodPreset = {
          preset_id: generateUniqueId('pre'),
          type: 'single',
          category: payload.category,
          name: payload.item_name,
          unit_label: payload.unit_label,
          kcal: round1(payload.kcal / safeMult),
          protein: round1(payload.protein / safeMult),
          carbs: round1(payload.carbs / safeMult),
          fat: round1(payload.fat / safeMult),
          menu_items: '',
        };
        await dispatchWriteOp(
          {
            id: generateUniqueId('pre'),
            createdAt: Date.now(),
            kind: 'add_preset',
            label: `儲存常用單品 ${singlePreset.name}`,
            preset: singlePreset,
          },
          'add_manual_preset'
        );
      }

      return ok;
    };

    if (entry.kcal > 3000) {
      return new Promise<boolean>((resolve) => {
        setConfirmDialog({
          title: '單筆高熱量確認（超過 3,000 kcal）',
          description: `手動輸入的「${entry.item_name}」熱量為 ${formatNum(
            entry.kcal,
            true
          )} kcal，請確認是否仍要寫入。`,
          confirmLabel: '確認寫入',
          tone: 'warning',
          onConfirm: async () => {
            setConfirmDialog(null);
            const ok = await run();
            resolve(ok);
          },
          onCancel: () => {
            setConfirmDialog(null);
            resolve(false);
          },
        });
      });
    }

    return run();
  };

  // 3. Edit & Delete Daily_Log (always with secondary confirmation)
  const handleRequestEditLog = (
    updated: DailyLogEntry,
    original: DailyLogEntry
  ) => {
    const extraWarn =
      updated.kcal > 3000
        ? ['注意：修改後的單筆熱量超過 3,000 kcal！']
        : [];
    setConfirmDialog({
      title: '確認更新飲食紀錄',
      description: `確定要修改 ${updated.date} 的「${original.item_name}」嗎？`,
      details: [
        ...extraWarn,
        `更新後：${updated.meal_type ? `[${updated.meal_type}] ` : ''}${updated.item_name} · ${updated.portion}（倍率 ${updated.multiplier}x）`,
        `營養素：${formatNum(updated.kcal, true)} kcal / 蛋 ${formatNum(
          updated.protein,
          true
        )}g / 碳 ${formatNum(updated.carbs, true)}g / 脂 ${formatNum(
          updated.fat,
          true
        )}g`,
      ],
      confirmLabel: '確認更新',
      tone: updated.kcal > 3000 ? 'warning' : 'default',
      onConfirm: async () => {
        setConfirmDialog(null);
        await dispatchWriteOp(
          {
            id: generateUniqueId('rec'),
            createdAt: Date.now(),
            kind: 'update_log',
            label: `編輯紀錄 ${updated.item_name}`,
            updated,
            originalSnapshot: original,
          },
          `edit_log_${updated.record_id}`
        );
      },
    });
  };

  const handleRequestDeleteLog = (entry: DailyLogEntry) => {
    setConfirmDialog({
      title: '確認刪除飲食紀錄',
      description: `確定要從試算表中永久刪除「${entry.item_name}」嗎？此操作無法復原。`,
      details: [
        `日期與時間：${entry.date} ${entry.time}${entry.meal_type ? ` · ${entry.meal_type}` : ''}`,
        `份量與熱量：${entry.portion} · ${formatNum(entry.kcal, true)} kcal`,
      ],
      confirmLabel: '確認刪除',
      tone: 'danger',
      onConfirm: async () => {
        setConfirmDialog(null);
        await dispatchWriteOp(
          {
            id: generateUniqueId('rec'),
            createdAt: Date.now(),
            kind: 'delete_log',
            label: `刪除紀錄 ${entry.item_name}`,
            recordId: entry.record_id,
            originalSnapshot: entry,
          },
          `delete_log_${entry.record_id}`
        );
      },
    });
  };

  // 4. Morning Weight Save (secondary confirmation when overwriting existing date's weight)
  const handleSaveWeight = () => {
    const val = Number(weightInput);
    const err = validateMorningWeight(val);
    if (err) {
      pushToast('error', err);
      return;
    }
    const rounded = round1(val);

    const planSnapshot = activePlan
      ? { plan_id: activePlan.plan_id, plan_name: activePlan.phase_name }
      : null;

    const run = async () => {
      await dispatchWriteOp(
        {
          id: generateUniqueId('rec'),
          createdAt: Date.now(),
          kind: 'upsert_weight',
          label: `儲存體重 ${selectedDate} (${rounded.toFixed(1)} kg)`,
          date: selectedDate,
          weight: rounded,
          originalWeight: savedMorningWeight,
          planSnapshot,
        },
        `weight_${selectedDate}`
      );
    };

    if (savedMorningWeight !== null) {
      setConfirmDialog({
        title: '確認覆寫當日晨間體重',
        description: `${selectedDate} 已有體重紀錄 ${savedMorningWeight.toFixed(
          1
        )} kg，確定要更新為 ${rounded.toFixed(1)} kg 嗎？`,
        confirmLabel: '確認更新體重',
        tone: 'warning',
        onConfirm: async () => {
          setConfirmDialog(null);
          await run();
        },
      });
      return;
    }

    void run();
  };

  // 5. Food Presets CRUD & Manual Stale Menu Sync
  const handleSaveNewPreset = async (preset: FoodPreset): Promise<boolean> => {
    setPresetModalState({ open: false, editing: null, initialType: 'single' });
    return dispatchWriteOp(
      {
        id: generateUniqueId('pre'),
        createdAt: Date.now(),
        kind: 'add_preset',
        label: `新增食物庫項目 ${preset.name}`,
        preset,
      },
      `add_preset_${preset.preset_id}`
    );
  };

  const handleRequestEditPreset = (
    updated: FoodPreset,
    original: FoodPreset
  ) => {
    setPresetModalState({ open: false, editing: null, initialType: 'single' });
    const refs =
      updated.type === 'single'
        ? findReferencingMenus(updated.preset_id, data.presets)
        : [];
    const details = [
      `更新後：${updated.name} · ${formatNum(updated.kcal, true)} kcal（蛋 ${formatNum(
        updated.protein,
        true
      )}g / 碳 ${formatNum(updated.carbs, true)}g / 脂 ${formatNum(
        updated.fat,
        true
      )}g）`,
      ...(refs.length > 0
        ? [
            `連動更新菜單（${refs.length} 個）：${refs
              .map((m) => `「${m.name}」`)
              .join('、')}`,
            '既有 Daily_Log 歷史紀錄保持原快照不變。',
          ]
        : []),
    ];

    setConfirmDialog({
      title: '確認修改常用食物庫項目',
      description: `確定要更新「${original.name}」並寫回 Food_Presets 嗎？`,
      details,
      confirmLabel: '確認儲存',
      onConfirm: async () => {
        setConfirmDialog(null);
        await dispatchWriteOp(
          {
            id: generateUniqueId('pre'),
            createdAt: Date.now(),
            kind: 'update_preset',
            label: `修改食物庫 ${updated.name}`,
            updated,
            originalSnapshot: original,
          },
          `edit_preset_${updated.preset_id}`
        );
      },
    });
  };

  const handleSyncStaleMenu = (
    menu: FoodPreset,
    computed: MacroValues
  ) => {
    const updated: FoodPreset = {
      ...menu,
      kcal: computed.kcal,
      protein: computed.protein,
      carbs: computed.carbs,
      fat: computed.fat,
    };
    setConfirmDialog({
      title: '確認同步菜單營養素',
      description: `將菜單「${menu.name}」的儲存數值更新為目前單品加總結果嗎？`,
      details: [
        `原儲存值：${formatNum(menu.kcal, true)} kcal（蛋 ${formatNum(
          menu.protein,
          true
        )}g / 碳 ${formatNum(menu.carbs, true)}g / 脂 ${formatNum(
          menu.fat,
          true
        )}g）`,
        `最新加總：${formatNum(computed.kcal, true)} kcal（蛋 ${formatNum(
          computed.protein,
          true
        )}g / 碳 ${formatNum(computed.carbs, true)}g / 脂 ${formatNum(
          computed.fat,
          true
        )}g）`,
      ],
      confirmLabel: '確認同步寫入',
      onConfirm: async () => {
        setConfirmDialog(null);
        await dispatchWriteOp(
          {
            id: generateUniqueId('pre'),
            createdAt: Date.now(),
            kind: 'sync_menu',
            label: `同步菜單 ${menu.name}`,
            updated,
            originalSnapshot: menu,
          },
          `sync_menu_${menu.preset_id}`
        );
      },
    });
  };

  const handleRequestDeletePreset = (preset: FoodPreset) => {
    if (preset.type === 'single') {
      const refs = findReferencingMenus(preset.preset_id, data.presets);
      if (refs.length > 0) {
        setConfirmDialog({
          title: '禁止刪除此單品',
          description: `單品「${preset.name}」正被下列常用菜單引用，請先從這些菜單中移除此項目後再刪除：`,
          details: refs.map((m) => `• ${m.name} (${m.category || '未分類'})`),
          confirmLabel: '我知道了',
          tone: 'warning',
          onConfirm: () => setConfirmDialog(null),
        });
        return;
      }
    }

    setConfirmDialog({
      title: '確認刪除常用食物庫項目',
      description: `確定要從 Food_Presets 刪除「${preset.name}」嗎？既有的 Daily_Log 歷史紀錄不受影響。`,
      confirmLabel: '確認刪除',
      tone: 'danger',
      onConfirm: async () => {
        setConfirmDialog(null);
        await dispatchWriteOp(
          {
            id: generateUniqueId('pre'),
            createdAt: Date.now(),
            kind: 'delete_preset',
            label: `刪除食物庫 ${preset.name}`,
            presetId: preset.preset_id,
            originalSnapshot: preset,
          },
          `delete_preset_${preset.preset_id}`
        );
      },
    });
  };

  // 6. Plans CRUD
  const handleAddPlan = async (plan: TargetPlan) => {
    await dispatchWriteOp(
      {
        id: generateUniqueId('plan'),
        createdAt: Date.now(),
        kind: 'add_plan',
        label: `建立計畫 ${plan.phase_name}`,
        plan,
      },
      `add_plan_${plan.plan_id}`
    );
  };

  const handleRequestEditPlan = (
    updated: TargetPlan,
    original: TargetPlan
  ) => {
    setConfirmDialog({
      title: '確認更新目標計畫',
      description: `確定要修改計畫「${original.phase_name}」嗎？`,
      details: [
        `區間：${updated.start_date} ～ ${updated.end_date}`,
        `熱量：${formatNum(updated.kcal_min)}–${formatNum(updated.kcal_max)} kcal`,
      ],
      confirmLabel: '確認更新',
      onConfirm: async () => {
        setConfirmDialog(null);
        await dispatchWriteOp(
          {
            id: generateUniqueId('plan'),
            createdAt: Date.now(),
            kind: 'update_plan',
            label: `修改計畫 ${updated.phase_name}`,
            updated,
            originalSnapshot: original,
          },
          `edit_plan_${updated.plan_id}`
        );
      },
    });
  };

  const handleRequestDeletePlan = (plan: TargetPlan) => {
    setConfirmDialog({
      title: '確認刪除目標計畫',
      description: `確定要刪除計畫「${plan.phase_name}」（${plan.start_date} ～ ${plan.end_date}）嗎？`,
      confirmLabel: '確認刪除',
      tone: 'danger',
      onConfirm: async () => {
        setConfirmDialog(null);
        await dispatchWriteOp(
          {
            id: generateUniqueId('plan'),
            createdAt: Date.now(),
            kind: 'delete_plan',
            label: `刪除計畫 ${plan.phase_name}`,
            planId: plan.plan_id,
            originalSnapshot: plan,
          },
          `delete_plan_${plan.plan_id}`
        );
      },
    });
  };

  const todayStr = getTaipeiToday();

  return (
    <div className="min-h-screen w-full max-w-full overflow-x-hidden bg-slate-50 text-slate-900 flex flex-col">
      {/* Top 3-Zone Header Bar (Flex-wrap on narrow viewports so nav never overflows horizontally) */}
      <header className="relative md:sticky md:top-0 z-40 w-full max-w-full bg-white border-b border-slate-200">
        <div className="max-w-7xl w-full mx-auto px-3 sm:px-4 md:px-6 py-2 lg:py-0 lg:min-h-14 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 lg:gap-x-8">
          {/* Zone 1: Single-line Brand Wordmark */}
          <button
            type="button"
            onClick={() => setActiveTab('daily')}
            className="inline-flex items-center gap-2 text-base font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            <img
              src="./pwa-192x192.png"
              alt=""
              aria-hidden="true"
              referrerPolicy="no-referrer"
              className="h-7 w-7 rounded-lg shrink-0"
            />
            <span>飲食與體重追蹤</span>
          </button>

          {/* Zone 3: Utility Controls (stay on top row alongside Brand on < lg) */}
          <div className="flex items-center gap-1.5 shrink-0 lg:order-3">
            <PWAInstallButton />
            {!needsAuth && (
              <button
                type="button"
                onClick={() => void syncFromSpreadsheet()}
                disabled={isLoading || isReplayingQueue}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-600 hover:text-slate-900 hover:bg-slate-100 disabled:opacity-40"
                title="重新整理試算表資料"
                aria-label="重新整理"
              >
                <RefreshCw
                  className={`h-4 w-4 ${isLoading ? 'animate-spin' : ''}`}
                />
              </button>
            )}
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              className="min-h-[40px] px-2.5 sm:px-3 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-800 hover:bg-slate-50 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <Settings className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">設定</span>
            </button>
            {user && !needsAuth && (
              <button
                type="button"
                onClick={handleLogout}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100"
                title={`登出 (${user.email ?? 'Google 帳號'})`}
                aria-label="登出"
              >
                <LogOut className="h-4 w-4" />
              </button>
            )}
          </div>

          {/* Zone 2: Clean 4-Tab Navigation Links (flex-wrap, zero horizontal scroll) */}
          {!needsAuth && !initIssue && !loadError && (
            <nav
              aria-label="主導覽"
              className="order-3 lg:order-2 w-full lg:w-auto min-w-0 flex flex-wrap items-center gap-x-4 sm:gap-x-6 gap-y-1 pt-1.5 lg:pt-0 border-t border-slate-100 lg:border-t-0 text-sm font-medium"
            >
              {(
                [
                  ['daily', '每日追蹤'],
                  ['presets', '食材庫管理'],
                  ['trends', '趨勢分析'],
                  ['plans', '計畫管理'],
                ] as const
              ).map(([tabKey, label]) => (
                <button
                  key={tabKey}
                  type="button"
                  onClick={() => setActiveTab(tabKey)}
                  className={`min-h-[36px] py-1 whitespace-nowrap shrink-0 border-b-2 transition-colors ${
                    activeTab === tabKey
                      ? 'border-slate-900 text-slate-900 font-semibold'
                      : 'border-transparent text-slate-500 hover:text-slate-900'
                  }`}
                >
                  {label}
                </button>
              ))}
            </nav>
          )}
        </div>
      </header>

      {/* HTTP 401 Token Expired / Pending Write Queue Reconnect Banner */}
      {(tokenExpired || pendingQueue.length > 0) && !needsAuth && (
        <div className="bg-amber-50 border-b border-amber-200 px-4 py-3">
          <div className="max-w-7xl mx-auto flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div className="flex items-start gap-2.5 text-xs text-amber-950">
              <AlertTriangle className="h-4 w-4 text-amber-700 shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold">
                  {pendingQueue.length > 0
                    ? `尚有 ${pendingQueue.length} 筆待重新授權同步的變更（未寫入 Sheets，關閉或重新整理頁面將遺失）`
                    : 'Google 存取授權已過期（HTTP 401），請重新連線以繼續讀寫試算表。'}
                </p>
                {pendingQueue.length > 0 && (
                  <p className="text-amber-800 mt-0.5">
                    待補送：{pendingQueue.map((q) => q.label).join('、')}
                  </p>
                )}
              </div>
            </div>
            <button
              type="button"
              onClick={handleGoogleSignIn}
              disabled={isSigningIn || isReplayingQueue}
              className="min-h-[40px] px-4 rounded-lg bg-amber-800 hover:bg-amber-900 text-white text-xs font-semibold transition-colors disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              {isSigningIn || isReplayingQueue
                ? '重新連線與補送中...'
                : '重新連線並補送'}
            </button>
          </div>
        </div>
      )}

      {/* Mobile Sticky Compact Progress Summary Bar (< 768px, Daily Tab Only) */}
      {!needsAuth && !initIssue && !loadError && activeTab === 'daily' && (
        <MobileStickySummary
          totals={selectedDayTotals}
          plan={activePlan}
          matchingPlans={matchingPlans}
          needsPlanSelection={needsPlanSelection}
          onSelectPlan={handleSelectPlanForDate}
          expanded={mobileSummaryExpanded}
          onToggleExpand={() => setMobileSummaryExpanded((v) => !v)}
          weightInput={weightInput}
          onWeightInputChange={setWeightInput}
          savedWeight={savedMorningWeight}
          weightPendingSync={pendingMarkers.weightDates.has(selectedDate)}
          savingWeight={submittingKey === `weight_${selectedDate}`}
          onSaveWeight={handleSaveWeight}
        />
      )}

      {/* Main Content Area */}
      <main className="flex-1 w-full max-w-7xl mx-auto px-3 sm:px-4 md:px-6 py-4 md:py-6 overflow-x-hidden">
        {/* Auth Screen */}
        {needsAuth ? (
          <div className="max-w-lg mx-auto mt-10 rounded-2xl border border-slate-200 bg-white p-7 sm:p-8 space-y-6">
            <div>
              <h1 className="text-xl font-bold text-slate-900 tracking-tight">
                連結個人 Google 試算表
              </h1>
              <p className="mt-2 text-sm text-slate-600 leading-relaxed">
                以您的個人 Google Sheets 作為唯一可信資料庫。登入後將驗證四分頁結構（Targets_Plan、Daily_Log、Food_Presets、Daily_Summary），存取權杖僅存於瀏覽器記憶體中。
              </p>
            </div>

            {isIOSStandalonePWA() && (
              <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-950 leading-relaxed space-y-1">
                <div className="font-semibold flex items-center gap-1.5">
                  <AlertTriangle className="h-4 w-4 text-amber-700 shrink-0" />
                  偵測到舊版 iOS 獨立視窗模式
                </div>
                <p>
                  iPhone 舊版獨立全螢幕捷徑會封鎖跨網域 Google 登入驗證（出現 missing initial state 錯誤）。請先刪除桌面上舊的捷徑，用 Safari 重新開啟網址並再執行一次「加入主畫面」，即可保留 App 圖示並正常登入。
                </p>
              </div>
            )}

            <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-xs space-y-1">
              <div className="text-slate-500 font-medium">目前綁定 Spreadsheet ID</div>
              <div className="num text-slate-900 font-semibold break-all">
                {spreadsheetId}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <GoogleSignInButton
                onClick={handleGoogleSignIn}
                disabled={isSigningIn}
                label={isSigningIn ? '授權中...' : 'Sign in with Google'}
              />
              <button
                type="button"
                onClick={() => setSettingsOpen(true)}
                className="min-h-[44px] px-4 rounded-lg border border-slate-300 bg-white text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                更換試算表 ID
              </button>
            </div>
          </div>
        ) : loadError ? (
          /* HTTP 403 / 404 or General Load Error Screen */
          <div className="max-w-xl mx-auto mt-8 rounded-xl border border-red-200 bg-white p-6 space-y-4">
            <div className="flex items-start gap-3">
              <div className="h-10 w-10 rounded-lg bg-red-50 text-red-700 flex items-center justify-center shrink-0">
                <AlertTriangle className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  無法連線至指定的 Google 試算表
                  {loadError.status ? ` (HTTP ${loadError.status})` : ''}
                </h2>
                <p className="mt-1 text-sm text-slate-600 leading-relaxed">
                  {loadError.message}
                </p>
                <p className="num mt-2 text-xs text-slate-500 break-all">
                  Spreadsheet ID：{spreadsheetId}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setSettingsOpen(true)}
                className="min-h-[44px] px-4 rounded-lg bg-slate-900 text-white text-sm font-semibold hover:bg-slate-800"
              >
                開啟設定更換 Spreadsheet ID
              </button>
              <button
                type="button"
                onClick={() => void syncFromSpreadsheet()}
                className="min-h-[44px] px-4 rounded-lg border border-slate-300 bg-white text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                重新嘗試連線
              </button>
            </div>
          </div>
        ) : initIssue && initIssue.status === 'header_mismatch' ? (
          /* Strict Header Mismatch Diagnostic Screen (Fail Closed!) */
          <div className="max-w-2xl mx-auto mt-6 rounded-xl border border-red-200 bg-white p-6 space-y-4">
            <div className="flex items-start gap-3">
              <div className="h-10 w-10 rounded-lg bg-red-50 text-red-700 flex items-center justify-center shrink-0">
                <AlertTriangle className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  試算表標題列與規格不符 — 已停止載入
                </h2>
                <p className="mt-1 text-sm text-slate-600 leading-relaxed">
                  為防止損毀或誤寫既有資料，系統已停止載入試算表「{initIssue.spreadsheetTitle}」。請修正以下分頁最左側規格欄位標題（右側額外自訂欄位可保留）：
                </p>
              </div>
            </div>

            <div className="space-y-3">
              {initIssue.mismatches.map((m) => (
                <div
                  key={m.sheetName}
                  className="rounded-lg border border-slate-200 bg-slate-50 p-4 space-y-2"
                >
                  <div className="num text-sm font-bold text-slate-900">
                    工作表：{m.sheetName}
                  </div>
                  <div className="w-full max-w-full overflow-hidden">
                    <table className="w-full table-fixed text-xs text-left">
                      <thead>
                        <tr className="text-slate-500 border-b border-slate-200">
                          <th className="w-14 py-1.5 pr-2">欄號</th>
                          <th className="py-1.5 pr-2">預期標題</th>
                          <th className="py-1.5">目前試算表標題</th>
                        </tr>
                      </thead>
                      <tbody className="num divide-y divide-slate-200/70">
                        {m.diffs.map((d) => (
                          <tr key={d.colIndex}>
                            <td className="py-1.5 pr-2 font-semibold text-slate-700">
                              {d.colLetter}1
                            </td>
                            <td className="py-1.5 pr-2 text-emerald-800 font-semibold break-words">
                              {d.expected}
                            </td>
                            <td className="py-1.5 text-red-700 font-semibold break-words">
                              {d.actual}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => void syncFromSpreadsheet()}
                className="min-h-[44px] px-4 rounded-lg bg-slate-900 text-white text-sm font-semibold hover:bg-slate-800"
              >
                已修正，重新檢查
              </button>
              <button
                type="button"
                onClick={() => setSettingsOpen(true)}
                className="min-h-[44px] px-4 rounded-lg border border-slate-300 bg-white text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                更換試算表設定
              </button>
            </div>
          </div>
        ) : initIssue && initIssue.status === 'upgrade_blocked' ? (
          /* Legacy 9-col Daily_Log Upgrade Blocked (J:K has content) */
          <div className="max-w-xl mx-auto mt-6 rounded-xl border border-amber-200 bg-white p-6 space-y-4">
            <div className="flex items-start gap-3">
              <div className="h-10 w-10 rounded-lg bg-amber-50 text-amber-700 flex items-center justify-center shrink-0">
                <AlertTriangle className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  無法自動升級舊版 Daily_Log（J:K 欄已有內容）
                </h2>
                <p className="mt-1 text-sm text-slate-600 leading-relaxed">
                  系統偵測到您的 Daily_Log 為舊版 9 欄結構，需要於 J:K 欄新增 preset_id 與 multiplier；但目前 J:K 欄已有自訂內容。為避免覆寫您的資料，請先在 Google 試算表中將 J:K 欄的自訂欄位右移至 L 欄以後，再重新檢查。
                </p>
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 text-xs space-y-1 max-h-48 overflow-y-auto num">
              <div className="font-semibold text-slate-700 mb-1">
                偵測到非空白儲存格（顯示前 20 筆）：
              </div>
              {initIssue.blockInfo.occupiedCells.slice(0, 20).map((c, i) => (
                <div key={i} className="text-slate-700">
                  {c.cell}：{c.value}
                </div>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() => void syncFromSpreadsheet()}
                className="min-h-[44px] px-4 rounded-lg bg-slate-900 text-white text-sm font-semibold hover:bg-slate-800"
              >
                已右移欄位，重新檢查
              </button>
              <button
                type="button"
                onClick={() => setSettingsOpen(true)}
                className="min-h-[44px] px-4 rounded-lg border border-slate-300 bg-white text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                更換試算表設定
              </button>
            </div>
          </div>
        ) : initIssue && initIssue.status === 'needs_upgrade' ? (
          /* Legacy 9-col Daily_Log Ready to Upgrade */
          <div className="max-w-xl mx-auto mt-6 rounded-xl border border-slate-200 bg-white p-6 space-y-4">
            <h2 className="text-base font-bold text-slate-900">
              偵測到舊版 9 欄 Daily_Log — 可安全升級至 11 欄
            </h2>
            <p className="text-sm text-slate-600 leading-relaxed">
              已確認 Daily_Log 的 J:K 欄皆為空白。升級後會在 J1:K1 補上{' '}
              <span className="num font-semibold text-slate-900">
                preset_id
              </span>{' '}
              與{' '}
              <span className="num font-semibold text-slate-900">
                multiplier
              </span>{' '}
              標題，並僅針對既有的{' '}
              <span className="num font-semibold text-slate-900">
                {initIssue.dataRowCount}
              </span>{' '}
              筆有資料列補填 multiplier = 1（空白列不會被填入）。
            </p>
            <div className="flex flex-wrap items-center gap-2.5 pt-2">
              <button
                type="button"
                onClick={handleConfirmLegacyUpgrade}
                className="min-h-[44px] px-5 rounded-lg bg-slate-900 text-white text-sm font-semibold hover:bg-slate-800"
              >
                檢視並執行升級
              </button>
              <button
                type="button"
                onClick={() => setSettingsOpen(true)}
                className="min-h-[44px] px-4 rounded-lg border border-slate-300 bg-white text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                更換試算表
              </button>
            </div>
          </div>
        ) : (
          /* Main Workspace */
          <div className="space-y-4">
            {/* Load-time Data Consistency Warnings */}
            {data.invalidDateRows.length > 0 && (
              <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-950 space-y-1">
                <div className="flex items-center gap-2 font-semibold">
                  <AlertTriangle className="h-4 w-4 text-amber-700 shrink-0" />
                  發現 {data.invalidDateRows.length} 筆日期格式異常資料（非 YYYY-MM-DD），已自動排除於所有計算之外
                </div>
                <div className="num text-amber-900 flex flex-wrap gap-x-4 gap-y-1">
                  {data.invalidDateRows.slice(0, 6).map((w, i) => (
                    <span key={i}>
                      {w.sheetName} 第 {w.rowNumber} 列（{w.identifier}：「{w.rawDate}」）
                    </span>
                  ))}
                  {data.invalidDateRows.length > 6 && (
                    <span>…等共 {data.invalidDateRows.length} 筆</span>
                  )}
                </div>
              </div>
            )}


            {/* Loading Skeleton on First Load */}
            {isLoading && !hasLoadedOnce ? (
              <div className="grid grid-cols-1 md:grid-cols-12 gap-6 animate-pulse">
                <div className="md:col-span-5 space-y-3">
                  <div className="h-24 rounded-xl bg-slate-200/70" />
                  <div className="h-28 rounded-xl bg-slate-200/70" />
                  <div className="h-28 rounded-xl bg-slate-200/70" />
                </div>
                <div className="md:col-span-7 space-y-4">
                  <div className="h-64 rounded-xl bg-slate-200/70" />
                  <div className="h-48 rounded-xl bg-slate-200/70" />
                </div>
              </div>
            ) : activeTab === 'daily' ? (
              /* DAILY TRACKING VIEW: Desktop 2-Column (Left Sticky Targets / Right: DailyLogList FIRST, QuickFoodPanel SECOND) */
              <div className="grid grid-cols-1 md:grid-cols-12 gap-5 md:gap-6 items-start max-w-full">
                {/* Left Column (~41.6% Desktop sticky; Top date navigator on Mobile) */}
                <aside className="md:col-span-5 md:sticky md:top-20 min-w-0 max-w-full space-y-4">
                  {/* Date Navigator Card */}
                  <div className="rounded-xl border border-slate-200 bg-white p-3.5 sm:p-4 space-y-3 max-w-full">
                    <div className="flex items-center justify-between gap-2 min-w-0">
                      <button
                        type="button"
                        onClick={() =>
                          setSelectedDate((d) => shiftDateStr(d, -1))
                        }
                        className="min-h-[44px] min-w-[44px] shrink-0 flex items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                        aria-label="前一天"
                      >
                        <ChevronLeft className="h-4 w-4" />
                      </button>

                      <div className="flex-1 min-w-0 flex flex-wrap items-center justify-center gap-1.5 sm:gap-2">
                        <div className="relative flex items-center min-w-0 max-w-full">
                          <Calendar className="h-4 w-4 text-slate-400 absolute left-3 pointer-events-none" />
                          <input
                            type="date"
                            value={selectedDate}
                            onChange={(e) => {
                              if (e.target.value) setSelectedDate(e.target.value);
                            }}
                            aria-label="選擇日期"
                            className="num min-h-[44px] w-full max-w-full min-w-0 rounded-lg border border-slate-200 bg-slate-50/70 pl-9 pr-2.5 text-sm font-semibold text-slate-900 focus:bg-white focus:border-slate-900 focus:outline-none"
                          />
                        </div>
                        <span className="text-xs font-medium text-slate-500 whitespace-nowrap shrink-0">
                          {formatWeekdayZh(selectedDate)}
                        </span>
                      </div>

                      <button
                        type="button"
                        onClick={() =>
                          setSelectedDate((d) => shiftDateStr(d, 1))
                        }
                        className="min-h-[44px] min-w-[44px] shrink-0 flex items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                        aria-label="後一天"
                      >
                        <ChevronRight className="h-4 w-4" />
                      </button>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs min-w-0">
                      <div className="text-slate-600 min-w-0 flex-1 break-words flex flex-wrap items-center gap-x-1.5 gap-y-1">
                        {activePlan ? (
                          <>
                            <span>
                              計畫：
                              <strong className="text-slate-900 break-words">
                                {activePlan.phase_name}
                              </strong>
                              <span className="num text-slate-400 ml-1.5 whitespace-nowrap">
                                ({activePlan.start_date} ～ {activePlan.end_date})
                              </span>
                            </span>
                            {submittingKey === `daily_plan_${selectedDate}` ? (
                              <span className="text-[11px] font-medium text-slate-500 bg-slate-100 px-1.5 py-0.5 rounded whitespace-nowrap">
                                同步記憶中...
                              </span>
                            ) : pendingMarkers.planDates.has(selectedDate) ? (
                              <span className="text-[11px] font-semibold text-amber-800 bg-amber-100 px-1.5 py-0.5 rounded whitespace-nowrap">
                                待重新授權同步
                              </span>
                            ) : selectedDaySummary?.plan_id ===
                              activePlan.plan_id ? (
                              <span className="text-[11px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 rounded whitespace-nowrap">
                                已記憶
                              </span>
                            ) : null}
                          </>
                        ) : needsPlanSelection ? (
                          <span className="font-semibold text-amber-800">
                            此日有 {matchingPlans.length} 個重疊計畫，請選擇執行目標
                          </span>
                        ) : selectedDaySummary?.plan_name ? (
                          <span className="text-slate-700">
                            歷史紀錄計畫：
                            <strong className="text-slate-900">
                              {selectedDaySummary.plan_name}
                            </strong>
                            <span className="text-slate-400 ml-1">
                              （原計畫已移除）
                            </span>
                          </span>
                        ) : (
                          <span className="text-slate-500">
                            此日期無適用計畫
                          </span>
                        )}
                      </div>
                      {selectedDate !== todayStr && (
                        <button
                          type="button"
                          onClick={() => setSelectedDate(todayStr)}
                          className="min-h-[34px] px-2.5 rounded-md border border-slate-200 bg-slate-50 text-slate-800 font-semibold hover:bg-slate-100 whitespace-nowrap shrink-0"
                        >
                          回到今日
                        </button>
                      )}
                    </div>

                    {/* Mobile inline overlapping-plan target selector */}
                    {matchingPlans.length > 1 && (
                      <div
                        className={`md:hidden rounded-lg border p-2.5 space-y-2 ${
                          needsPlanSelection
                            ? 'border-amber-300 bg-amber-50'
                            : 'border-slate-200 bg-slate-50'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                          <span
                            className={`font-semibold ${
                              needsPlanSelection
                                ? 'text-amber-950'
                                : 'text-slate-700'
                            }`}
                          >
                            {needsPlanSelection
                              ? '請選擇今日執行的計畫目標'
                              : '切換今日執行計畫'}
                          </span>
                          <span className="num text-[11px] text-slate-500">
                            共 {matchingPlans.length} 個重疊
                          </span>
                        </div>
                        <div className="grid grid-cols-1 gap-1.5">
                          {matchingPlans.map((p) => {
                            const selected = activePlan?.plan_id === p.plan_id;
                            return (
                              <button
                                key={p.plan_id}
                                type="button"
                                onClick={() => handleSelectPlanForDate(p.plan_id)}
                                className={`min-h-[44px] w-full rounded-lg border px-3 py-2 text-left transition-colors ${
                                  selected
                                    ? 'border-slate-900 bg-slate-900 text-white'
                                    : 'border-slate-200 bg-white text-slate-800 hover:bg-slate-100'
                                }`}
                              >
                                <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-xs font-semibold">
                                  <span className="break-words min-w-0">
                                    {p.phase_name}
                                  </span>
                                  <span
                                    className={`num shrink-0 ${
                                      selected ? 'text-slate-200' : 'text-slate-500'
                                    }`}
                                  >
                                    {formatNum(p.kcal_min)}–{formatNum(p.kcal_max)} kcal
                                  </span>
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Desktop Morning Weight Card */}
                  <div className="hidden md:block rounded-xl border border-slate-200 bg-white p-4 space-y-2.5 max-w-full">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <span className="text-sm font-semibold text-slate-900">
                        晨間體重
                      </span>
                      <div className="num text-xs text-slate-500 flex flex-wrap items-center gap-2">
                        {activePlan?.target_weight != null && (
                          <span>
                            目標 {activePlan.target_weight.toFixed(1)} kg
                          </span>
                        )}
                        {activePlan?.target_weight != null &&
                          savedMorningWeight !== null && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-semibold text-slate-800">
                                差距{' '}
                                {savedMorningWeight - activePlan.target_weight >=
                                0
                                  ? '+'
                                  : ''}
                                {round1(
                                  savedMorningWeight - activePlan.target_weight
                                ).toFixed(1)}{' '}
                                kg
                              </span>
                            </>
                          )}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 min-w-0">
                      <input
                        type="number"
                        inputMode="decimal"
                        step="0.1"
                        min="20"
                        max="300"
                        value={weightInput}
                        onChange={(e) => setWeightInput(e.target.value)}
                        placeholder="輸入體重 (20–300 kg)"
                        className="num flex-1 min-w-0 min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={handleSaveWeight}
                        disabled={submittingKey !== null}
                        className="min-h-[44px] px-4 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 disabled:opacity-40 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                      >
                        <Save className="h-3.5 w-3.5" />
                        {submittingKey === `weight_${selectedDate}`
                          ? '儲存中'
                          : '儲存體重'}
                      </button>
                    </div>

                    {pendingMarkers.weightDates.has(selectedDate) && (
                      <p className="text-xs font-semibold text-amber-800">
                        待重新授權同步（未寫入 Sheets）
                      </p>
                    )}
                  </div>

                  {/* Desktop 4 Macro Progress Cards */}
                  <div className="hidden md:block min-w-0 max-w-full">
                    <MacroProgressCards
                      totals={selectedDayTotals}
                      plan={activePlan}
                      matchingPlans={matchingPlans}
                      needsPlanSelection={needsPlanSelection}
                      onSelectPlan={handleSelectPlanForDate}
                    />
                  </div>
                </aside>

                {/* Right Column (~58.3% Desktop): Daily Log List FIRST, Quick Food / Manual Input SECOND */}
                <div className="md:col-span-7 min-w-0 max-w-full space-y-5">
                  <DailyLogList
                    logs={selectedDayLogs}
                    selectedDate={selectedDate}
                    pendingRecordIds={pendingMarkers.recordIds}
                    submittingKey={submittingKey}
                    onRequestEdit={handleRequestEditLog}
                    onRequestDelete={handleRequestDeleteLog}
                  />

                  <QuickFoodPanel
                    presets={data.presets}
                    menuEvaluations={menuEvaluations}
                    pendingPresetIds={pendingMarkers.presetIds}
                    submittingKey={submittingKey}
                    onAddFromPreset={handleAddFromPreset}
                    onAddManual={handleAddManual}
                    onSyncStaleMenu={handleSyncStaleMenu}
                    onGoToPresets={() => setActiveTab('presets')}
                  />
                </div>
              </div>
            ) : activeTab === 'presets' ? (
              <FoodPresetsView
                presets={data.presets}
                menuEvaluations={menuEvaluations}
                pendingPresetIds={pendingMarkers.presetIds}
                submittingKey={submittingKey}
                onSaveNew={handleSaveNewPreset}
                onEditPreset={(preset) =>
                  setPresetModalState({
                    open: true,
                    editing: preset,
                    initialType: preset.type,
                  })
                }
                onDeletePreset={handleRequestDeletePreset}
                onSyncStaleMenu={handleSyncStaleMenu}
              />
            ) : activeTab === 'trends' ? (
              <TrendsView
                logs={data.logs}
                summaries={data.summaries}
                plans={data.plans}
                selectedPlanByDate={effectiveSelectedPlanByDate}
              />
            ) : (
              <PlansView
                plans={data.plans}
                planOverlaps={planOverlaps}
                pendingPlanIds={pendingMarkers.planIds}
                submittingKey={submittingKey}
                onAddPlan={handleAddPlan}
                onRequestEditPlan={handleRequestEditPlan}
                onRequestDeletePlan={handleRequestDeletePlan}
              />
            )}
          </div>
        )}
      </main>

      {/* Quiet Footer */}
      {!needsAuth && spreadsheetTitle && (
        <footer className="border-t border-slate-200 bg-white mt-8">
          <div className="max-w-7xl mx-auto px-4 md:px-6 py-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
            <span className="truncate">
              資料庫：{spreadsheetTitle}
            </span>
            <span className="num">時區：Asia/Taipei</span>
          </div>
        </footer>
      )}

      {/* Modals */}
      <SettingsModal
        open={settingsOpen}
        currentSpreadsheetId={spreadsheetId}
        pendingQueueCount={pendingQueue.length}
        onClose={() => setSettingsOpen(false)}
        onSaveSpreadsheetId={(newId) => {
          setSpreadsheetId(newId);
          setHasLoadedOnce(false);
          setData(EMPTY_DATA);
          if (getAccessToken()) {
            void syncFromSpreadsheet(undefined, newId);
          }
        }}
        onDiscardPendingQueue={() => {
          setPendingQueue([]);
          pushToast('info', '已捨棄待同步佇列，現在可變更 Spreadsheet ID。');
        }}
      />

      <PresetManagerModal
        open={presetModalState.open}
        editingPreset={presetModalState.editing}
        initialType={presetModalState.initialType}
        allPresets={data.presets}
        onClose={() =>
          setPresetModalState({
            open: false,
            editing: null,
            initialType: 'single',
          })
        }
        onSaveNew={handleSaveNewPreset}
        onSaveEdit={handleRequestEditPreset}
      />

      <ConfirmModal
        open={confirmDialog !== null}
        title={confirmDialog?.title ?? ''}
        description={confirmDialog?.description ?? ''}
        details={confirmDialog?.details}
        confirmLabel={confirmDialog?.confirmLabel}
        tone={confirmDialog?.tone}
        busy={submittingKey !== null}
        onConfirm={() => void confirmDialog?.onConfirm()}
        onCancel={() => {
          if (confirmDialog?.onCancel) {
            confirmDialog.onCancel();
          } else {
            setConfirmDialog(null);
          }
        }}
      />

      <ConflictModal
        conflict={conflictState}
        busy={submittingKey !== null || isReplayingQueue}
        onForceOverwrite={() => void handleConflictForceOverwrite()}
        onDiscardAndReload={() => void handleConflictDiscardAndReload()}
      />

      {/* Toast Stack */}
      <div
        className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 max-w-sm w-[calc(100vw-2rem)] pointer-events-none"
        aria-live="polite"
      >
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`pointer-events-auto rounded-lg border px-3.5 py-2.5 shadow-lg text-xs font-medium flex items-start justify-between gap-2.5 ${
              t.type === 'success'
                ? 'bg-slate-900 text-white border-slate-800'
                : t.type === 'error'
                ? 'bg-red-700 text-white border-red-800'
                : t.type === 'warning'
                ? 'bg-amber-50 text-amber-950 border-amber-300'
                : 'bg-white text-slate-800 border-slate-200'
            }`}
          >
            <div className="flex items-start gap-2 leading-relaxed">
              {t.type === 'success' && (
                <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5 text-emerald-400" />
              )}
              {(t.type === 'error' || t.type === 'warning') && (
                <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
              )}
              <span>{t.text}</span>
            </div>
            <button
              type="button"
              onClick={() =>
                setToasts((prev) => prev.filter((item) => item.id !== t.id))
              }
              className="opacity-70 hover:opacity-100 shrink-0"
              aria-label="關閉通知"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
