import { initializeApp, getApps } from 'firebase/app';
import {
  browserLocalPersistence,
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  setPersistence,
  signInWithPopup,
  type User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';
import { SHEETS_SCOPE } from '../types';

const app = getApps().length > 0 ? getApps()[0] : initializeApp(firebaseConfig);
const auth = getAuth(app);

// Prefer localStorage persistence for better resilience across mobile/Safari contexts.
void setPersistence(auth, browserLocalPersistence).catch(() => {
  // Ignore if browser blocks localStorage (e.g. strict private browsing)
});

const provider = new GoogleAuthProvider();
provider.addScope(SHEETS_SCOPE);

// Access token is strictly stored in memory only (never in localStorage/sessionStorage).
let cachedAccessToken: string | null = null;
let isSigningIn = false;

export function isIOSStandalonePWA(): boolean {
  if (typeof window === 'undefined') return false;
  const ua = window.navigator.userAgent.toLowerCase();
  const isIOS =
    /iphone|ipad|ipod/.test(ua) ||
    (ua.includes('macintosh') && navigator.maxTouchPoints > 1);
  const isStandalone =
    window.matchMedia('(display-mode: standalone)').matches ||
    (window.navigator as unknown as { standalone?: boolean }).standalone === true;
  return isIOS && isStandalone;
}

export const initAuth = (
  onAuthSuccess?: (user: User, token: string) => void,
  onAuthFailure?: (user: User | null) => void
) => {
  return onAuthStateChanged(auth, (user: User | null) => {
    if (user) {
      if (cachedAccessToken) {
        onAuthSuccess?.(user, cachedAccessToken);
      } else if (!isSigningIn) {
        cachedAccessToken = null;
        onAuthFailure?.(user);
      }
    } else {
      cachedAccessToken = null;
      onAuthFailure?.(null);
    }
  });
};

export const googleSignIn = async (): Promise<{
  user: User;
  accessToken: string;
}> => {
  try {
    isSigningIn = true;
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('無法取得 Google Sheets 存取權杖，請重新授權。');
    }
    cachedAccessToken = credential.accessToken;
    return { user: result.user, accessToken: cachedAccessToken };
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    if (
      rawMsg.includes('missing initial state') ||
      rawMsg.includes('sessionStorage')
    ) {
      throw new Error(
        '瀏覽器封鎖了跨網域登入狀態（sessionStorage）。請改用 Safari 或 Chrome 正常分頁開啟（避免無痕模式、LINE/IG 內建瀏覽器，或刪除舊的 iPhone 全螢幕捷徑後重新加入主畫面）。'
      );
    }
    if (rawMsg.includes('auth/popup-blocked')) {
      throw new Error('登入視窗被瀏覽器封鎖，請允許彈出式視窗後再試一次。');
    }
    if (rawMsg.includes('auth/popup-closed-by-user')) {
      throw new Error('已取消 Google 登入。');
    }
    throw err;
  } finally {
    isSigningIn = false;
  }
};

export const getAccessToken = (): string | null => cachedAccessToken;

export const clearAccessToken = (): void => {
  cachedAccessToken = null;
};

export const logout = async (): Promise<void> => {
  cachedAccessToken = null;
  await auth.signOut();
};
