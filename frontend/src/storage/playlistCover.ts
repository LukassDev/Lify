import { File } from 'expo-file-system';
import * as DocumentPicker from 'expo-document-picker';
import { t } from '@/i18n';

export async function pickPlaylistCover(): Promise<string | null> {
  const result = await DocumentPicker.getDocumentAsync({
    type: 'image/*',
    copyToCacheDirectory: true,
    multiple: false,
  });
  if (result.canceled) return null;
  const asset = result.assets[0];
  if (!asset) throw new Error(t('playlist.coverPickFailed'));
  const file = new File(asset.uri);
  if (file.size > 600 * 1024) throw new Error(t('playlist.coverTooLarge'));
  const mime = asset.mimeType ?? 'image/jpeg';
  if (!/^image\/(jpeg|png|webp|gif)$/.test(mime)) throw new Error(t('playlist.coverPickFailed'));
  return `data:${mime};base64,${await file.base64()}`;
}
