import { test } from 'node:test';
import assert from 'node:assert/strict';
import { highResolutionImageUrl } from '../../src/utils/track';

test('requests higher resolution for Google artwork without changing unrelated URLs', () => {
  assert.equal(highResolutionImageUrl('https://lh3.googleusercontent.com/image=w60-h60-l90-rj'), 'https://lh3.googleusercontent.com/image=w1024-h1024-l90-rj');
  assert.equal(highResolutionImageUrl('https://lh3.googleusercontent.com/image=s88-c'), 'https://lh3.googleusercontent.com/image=s1024-c');
  assert.equal(highResolutionImageUrl('https://example.com/image=w60-h60'), 'https://example.com/image=w60-h60');
});
