import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { PlaybackHistoryTracker } from '../../src/services/audio/playbackHistory';
import { listeningDuration, loadListeningStats, periodBounds } from '../../src/features/stats/stats';
import { clearHistory } from '../../src/database/repositories/history';
import { runMigrations, type MigrationDb } from '../../src/database/migrate';
import { migrations } from '../../src/database/migrations';
import { copyAllData } from '../../src/storage/backups/copyData';
import type { Db, SqlValue } from '../../src/database/types';
import type { Track } from '../../src/types';

function adapter(raw: DatabaseSync): Db & MigrationDb {
  return {
    async getFirstAsync<T>(sql: string, ...args: SqlValue[]) { return (raw.prepare(sql).get(...args) as T | undefined) ?? null; },
    async getAllAsync<T>(sql: string, ...args: SqlValue[]) { return raw.prepare(sql).all(...args) as T[]; },
    async runAsync(sql: string, ...args: SqlValue[]) {
      const result = raw.prepare(sql).run(...args);
      return { lastInsertRowId: Number(result.lastInsertRowid), changes: Number(result.changes) };
    },
    async execAsync(sql: string) { raw.exec(sql); },
    isInTransactionSync() { return raw.isTransaction; },
    async withTransactionAsync(action: () => Promise<void>) {
      raw.exec('BEGIN');
      try { await action(); raw.exec('COMMIT'); } catch (error) { raw.exec('ROLLBACK'); throw error; }
    },
  };
}
const track: Track = { id: 'song', source: 'youtube', sourceId: 'abcdefghijk', title: 'Song', artist: 'Artist', album: 'Album', durationSec: 20, artworkUrl: '' };

test('playback time excludes pauses and seeks and continues after the play is counted', () => {
  const originalNow = Date.now;
  let now = 100000;
  Date.now = () => now;
  const chunks: number[] = [];
  let plays = 0;
  try {
    const tracker = new PlaybackHistoryTracker(track, () => { plays++; }, 0, (_track, seconds) => chunks.push(seconds));
    tracker.setPlaying(true);
    now += 10000; tracker.update(10, 20);
    now += 5000; tracker.update(15, 20);
    tracker.setPlaying(false);
    now += 10000; tracker.seek(1); tracker.setPlaying(true);
    now += 3000; tracker.update(4, 20); tracker.setPlaying(false);
    assert.equal(plays, 1);
    assert.equal(chunks.reduce((sum, value) => sum + value, 0), 18);
  } finally { Date.now = originalNow; }
});

test('a play is counted at 30 seconds even when duration is unknown', () => {
  const originalNow = Date.now;
  let now = 100000;
  Date.now = () => now;
  let plays = 0;
  try {
    const tracker = new PlaybackHistoryTracker({ ...track, durationSec: null }, () => { plays++; });
    tracker.setPlaying(true);
    now += 29000; tracker.update(29, 0);
    assert.equal(plays, 0);
    now += 1000; tracker.update(30, 0);
    assert.equal(plays, 1);
    now += 10000; tracker.update(40, 0);
    assert.equal(plays, 1);
  } finally { Date.now = originalNow; }
});

