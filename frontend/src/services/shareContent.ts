import { Platform, Share } from 'react-native';
import { t } from '@/i18n';

export async function shareContent(title: string, text: string, url?: string): Promise<'shared' | 'copied' | 'cancelled'> {
  if (Platform.OS === 'web') {
    if (typeof navigator.share === 'function') {
      try {
        await navigator.share({ title, text, ...(url ? { url } : {}) });
        return 'shared';
      } catch (error) {
        if (error instanceof Error && error.name === 'AbortError') return 'cancelled';
      }
    }
    const value = url ?? text;
    if (navigator.clipboard?.writeText) {
      try { await navigator.clipboard.writeText(value); return 'copied'; } catch { /* Try the browser's legacy clipboard. */ }
    }
    if (typeof document !== 'undefined') {
      const field = document.createElement('textarea');
      field.value = value;
      field.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
      document.body.appendChild(field);
      field.focus(); field.select();
      try { if (document.execCommand('copy')) return 'copied'; } finally { field.remove(); }
    }
    throw new Error(t('actions.shareUnavailable'));
  }
  const result = await Share.share({ title, message: url ? `${text}\n${url}` : text, ...(url ? { url } : {}) });
  return result.action === Share.dismissedAction ? 'cancelled' : 'shared';
}
