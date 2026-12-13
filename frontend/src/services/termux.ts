import { NativeModules, Platform } from 'react-native';
import { t } from '@/i18n';

export const TERMUX_SERVER_URL = 'http://127.0.0.1:4000';
let pending: Promise<void> | null = null;

async function healthy(): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 1500);
  try {
    const response = await fetch(`${TERMUX_SERVER_URL}/health`, { signal: controller.signal });
    return response.ok && (await response.json()).status === 'ok';
  } catch { return false; } finally { clearTimeout(timer); }
}

export function ensureTermuxServer(): Promise<void> {
  if (pending) return pending;
  pending = (async () => {
    if (await healthy()) return;
    if (Platform.OS !== 'android' || !NativeModules.LifyTermux) throw new Error(t('termux.nativeUnavailable'));
    try { await NativeModules.LifyTermux.start(); }
    catch (error) {
      if ((error as { code?: string })?.code === 'PERMISSION') throw new Error(t('termux.permission'));
      throw new Error(t('termux.unavailable'));
    }
    for (let attempt = 0; attempt < 20; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 500));
      if (await healthy()) return;
    }
    throw new Error(t('termux.timeout'));
  })().finally(() => { pending = null; });
  return pending;
}