test('clearing recent history preserves listening statistics', async () => {
  const raw = new DatabaseSync(':memory:');
  const db = adapter(raw);
  try {
    await runMigrations(db);
    await db.runAsync('INSERT INTO tracks (id,source,source_id,title,artist,album,duration_sec,artwork_url) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      track.id, track.source, track.sourceId, track.title, track.artist, track.album, track.durationSec, track.artworkUrl);
    await db.runAsync('INSERT INTO history(track_id, played_at) VALUES (?, ?)', track.id, 60000);
    await db.runAsync('INSERT INTO listening_events(track_id, occurred_at, seconds, plays) VALUES (?, ?, ?, ?)', track.id, 60000, 30, 1);
    await clearHistory(db);
    assert.equal((await loadListeningStats(db, 0, 120000)).plays, 1);
    assert.equal((await db.getAllAsync('SELECT * FROM history')).length, 0);
  } finally { raw.close(); }
});

test('duplicate IDs for the same source are combined without merging different videos', async () => {
  const raw = new DatabaseSync(':memory:');
  const db = adapter(raw);
  try {
    await runMigrations(db);
    for (const [id, sourceId] of [['one', 'same'], ['two', 'same'], ['three', 'other']]) {
      await db.runAsync('INSERT INTO tracks (id,source,source_id,title,artist,album,duration_sec,artwork_url) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        id, 'youtube', sourceId, 'Song', 'Artist', 'Album', 100, '');
      await db.runAsync('INSERT INTO listening_events(track_id, occurred_at, seconds, plays) VALUES (?, ?, ?, ?)', id, 60000, 30, 1);
    }
    const stats = await loadListeningStats(db, 0, 120000);
    assert.equal(stats.tracks.length, 2);
    assert.equal(stats.tracks[0].plays, 2);
    assert.equal(stats.plays, 3);
    assert.equal(stats.seconds, 90);
  } finally { raw.close(); }
});

test('verified recording IDs merge sources and stale identities do not', async () => {
  const raw = new DatabaseSync(':memory:');
  const db = adapter(raw);
  try {
    await runMigrations(db);
    for (const [id, source, sourceId] of [['one', 'youtube', 'abc'], ['two', 'local', 'file'], ['three', 'youtube', 'def']]) {
      await db.runAsync('INSERT INTO tracks (id,source,source_id,title,artist,album,duration_sec,artwork_url) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        id, source, sourceId, 'Song', 'Artist', 'Album', 100, '');
      await db.runAsync('INSERT INTO listening_events(track_id, occurred_at, seconds, plays) VALUES (?, ?, ?, ?)', id, 60000, 30, 1);
      await db.runAsync('INSERT INTO recording_identities(track_id, provider, recording_id, title, artist, duration_sec) VALUES (?, ?, ?, ?, ?, ?)',
        id, 'itunes', '123', id === 'three' ? 'Old title' : 'Song', 'Artist', 100);
    }
    const stats = await loadListeningStats(db, 0, 120000);
    assert.equal(stats.tracks.length, 2);
    assert.equal(stats.tracks[0].plays, 2);
    assert.equal(stats.plays, 3);
  } finally { raw.close(); }
});

test('listening stats aggregate the selected period and survive backup copying', async () => {
  const sourceRaw = new DatabaseSync(':memory:'), targetRaw = new DatabaseSync(':memory:');
  const source = adapter(sourceRaw), target = adapter(targetRaw);
  try {
    await runMigrations(source); await runMigrations(target);
    await source.runAsync('INSERT INTO tracks (id,source,source_id,title,artist,album,duration_sec,artwork_url) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      track.id, track.source, track.sourceId, track.title, track.artist, track.album, track.durationSec, track.artworkUrl);
    await source.runAsync('INSERT INTO listening_events(track_id, occurred_at, seconds, plays) VALUES (?, ?, ?, ?)', track.id, 60000, 90, 2);
    await source.runAsync('INSERT INTO listening_events(track_id, occurred_at, seconds, plays) VALUES (?, ?, ?, ?)', track.id, 120000, 30, 1);
    const stats = await loadListeningStats(source, 0, 120000);
    assert.equal(stats.seconds, 90);
    assert.equal(stats.plays, 2);
    assert.equal(stats.artists[0].name, 'Artist');
    assert.equal(stats.albums[0].name, 'Album');
    await copyAllData(source, target);
    assert.equal((await loadListeningStats(target, 0, 180000)).seconds, 120);
    assert.equal((await loadListeningStats(target, 0, 180000)).plays, 3);
    assert.ok(periodBounds('week', new Date(2026, 11, 11)).start < periodBounds('week', new Date(2026, 11, 11)).end);
  } finally { sourceRaw.close(); targetRaw.close(); }
});

test('restoring an older backup preserves newer events without duplicating overlaps', async () => {
  const oldRaw = new DatabaseSync(':memory:'), currentRaw = new DatabaseSync(':memory:');
  const old = adapter(oldRaw), current = adapter(currentRaw);
  try {
    await runMigrations(old); await runMigrations(current);
    for (const db of [old, current]) {
      await db.runAsync('INSERT INTO tracks (id,source,source_id,title,artist,album,duration_sec,artwork_url) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        track.id, track.source, track.sourceId, track.title, track.artist, track.album, track.durationSec, track.artworkUrl);
    }
    await old.runAsync('INSERT INTO listening_events(track_id, occurred_at, seconds, plays) VALUES (?, ?, ?, ?)', track.id, 60000, 20, 1);
    await current.runAsync('INSERT INTO listening_events(track_id, occurred_at, seconds, plays) VALUES (?, ?, ?, ?)', track.id, 60000, 30, 1);
    await current.runAsync('INSERT INTO listening_events(track_id, occurred_at, seconds, plays) VALUES (?, ?, ?, ?)', track.id, 120000, 45, 1);
    await copyAllData(old, current);
    await copyAllData(old, current);
    const stats = await loadListeningStats(current, 0, 180000);
    assert.equal(stats.seconds, 75);
    assert.equal(stats.plays, 2);
  } finally { oldRaw.close(); currentRaw.close(); }
});

test('older listening statistics are cleared during the one-time reset', async () => {
  const raw = new DatabaseSync(':memory:');
  const db = adapter(raw);
  try {
    await runMigrations(db, migrations.filter((migration) => migration.version <= 9));
    await db.runAsync('INSERT INTO tracks (id,source,source_id,title,artist,album,duration_sec,artwork_url) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      track.id, track.source, track.sourceId, track.title, track.artist, track.album, track.durationSec, track.artworkUrl);
    await db.runAsync('INSERT INTO history(track_id, played_at) VALUES (?, ?)', track.id, 60000);
    await db.runAsync('INSERT INTO history(track_id, played_at) VALUES (?, ?)', track.id, 60001);
    await runMigrations(db);
    const stats = await loadListeningStats(db, 0, 120000);
    assert.equal(stats.plays, 0);
    assert.equal(stats.seconds, 0);
    assert.equal((await db.getAllAsync('SELECT * FROM history')).length, 2);
  } finally { raw.close(); }
});

test('statistics remain readable while an existing connection has the previous schema', async () => {
  const raw = new DatabaseSync(':memory:');
  const db = adapter(raw);
  try {
    await runMigrations(db, migrations.filter((migration) => migration.version <= 13));
    await db.runAsync('INSERT INTO tracks (id,source,source_id,title,artist,album,duration_sec,artwork_url) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      track.id, track.source, track.sourceId, track.title, track.artist, track.album, track.durationSec, track.artworkUrl);
    await db.runAsync('INSERT INTO listening_events(track_id, occurred_at, seconds, plays) VALUES (?, ?, ?, ?)', track.id, 60000, 30, 1);
    const stats = await loadListeningStats(db, 0, 120000);
    assert.equal(stats.seconds, 30);
    assert.equal(stats.plays, 1);
    await runMigrations(db, migrations.filter((migration) => migration.version <= 16));
    assert.equal((await loadListeningStats(db, 0, 120000)).plays, 1);
  } finally { raw.close(); }
});

test('repairs the original version 14 schema without losing listening events', async () => {
  const raw = new DatabaseSync(':memory:');
  const db = adapter(raw);
  try {
    await runMigrations(db, migrations.filter((migration) => migration.version <= 13));
    await db.runAsync('INSERT INTO tracks (id,source,source_id,title,artist,album,duration_sec,artwork_url) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      track.id, track.source, track.sourceId, track.title, track.artist, track.album, track.durationSec, track.artworkUrl);
    await db.runAsync('INSERT INTO listening_events(track_id, occurred_at, seconds, plays) VALUES (?, ?, ?, ?)', track.id, 60000, 30, 1);
    await db.execAsync(`CREATE TABLE recording_identities (
      track_id TEXT PRIMARY KEY NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
      provider TEXT NOT NULL, recording_id TEXT NOT NULL
    ); PRAGMA user_version = 14;`);
    await db.runAsync('INSERT INTO recording_identities(track_id, provider, recording_id) VALUES (?, ?, ?)', track.id, 'itunes', '123');
    // A ligação aberta durante o desenvolvimento continua a apresentar dados.
    assert.equal((await loadListeningStats(db, 0, 120000)).plays, 1);
    await runMigrations(db, migrations.filter((migration) => migration.version <= 16));
    const identity = await db.getFirstAsync<{ title: string | null }>('SELECT title FROM recording_identities WHERE track_id = ?', track.id);
    assert.equal(identity?.title, null);
    const stats = await loadListeningStats(db, 0, 120000);
    assert.equal(stats.seconds, 30);
    assert.equal(stats.plays, 1);
    assert.equal(stats.tracks[0].recording_id, null);
    await runMigrations(db, migrations.filter((migration) => migration.version <= 16));
    assert.equal((await loadListeningStats(db, 0, 120000)).plays, 1);
  } finally { raw.close(); }
});

test('today, week and month include listening already recorded in the current period', async () => {
  const raw = new DatabaseSync(':memory:');
  const db = adapter(raw);
  try {
    await runMigrations(db);
    await db.runAsync('INSERT INTO tracks (id,source,source_id,title,artist,album,duration_sec,artwork_url) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      track.id, track.source, track.sourceId, track.title, track.artist, track.album, track.durationSec, track.artworkUrl);
    const now = new Date(2026, 11, 12, 12, 0, 0);
    await db.runAsync('INSERT INTO listening_events(track_id, occurred_at, seconds, plays) VALUES (?, ?, ?, ?)', track.id, now.getTime() - 60000, 75, 0);
    for (const period of ['today', 'week', 'month'] as const) {
      const { start, end } = periodBounds(period, now);
      assert.equal((await loadListeningStats(db, start, end)).seconds, 75);
    }
    assert.equal(new Date(periodBounds('year', new Date(2026, 2, 31)).start).getMonth(), 0);
  } finally { raw.close(); }
});

test('verified artist aliases count once per track and share the same album', async () => {
  const raw = new DatabaseSync(':memory:');
  const db = adapter(raw);
  try {
    await runMigrations(db);
    for (const [id, artist] of [['one', 'Akala kai'], ['two', 'アカラ カイ/Akala Kai']]) {
      await db.runAsync('INSERT INTO tracks (id,source,source_id,title,artist,album,duration_sec,artwork_url) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        id, 'youtube', id, id, artist, 'Album', 200, 'cover.jpg');
      await db.runAsync('INSERT INTO listening_events(track_id, occurred_at, seconds, plays) VALUES (?, ?, ?, ?)', id, 1000, 180, 1);
    }
    await db.runAsync('INSERT INTO track_artists(track_id, name, position, image_url) VALUES (?, ?, ?, ?)', 'one', 'Akala kai', 0, 'artist.jpg');
    const stats = await loadListeningStats(db, 0, 2000);
    assert.deepEqual(stats.artists, [{ name: 'アカラ カイ', artistId: 'UCe9E4DHzbiLrkGMkkS36phg', seconds: 360, plays: 2 }]);
    assert.equal(stats.albums.length, 1);
    assert.equal(stats.albums[0].artworkUrl, 'cover.jpg');
    assert.equal(stats.seconds, 360);
  } finally { raw.close(); }
});

test('positive listening durations below one minute use seconds', () => {
  for (const seconds of [1, 29, 59]) {
    assert.deepEqual(listeningDuration(seconds), { value: seconds, unit: 'stats.secondsShort' });
  }
  assert.deepEqual(listeningDuration(60), { value: 1, unit: 'stats.minutesShort' });
});

test('habit windows include inactive days and cross years', async () => {
  const { activityBuckets, dateKey, habitMetrics, loadHabitHistory, localDate } = await import('../../src/features/stats/habits');
  const end = localDate('2026-01-03');
  const daily = new Map([['2025-12-31', 60], ['2026-01-03', 120]]);
  for (const [scale, length] of [['daily', 7], ['weekly', 8], ['monthly', 12]] as const) {
    const buckets = activityBuckets(daily, end, scale);
    assert.equal(buckets.length, length);
    assert.equal(buckets.reduce((sum, b) => sum + b.seconds, 0), 180);
    assert.equal(dateKey(buckets.at(-1)!.end), '2026-01-03');
  }
  assert.equal(dateKey(activityBuckets(daily, end, 'daily')[0].start), '2025-12-28');
  const raw = new DatabaseSync(':memory:');
  const db = adapter(raw);
  try {
    await runMigrations(db);
    const start = localDate('2026-01-01');
    const before = localDate('2025-12-31').getTime();
    for (const [id, artist, when] of [['old','Akala kai',before], ['new','アカラ カイ & Guest',end.getTime()]] as const) {
      await db.runAsync('INSERT INTO tracks(id,source,source_id,title,artist,genre,duration_sec,artwork_url) VALUES (?,?,?,?,?,?,?,?)',
        id,'youtube',id,id,artist,'Rock, Pop',200,'');
      await db.runAsync('INSERT INTO listening_events(track_id,occurred_at,seconds,plays) VALUES (?,?,?,?)',id,when,120,1);
    }
    const until = end.getTime() + 1;
    const history = await loadHabitHistory(db);
    assert.deepEqual(history,{first:before});
    const stats = await loadListeningStats(db,start.getTime(),until);
    assert.deepEqual(habitMetrics(stats,start,end),{active:1,streak:1,average:40,
      genres:[{name:'Rock',seconds:60},{name:'Pop',seconds:60}]});
    assert.equal(habitMetrics(stats,start,localDate('2026-01-05')).streak,0);
  } finally { raw.close(); }
});

test('artist lookup recognises bilingual credits and avoids matching unrelated collaborators', async () => {
  const { artistSearchNames, matchesArtistName } = await import('../../src/services/catalog/artistNames');
  assert.ok(artistSearchNames('Hatsune Miku').includes('初音ミク'));
  assert.ok(matchesArtistName('アカラ カイ/Akala kai', 'Akala Kai'));
  assert.ok(matchesArtistName('ヨルシカ', 'Yorushika'));
  assert.equal(matchesArtistName('Akala Kai / Guest', 'Akala Kai'), false);
  assert.equal(matchesArtistName('Akala Kai Cover', 'Akala Kai'), false);
});

test('Hatsune Miku uses one official identity and homonyms with different channel IDs stay separate', async () => {
  const raw = new DatabaseSync(':memory:');
  const db = adapter(raw);
  try {
    await runMigrations(db);
    const entries = [
      ['one', '初音ミク', 'UC0000000000000000000000'],
      ['two', 'Hatsune Miku', null],
      ['three', 'Same Name', 'UC1111111111111111111111'],
      ['four', 'Same Name', 'UC2222222222222222222222'],
    ] as const;
    for (const [id, artist, channel] of entries) {
      await db.runAsync('INSERT INTO tracks(id,source,source_id,title,artist,album,duration_sec,artwork_url) VALUES (?,?,?,?,?,?,?,?)',
        id, 'youtube', id, id, artist, 'Album', 120, '');
      await db.runAsync('INSERT INTO track_artists(track_id,name,position,artist_id) VALUES (?,?,?,?)', id, artist, 0, channel);
      await db.runAsync('INSERT INTO listening_events(track_id,occurred_at,seconds,plays) VALUES (?,1000,30,1)', id);
    }
    const stats = await loadListeningStats(db, 0, 2000);
    assert.deepEqual(stats.artists.map(artist => [artist.artistId, artist.seconds]), [
      ['UCJwGWV914kBlV4dKRn7AEFA', 60], ['UC2222222222222222222222', 30], ['UC1111111111111111111111', 30],
    ]);
    assert.equal(stats.artists[0].handle, '@HatsuneMiku');
    assert.equal(stats.albums.length, 3);
  } finally { raw.close(); }
});

test('a same-title release with a different video cannot replace the saved album', async () => {
  const { mergeVerifiedAlbum } = await import('../../src/services/catalog/albumMatch');
  const local = { title: 'Hello/How are you?', subtitle: 'Hatsune Miku', imageUrl: 'cover.jpg', tracks: [{ ...track, artworkUrl: 'cover.jpg' }] };
  const remote = { ...local, subtitle: 'Single • 2010', imageUrl: 'small.jpg',
    tracks: [{ ...track, artist: '', artworkUrl: 'wrong.jpg', sourceId: 'other' }] };
  assert.equal(mergeVerifiedAlbum(track, local, remote), null);
  const same = { ...remote, tracks: [{ ...remote.tracks[0], sourceId: track.sourceId }] };
  assert.deepEqual(mergeVerifiedAlbum(track, local, same), local);
});

test('artist credits with and without a channel ID aggregate across days and propagate to Replay tracks', async () => {
  const raw = new DatabaseSync(':memory:');
  const db = adapter(raw);
  try {
    await runMigrations(db);
    const channel = 'UC1111111111111111111111';
    for (const [id, seconds, time, artistId] of [
      ['older', 2400, 1000, null], ['newer', 720, 86401000, channel],
    ] as const) {
      await db.runAsync('INSERT INTO tracks(id,source,source_id,title,artist,album,duration_sec,artwork_url) VALUES (?,?,?,?,?,?,?,?)',
        id, 'youtube', id, id, 'back number', 'Album', 180, '');
      await db.runAsync('INSERT INTO track_artists(track_id,name,position,artist_id) VALUES (?,?,0,?)', id, 'back number', artistId);
      await db.runAsync('INSERT INTO listening_events(track_id,occurred_at,seconds,plays) VALUES (?,?,?,1)', id, time, seconds);
    }
    const stats = await loadListeningStats(db, 0, 2 * 86400000);
    assert.equal(stats.artists.length, 1);
    assert.equal(stats.artists[0].artistId, channel);
    assert.equal(stats.artists[0].seconds, 3120);
    assert.equal(stats.albums.length, 1);
    assert.ok(stats.tracks.every(item => item.artistKeys?.includes('id:' + channel)));
    const olderOnly = await loadListeningStats(db, 0, 2000);
    assert.equal(olderOnly.artists[0].artistId, channel);
    await db.runAsync('INSERT INTO tracks(id,source,source_id,title,artist,duration_sec,artwork_url) VALUES (?,?,?,?,?,?,?)',
      'other', 'youtube', 'other', 'Other', 'back number', 180, '');
    await db.runAsync('INSERT INTO track_artists(track_id,name,position,artist_id) VALUES (?,?,0,?)',
      'other', 'back number', 'UC2222222222222222222222');
    const ambiguous = await loadListeningStats(db, 0, 2 * 86400000);
    assert.equal(ambiguous.artists.length, 2);
    assert.equal(ambiguous.artists.find(artist => !artist.artistId)?.seconds, 2400);
  } finally { raw.close(); }
});

test('upgrading an active Supabase library with existing listening data preserves and queues it once', async () => {
  const raw = new DatabaseSync(':memory:');
  const db = adapter(raw);
  try {
    await runMigrations(db, migrations.filter((migration) => migration.version <= 17));
    await db.runAsync('INSERT INTO tracks (id,source,source_id,title,artist,album,duration_sec,artwork_url) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      track.id, track.source, track.sourceId, track.title, track.artist, track.album, track.durationSec, track.artworkUrl);
    await db.runAsync('INSERT INTO listening_events(track_id,occurred_at,seconds,plays) VALUES (?, ?, ?, ?)', track.id, 60000, 25, 1);
    await db.runAsync("UPDATE realtime_control SET enabled=1,owner='project|user' WHERE id=1");
    await runMigrations(db);
    assert.deepEqual({ ...raw.prepare('SELECT seconds,plays FROM listening_events').get() }, { seconds: 25, plays: 1 });
    assert.equal(raw.prepare("SELECT count(*) n FROM realtime_outbox WHERE kind='listening'").get()?.n, 1);
    assert.equal(raw.prepare('SELECT owner FROM realtime_control').get()?.owner, 'project|user');
  } finally { raw.close(); }
});
