// Each device owns its contribution to a minute; remote updates replace only that
// contribution, so simultaneous listening on different devices is additive.
const payload = `json_object('track',json_object('id',t.id,'source',t.source,'source_id',CASE WHEN t.source='local' THEN 'local-unavailable:'||t.id ELSE t.source_id END,'title',t.title,'artist',t.artist,'album',t.album,'duration_sec',t.duration_sec,'artwork_url',CASE WHEN t.artwork_url LIKE 'https://%' OR t.artwork_url LIKE 'http://%' THEN t.artwork_url ELSE '' END,'genre',t.genre),'occurred_at',c.occurred_at,'seconds',c.seconds,'plays',c.plays)`;
const publish = `INSERT INTO realtime_documents(kind,entity_key,payload)
 SELECT 'listening',c.sync_id,${payload} FROM listening_contributions c JOIN tracks t ON t.id=c.track_id
 WHERE c.track_id=NEW.track_id AND c.occurred_at=NEW.occurred_at AND c.local=1
 ON CONFLICT(kind,entity_key) DO UPDATE SET payload=excluded.payload WHERE payload IS NOT excluded.payload;`;
export const LISTENING_SYNC_SQL = `
 CREATE TABLE listening_contributions(sync_id TEXT PRIMARY KEY, track_id TEXT NOT NULL, occurred_at INTEGER NOT NULL, seconds REAL NOT NULL, plays INTEGER NOT NULL, local INTEGER NOT NULL);
 CREATE UNIQUE INDEX listening_local_bucket ON listening_contributions(track_id,occurred_at) WHERE local=1;
 INSERT INTO listening_contributions SELECT lower(hex(randomblob(16))),track_id,occurred_at,seconds,plays,1 FROM listening_events;
 INSERT INTO realtime_documents SELECT 'listening',c.sync_id,${payload} FROM listening_contributions c JOIN tracks t ON t.id=c.track_id;
 -- Document triggers already enqueue these rows while sync is enabled.
 -- INSERT OR IGNORE also covers databases where those triggers are absent.
 INSERT OR IGNORE INTO realtime_outbox SELECT kind,entity_key,payload,lower(hex(randomblob(16))) FROM realtime_documents WHERE kind='listening' AND (SELECT enabled FROM realtime_control WHERE id=1)=1;
 CREATE TRIGGER listening_sync_insert AFTER INSERT ON listening_events WHEN (SELECT applying=0 FROM realtime_control WHERE id=1) BEGIN
 INSERT INTO listening_contributions VALUES(lower(hex(randomblob(16))),NEW.track_id,NEW.occurred_at,NEW.seconds,NEW.plays,1)
 ON CONFLICT(track_id,occurred_at) WHERE local=1 DO UPDATE SET seconds=seconds+NEW.seconds,plays=plays+NEW.plays;
 ${publish} END;
 CREATE TRIGGER listening_sync_update AFTER UPDATE ON listening_events WHEN (SELECT applying=0 FROM realtime_control WHERE id=1) BEGIN
 INSERT INTO listening_contributions VALUES(lower(hex(randomblob(16))),NEW.track_id,NEW.occurred_at,NEW.seconds-OLD.seconds,NEW.plays-OLD.plays,1)
 ON CONFLICT(track_id,occurred_at) WHERE local=1 DO UPDATE SET seconds=seconds+NEW.seconds-OLD.seconds,plays=plays+NEW.plays-OLD.plays;
 ${publish} END;
`;
