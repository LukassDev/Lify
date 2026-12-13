import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isYoutubeThumbnailPlaceholder } from '../../src/services/artworkValidation';

test('rejects YouTube high-resolution placeholders and previously saved copies', () => {
  const original = 'https://i.ytimg.com/vi/abcdefghijk/hqdefault.jpg';
  assert.equal(isYoutubeThumbnailPlaceholder(original, 'https://i.ytimg.com/vi/abcdefghijk/maxresdefault.jpg', 120, 90), true);
  assert.equal(isYoutubeThumbnailPlaceholder(original, 'blob:stored', 120, 90), true);
  assert.equal(isYoutubeThumbnailPlaceholder(original, 'https://i.ytimg.com/vi/abcdefghijk/hqdefault.jpg', 480, 360), false);
  assert.equal(isYoutubeThumbnailPlaceholder('https://example.com/image.jpg', 'blob:stored', 120, 90), false);
  assert.equal(isYoutubeThumbnailPlaceholder('https://i.ytimg.com/vi/abcdefghijk/default.jpg', 'blob:stored', 120, 90), false);
});

test('only upgrades a cached cover when the replacement is larger and valid', async () => {
  const { shouldUpgradeArtwork } = await import('../../src/services/artworkValidation');
  const url = 'https://i.ytimg.com/vi/abcdefghijk/hqdefault.jpg';
  assert.equal(shouldUpgradeArtwork(url, url, 480, 360, 120, 90), true);
  assert.equal(shouldUpgradeArtwork(url, url, 120, 90, 60, 60), false);
  assert.equal(shouldUpgradeArtwork(url, url, 320, 180, 480, 360), false);
});
