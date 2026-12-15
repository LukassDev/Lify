export const CANVAS_SYNC_SQL = `
 CREATE TABLE track_canvas(track_id TEXT PRIMARY KEY NOT NULL, video_id TEXT NOT NULL);
 CREATE TRIGGER canvas_insert AFTER INSERT ON track_canvas BEGIN
 INSERT INTO realtime_documents VALUES('canvas',NEW.track_id,json_object('video_id',NEW.video_id))
 ON CONFLICT(kind,entity_key) DO UPDATE SET payload=excluded.payload WHERE payload IS NOT excluded.payload;
 END;
 CREATE TRIGGER canvas_update AFTER UPDATE ON track_canvas BEGIN
 INSERT INTO realtime_documents VALUES('canvas',NEW.track_id,json_object('video_id',NEW.video_id))
 ON CONFLICT(kind,entity_key) DO UPDATE SET payload=excluded.payload WHERE payload IS NOT excluded.payload;
 END;
`;
