// OneSignal Web SDK v16, loaded from CDN only when VITE_ONESIGNAL_APP_ID is set.
type OneSignalSdk = {
  init: (opts: { appId: string; allowLocalhostAsSecureOrigin?: boolean }) => Promise<void>;
  login: (externalId: string) => Promise<void>;
  logout: () => Promise<void>;
  Notifications: {
    isPushSupported: () => boolean;
    requestPermission: () => Promise<void>;
    permission: boolean;
  };
};

declare global {
  interface Window {
    OneSignalDeferred?: Array<(sdk: OneSignalSdk) => void | Promise<void>>;
  }
}

const APP_ID = (import.meta.env.VITE_ONESIGNAL_APP_ID ?? '').trim();
const SDK_LOAD_TIMEOUT_MS = 8000;
let sdkReady: Promise<OneSignalSdk | null> | null = null;

export function isOneSignalEnabled(): boolean {
  return APP_ID.length > 0;
}

// Resolves null if the CDN script is blocked (ad blocker, offline) so callers never hang.
export function initOneSignal(): void {
  if (!isOneSignalEnabled() || sdkReady) return;
  const script = document.createElement('script');
  script.src = 'https://cdn.onesignal.com/sdks/web/v16/OneSignalSDK.page.js';
  script.defer = true;
  document.head.appendChild(script);
  sdkReady = new Promise((resolve) => {
    const timer = window.setTimeout(() => resolve(null), SDK_LOAD_TIMEOUT_MS);
    window.OneSignalDeferred = window.OneSignalDeferred || [];
    window.OneSignalDeferred.push(async (sdk) => {
      try {
        await sdk.init({ appId: APP_ID, allowLocalhostAsSecureOrigin: true });
        resolve(sdk);
      } catch {
        resolve(null);
      } finally {
        window.clearTimeout(timer);
      }
    });
  });
}

async function withSdk<T>(fn: (sdk: OneSignalSdk) => Promise<T> | T, fallback: T): Promise<T> {
  if (!isOneSignalEnabled()) return fallback;
  initOneSignal();
  const sdk = await sdkReady;
  if (!sdk) return fallback;
  try {
    return await fn(sdk);
  } catch {
    return fallback;
  }
}

export function oneSignalLogin(userId: string): void {
  void withSdk((sdk) => sdk.login(userId), undefined);
}

export function oneSignalLogout(): void {
  void withSdk((sdk) => sdk.logout(), undefined);
}

export function isPushSupported(): Promise<boolean> {
  return withSdk((sdk) => sdk.Notifications.isPushSupported(), false);
}

export async function requestPushPermission(): Promise<boolean> {
  return withSdk(async (sdk) => {
    await sdk.Notifications.requestPermission();
    return sdk.Notifications.permission;
  }, false);
}
