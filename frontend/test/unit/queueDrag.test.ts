import { test } from 'node:test';
import assert from 'node:assert/strict';
import { queueAutoScrollSpeed, queueDragCenter, queueDropIndex } from '../../src/components/overlay/queueDrag';

test('drop targets follow measured rows across the recommendations heading', () => {
  const centers = [28, 84, 174, 230];
  assert.equal(queueDropIndex(centers, 1, 150), 1);
  assert.equal(queueDropIndex(centers, 1, 180), 2);
  assert.equal(queueDropIndex(centers, 2, 78), 1);
});

test('a stationary touch reaches new drop targets as the list auto-scrolls', () => {
  const centers = [28, 84, 140, 196, 252, 308];
  const centerBeforeScroll = queueDragCenter(140, 40, 0, 180);
  const centerAfterScroll = queueDragCenter(140, 40, 130, 180);
  assert.equal(queueDropIndex(centers, 2, centerBeforeScroll), 2);
  assert.equal(queueDropIndex(centers, 2, centerAfterScroll), 5);
  assert.equal(queueDragCenter(140, 400, 130, 180), centerAfterScroll);
});

test('edge scrolling changes direction and speeds up toward the edges', () => {
  assert.equal(queueAutoScrollSpeed(150, 300), 0);
  assert.ok(queueAutoScrollSpeed(10, 300) < queueAutoScrollSpeed(40, 300));
  assert.ok(queueAutoScrollSpeed(290, 300) > queueAutoScrollSpeed(260, 300));
  assert.equal(queueAutoScrollSpeed(0, 0), 0);
});
