'use strict';

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const https = require('node:https');
const os = require('node:os');
const path = require('node:path');
const { pipeline } = require('node:stream/promises');
const express = require('express');
const { createLyricsFind } = require('./lyricsFind');
const { createMusicBrainzArtist } = require('./musicBrainz');
const { createItunesArtist } = require('./itunesArtist');
const { createArtistBiography } = require('./artistBiography');
const ytdlp = require('youtube-dl-exec');
const { Innertube, Constants } = require('youtubei.js');

const VIDEO_ID_PATTERN = /^[A-Za-z0-9_-]{11}$/;
const CATALOG_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;
const MAX_CATALOG_QUERY_LENGTH = 200;
const MAX_CATALOG_ITEMS = 500;
const MAX_LOG_LENGTH = 4000;
const MAX_EXTRACTOR_OUTPUT_LENGTH = 1_048_576;
const AUDIO_FORMATS = {
  dataSaver: 'bestaudio[abr<=64]/bestaudio[abr<=96]/worstaudio',
  standard: 'bestaudio[abr<=128]/bestaudio[abr<=160]/bestaudio',
};
const STREAM_FORMATS = { ...AUDIO_FORMATS, canvas: 'bestvideo[ext=mp4][vcodec^=avc1][height=480]/bestvideo[ext=mp4][height=480]/bestvideo[ext=mp4][vcodec^=avc1][height<=480]/bestvideo[ext=mp4][height<=480]/bestvideo[height<=480]/bestvideo[ext=mp4][vcodec^=avc1][height<=720]/bestvideo[ext=mp4][height<=720]/bestvideo' };
const FORWARDED_RESPONSE_HEADERS = [
  'accept-ranges',
  'content-length',
  'content-range',
  'content-type',
  'etag',
  'last-modified',
];
const DEFAULT_UPSTREAM_CHUNK_BYTES = 262_144;

// UPSTREAM_CHUNK_BYTES: tamanho máximo de cada bloco pedido ao googlevideo. Valores inválidos usam o padrão.
function parseChunkBytes(value) {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : DEFAULT_UPSTREAM_CHUNK_BYTES;
}

const DEFAULT_OPTIONS = {
  extractorTimeoutMs: 45_000,
  downloadTimeoutMs: 15 * 60_000,
  upstreamTimeoutMs: 30_000,
  upstreamInactivityTimeoutMs: 30_000,
  maxConcurrentResolvers: 4,
  maxCacheEntries: 500,
  maxCacheAgeMs: 45 * 60_000,
  cacheExpirySafetyMs: 30_000,
  fallbackPreferenceMs: 2 * 60_000,
  upstreamChunkBytes: parseChunkBytes(process.env.UPSTREAM_CHUNK_BYTES),
};

// Cookies do YouTube (formato Netscape) fornecidos via variável de ambiente.
// O yt-dlp pode reescrever o ficheiro, por isso é gravado numa cópia temporária.
function prepareCookiesFile(env = process.env, logger = console) {
  const raw = env.YT_COOKIES;
  if (!raw || !raw.trim()) return null;
  try {
    const cookiesPath = path.join(os.tmpdir(), 'yt-cookies.txt');
    // Aceita quebras de linha reais ou escapadas (\n) caso o painel as escape.
    let content = raw.includes('\n') ? raw : raw.replace(/\\n/g, '\n');
    content = content.replace(/\r\n?/g, '\n').trim();
    if (!/^# (Netscape )?HTTP Cookie File/.test(content)) {
      content = `# Netscape HTTP Cookie File\n${content}`;
    }
    fs.writeFileSync(cookiesPath, `${content}\n`, { mode: 0o600 });
    logger.log?.(`[stream] YT_COOKIES loaded (${content.split('\n').length} lines)`);
    return cookiesPath;
  } catch (error) {
    logger.error?.('[stream] Failed to write YT_COOKIES file', error.message);
    return null;
  }
}

class StreamError extends Error {
  constructor(message, statusCode = 502) {
    super(message);
    this.name = 'StreamError';
    this.statusCode = statusCode;
  }
}

function getUrlExpiry(streamUrl) {
  const value = Number(streamUrl.searchParams.get('expire'));
  if (!Number.isFinite(value) || value <= 0) return null;
  return value > 1_000_000_000_000 ? value : value * 1000;
}

// Interpreta o Range do app: 'bytes=N-M' ou 'bytes=N-'. Outros formatos são tratados como ausentes.
function parseClientRange(header) {
  const match = typeof header === 'string' ? /^bytes=(\d+)-(\d*)$/.exec(header.trim()) : null;
  if (!match) return { requested: false, start: 0, end: null };
  const start = Number(match[1]);
  const end = match[2] === '' ? null : Number(match[2]);
  if (end !== null && end < start) return { requested: false, start: 0, end: null };
  return { requested: true, start, end };
}

// Innertube (youtubei.js): resolvedor principal, sem cookies.
const INNERTUBE_CLIENTS = ['ANDROID_VR', 'IOS', 'TV'];
const INNERTUBE_TIMEOUT_MS = 8_000;
const INNERTUBE_SESSION_MAX_AGE_MS = 6 * 60 * 60_000;
const INNERTUBE_MAX_CONSECUTIVE_FAILURES = 3;

let innertubeSession = null; // { promise, createdAt }
let innertubeFailures = 0;

// Sessão única e preguiçosa. É aquecida apenas no arranque direto (require.main).
function getInnertubeSession() {
  const expired = innertubeSession && Date.now() - innertubeSession.createdAt >= INNERTUBE_SESSION_MAX_AGE_MS;
  if (!innertubeSession || expired || innertubeFailures >= INNERTUBE_MAX_CONSECUTIVE_FAILURES) {
    const session = { createdAt: Date.now(), promise: Innertube.create() };
    // Uma criação falhada não fica em cache: a próxima chamada tenta de novo.
    session.promise.catch(() => {
      if (innertubeSession === session) innertubeSession = null;
    });
    innertubeSession = session;
    innertubeFailures = 0;
  }
  return innertubeSession.promise;
}

// standard: maior ≤128 kbps, senão ≤160, senão o melhor.
// dataSaver: maior ≤64 kbps, senão ≤96, senão o pior.
function chooseAudioFormat(formats, profile) {
  const candidates = formats
    .filter((format) => format.has_audio && !format.has_video && typeof format.bitrate === 'number')
    .map((format) => ({ format, kbps: format.bitrate / 1000 }))
    .sort((a, b) => b.kbps - a.kbps);
  const largestUnder = (limit) => candidates.find((candidate) => candidate.kbps <= limit);
  const pick = profile === 'dataSaver'
    ? largestUnder(64) ?? largestUnder(96) ?? candidates[candidates.length - 1]
    : largestUnder(128) ?? largestUnder(160) ?? candidates[0];
  return pick?.format ?? null;
}

function chooseCanvasFormat(formats) {
  const candidates = formats.filter((format) => format.has_video && !format.has_audio &&
    /^video\/mp4/i.test(format.mime_type || '') && Number.isFinite(format.height) && format.height > 0);
  candidates.sort((a, b) => {
    const rank = (format) => [format.height <= 480 ? 0 : format.height <= 720 ? 1 : 2,
      /avc1/i.test(format.mime_type) ? 0 : 1, format.height <= 480 ? -format.height : format.height,
      format.bitrate || 0];
    const left = rank(a); const right = rank(b);
    for (let i = 0; i < left.length; i++) if (left[i] !== right[i]) return left[i] - right[i];
    return 0;
  });
  return candidates[0] ?? null;
}

async function resolveInnertubeClients(videoId, profile, startedAt) {
  const yt = await getInnertubeSession();
  const errors = [];
  for (const client of INNERTUBE_CLIENTS) {
    try {
      const info = await yt.getBasicInfo(videoId, { client });
      const formats = info.streaming_data?.adaptive_formats ?? [];
      const format = profile === 'canvas' ? chooseCanvasFormat(formats) : chooseAudioFormat(formats, profile);
      if (!format) throw new Error(`no suitable ${profile} format`);
      const duration = Number(info.basic_info?.duration) || Number(format.approx_duration_ms) / 1000;
      if (profile === 'canvas' && (!Number.isFinite(duration) || duration <= 0)) throw new Error('video duration unavailable');
      const streamUrl = new URL(await format.decipher(yt.session.player));
      if (streamUrl.protocol !== 'https:' || !streamUrl.hostname.endsWith('.googlevideo.com')) {
        throw new Error('unsupported stream URL');
      }
      return {
        url: streamUrl.toString(),
        httpHeaders: { 'User-Agent': Constants.CLIENTS[client].USER_AGENT },
        resolveMs: Date.now() - startedAt,
        resolver: 'innertube',
        ...(profile === 'canvas' ? { duration } : {}),
      };
    } catch (error) {
      errors.push(`${client}: ${error.message}`);
    }
  }
  throw new Error(`Innertube failed (${errors.join('; ')})`);
}

async function resolveWithInnertube(videoId, profile) {
  const startedAt = Date.now();
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('Innertube resolution timed out')), INNERTUBE_TIMEOUT_MS);
  });
  try {
    const result = await Promise.race([resolveInnertubeClients(videoId, profile, startedAt), timeout]);
    innertubeFailures = 0;
    return result;
  } catch (error) {
    innertubeFailures += 1;
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

function createApp({
  spawnProcess = spawn,
  spawnClipProcess = spawn,
  ffmpegPath = process.env.FFMPEG_PATH || 'ffmpeg',
  requestUpstream = https.request,
  downloaderPath = process.env.YT_DLP_PATH || ytdlp.constants.YOUTUBE_DL_PATH,
  logger = console,
  // O áudio usa yt-dlp por padrão: URLs Innertube podem falhar depois do primeiro bloco.
  // YT_RESOLVER=innertube permite voltar a ativar esse resolvedor explicitamente.
  innertubeResolver = process.env.YT_RESOLVER === 'innertube' ? resolveWithInnertube : null,
  canvasInnertubeResolver = resolveWithInnertube,
  prepareYtdlpInParallel = process.env.YT_RESOLVER === 'innertube',
  catalogClient = getInnertubeSession,
  lyricsFind = createLyricsFind(),
  musicBrainzArtist = createMusicBrainzArtist(),
  itunesArtist = createItunesArtist(),
  artistBiography = createArtistBiography(),
  cookiesPath = prepareCookiesFile(process.env, logger),
  cookiesFromBrowser = process.env.YT_COOKIES_FROM_BROWSER ?? 'chrome',
  // Opcionais (desligados por defeito, mantêm o comportamento original):
  // YT_PLAYER_CLIENTS=tv,mweb  e  YT_JS_RUNTIME=node
  playerClients = process.env.YT_PLAYER_CLIENTS || '',
  jsRuntime = process.env.YT_JS_RUNTIME === 'node' ? `node:${process.execPath}` : '',
  corsOrigins = process.env.CORS_ORIGINS || '*',
  ...providedOptions
} = {}) {
  const options = { ...DEFAULT_OPTIONS, ...providedOptions };
  const allowedOrigins = new Set(corsOrigins.split(',').map((origin) => origin.trim()).filter(Boolean));
  const allowAnyOrigin = allowedOrigins.has('*');
  const cache = new Map();
  const pendingResolutions = new Map();
  const pendingYtdlp = new Map();
  const ytdlpPreferredUntil = new Map();
  // Ligação keep-alive partilhada pelos blocos ao googlevideo.
  const upstreamAgent = new https.Agent({ keepAlive: true });
  let activeResolvers = 0;
  let activeCanvasResolvers = 0;
  let activeClips = 0;
  const clipCache = new Map();
  const app = express();
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    const origin = req.get('Origin');
    const originAllowed = origin && (allowAnyOrigin || allowedOrigins.has(origin));

    if (originAllowed) {
      res.setHeader('Access-Control-Allow-Origin', allowAnyOrigin ? '*' : origin);
      if (!allowAnyOrigin) res.vary('Origin');
      res.setHeader(
        'Access-Control-Expose-Headers',
        'Accept-Ranges, Content-Length, Content-Range, Content-Disposition, Retry-After, Server-Timing',
      );
    } else if (req.method === 'OPTIONS') {
      res.sendStatus(403);
      return;
    }

    if (req.method === 'OPTIONS' && originAllowed) {
      res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Range');
      res.setHeader('Access-Control-Max-Age', '86400');
      res.status(204).end();
      return;
    }

    next();
  });

  function getCachedResolution(key) {
    const entry = cache.get(key);
    if (!entry) return null;
    if (entry.expiresAt <= Date.now()) {
      cache.delete(key);
      return null;
    }
    cache.delete(key);
    cache.set(key, entry);
    return entry.value;
  }

  function cacheResolution(key, value) {
    const expiry = getUrlExpiry(new URL(value.url));
    if (!expiry) return;
    const ttl = Math.min(options.maxCacheAgeMs, expiry - Date.now() - options.cacheExpirySafetyMs);
    if (ttl <= 0) return;

    cache.delete(key);
    cache.set(key, { value, expiresAt: Date.now() + ttl });
    while (cache.size > options.maxCacheEntries) {
      cache.delete(cache.keys().next().value);
    }
  }

  function preferYtdlpFor(key) {
    const now = Date.now();
    for (const [entryKey, expiresAt] of ytdlpPreferredUntil) {
      if (expiresAt <= now) ytdlpPreferredUntil.delete(entryKey);
    }
    ytdlpPreferredUntil.delete(key);
    ytdlpPreferredUntil.set(key, now + options.fallbackPreferenceMs);
    while (ytdlpPreferredUntil.size > options.maxCacheEntries) {
      ytdlpPreferredUntil.delete(ytdlpPreferredUntil.keys().next().value);
    }
  }

  async function extractStream(videoId, profile, getYtdlp = () => extractWithYtdlp(videoId, profile)) {
    const resolver = profile === 'canvas' ? canvasInnertubeResolver : innertubeResolver;
    if (resolver) {
      try {
        return await resolver(videoId, profile);
      } catch (error) {
        logger.warn?.(`[stream] ${videoId} Innertube failed, falling back to yt-dlp`, error.message);
      }
    }
    return getYtdlp();
  }

  function extractWithYtdlp(videoId, profile) {
    return new Promise((resolve, reject) => {
      const sourceUrl = `https://${profile === 'canvas' ? 'www' : 'music'}.youtube.com/watch?v=${videoId}`;
      let extractor;
      let extractorLog = '';
      let extractorOutput = '';
      let settled = false;
      const startedAt = Date.now();
      let timeout;

      const finish = (error, result) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        if (error) reject(error);
        else resolve(result);
      };

      try {
        extractor = spawnProcess(downloaderPath, [
          '--dump-single-json',
          '--skip-download',
          '--format', STREAM_FORMATS[profile],
          '--no-playlist',
          '--quiet',
          '--no-warnings',
          '--no-progress',
          ...(playerClients ? ['--extractor-args', `youtube:player_client=${playerClients}`] : []),
          ...(jsRuntime ? ['--js-runtimes', jsRuntime, '--remote-components', 'ejs:github'] : []),
          ...(cookiesPath ? ['--cookies', cookiesPath] : []),
          ...(!cookiesPath && cookiesFromBrowser ? ['--cookies-from-browser', cookiesFromBrowser] : []),
          '--',
          sourceUrl,
        ], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
      } catch (error) {
        finish(error);
        return;
      }

      timeout = setTimeout(() => {
        if (extractor.exitCode === null && extractor.signalCode === null) extractor.kill('SIGTERM');
        finish(new StreamError('yt-dlp resolution timed out', 504));
      }, options.extractorTimeoutMs);

      extractor.stdout.on('data', (chunk) => {
        extractorOutput += chunk.toString();
        if (extractorOutput.length > MAX_EXTRACTOR_OUTPUT_LENGTH) {
          if (extractor.exitCode === null && extractor.signalCode === null) extractor.kill('SIGTERM');
          finish(new Error('yt-dlp output exceeded the maximum metadata length'));
        }
      });
      extractor.stderr.on('data', (chunk) => {
        extractorLog = `${extractorLog}${chunk}`.slice(-MAX_LOG_LENGTH);
      });

      extractor.once('error', (error) => finish(error));
      extractor.once('close', (code) => {
        if (code !== 0) {
          const error = new Error(`yt-dlp process exited with code ${code}`);
          error.stderr = extractorLog.slice(-MAX_LOG_LENGTH);
          finish(error);
          return;
        }

        let streamInfo;
        try {
          streamInfo = JSON.parse(extractorOutput);
        } catch {
          finish(new Error('yt-dlp returned invalid stream metadata'));
          return;
        }

        let streamUrl;
        try {
          streamUrl = new URL(streamInfo.url);
        } catch {
          finish(new Error('yt-dlp returned an invalid stream URL'));
          return;
        }
        if (streamUrl.protocol !== 'https:' || !streamUrl.hostname.endsWith('.googlevideo.com')) {
          finish(new Error('yt-dlp returned an unsupported stream URL'));
          return;
        }

        const httpHeaders = Object.fromEntries(
          Object.entries(streamInfo.http_headers ?? {}).filter(([, value]) => typeof value === 'string'),
        );
        finish(null, {
          url: streamUrl.toString(),
          httpHeaders,
          resolveMs: Date.now() - startedAt,
          resolver: 'ytdlp',
          duration: Number.isFinite(streamInfo.duration) && streamInfo.duration > 0 ? streamInfo.duration : null,
        });
      });
    });
  }

  function resolveStream(videoId, profile) {
    const key = `${profile}:${videoId}`;
    const cached = getCachedResolution(key);
    if (cached) return { promise: Promise.resolve({ ...cached, resolveMs: 0 }), source: 'hit' };

    const pending = pendingResolutions.get(key);
    if (pending) return { promise: pending, source: 'shared' };

    const canvasLimit = Math.max(1, options.maxConcurrentResolvers - 1);
    if (activeResolvers >= options.maxConcurrentResolvers || (profile === 'canvas' && (activeResolvers >= canvasLimit || activeCanvasResolvers >= 1))) {
      return {
        promise: Promise.reject(new StreamError('Too many stream resolutions in progress', 503)),
        source: 'limited',
      };
    }

    const preferYtdlp = (ytdlpPreferredUntil.get(key) ?? 0) > Date.now();
    if (!preferYtdlp) ytdlpPreferredUntil.delete(key);
    activeResolvers += 1;
    if (profile === 'canvas') activeCanvasResolvers += 1;
    const getYtdlp = () => preparedYtdlp(key, videoId, profile);
    if (!preferYtdlp && innertubeResolver && prepareYtdlpInParallel && profile !== 'canvas'
      && pendingYtdlp.size < options.maxConcurrentResolvers) {
      // Prepare the fallback immediately, without delaying the Innertube response.
      void getYtdlp().catch((error) => logger.warn?.(`[stream] ${videoId} background yt-dlp failed`, error.message));
    }
    const promise = (preferYtdlp ? getYtdlp() : extractStream(videoId, profile, getYtdlp))
      .then((result) => {
        cacheResolution(key, result);
        return result;
      })
      .finally(() => {
        activeResolvers -= 1;
        if (profile === 'canvas') activeCanvasResolvers -= 1;
        pendingResolutions.delete(key);
      });
    pendingResolutions.set(key, promise);
    return { promise, source: 'miss' };
  }

  function preparedYtdlp(key, videoId, profile) {
    const cached = getCachedResolution(`ytdlp:${key}`);
    if (cached) return Promise.resolve(cached);
    const pending = pendingYtdlp.get(key);
    if (pending) return pending;
    const promise = extractWithYtdlp(videoId, profile).then((result) => {
      cacheResolution(`ytdlp:${key}`, result);
      return result;
    }).finally(() => pendingYtdlp.delete(key));
    pendingYtdlp.set(key, promise);
    return promise;
  }

  // Apaga a entrada do cache e usa a resolução yt-dlp já preparada, se disponível.
  function refreshWithYtdlp(key, videoId, profile, invalidatePrepared = false) {
    cache.delete(key);
    // A failed yt-dlp URL must be resolved again, not served from the prepared cache.
    if (invalidatePrepared) cache.delete(`ytdlp:${key}`);
    return preparedYtdlp(key, videoId, profile).then((result) => {
      cacheResolution(key, result);
      return result;
    });
  }

  app.get('/lyrics/lyricfind', async (req, res) => {
    const { title, artist } = req.query;
    const searchAll = req.query.search === '1';
    if (typeof title !== 'string' || typeof artist !== 'string' || !title.trim() || (!searchAll && !artist.trim())
      || title.length > 200 || artist.length > 200) {
      res.status(400).json({ error: 'invalid_lyrics_query' });
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    const cancel = () => { if (!res.writableEnded) controller.abort(); };
    res.once('close', cancel);
    try {
      const result = await lyricsFind(title, artist, controller.signal, searchAll);
      if (!controller.signal.aborted) res.json(result);
      else if (!res.destroyed) res.status(504).json({ error: 'lyrics_timeout' });
    } catch {
      if (!res.destroyed) res.status(controller.signal.aborted ? 504 : 502).json({ error: 'lyrics_provider_unavailable' });
    } finally {
      clearTimeout(timer);
      res.removeListener('close', cancel);
    }
  });

  app.get('/health', (_req, res) => {
    res.json({ status: 'ok' });
  });

  async function withCatalog(res, action) {
    try {
      const client = await catalogClient();
      res.json(await action(client));
    } catch (error) {
      logger.error?.('[catalog] request failed', {
        message: error instanceof Error ? error.message : String(error),
      });
      if (!res.headersSent) res.status(502).json({ error: 'catalog_unavailable' });
    }
  }

  app.get('/metadata/artist-biography', async (req, res) => {
    const name = typeof req.query.name === 'string' ? req.query.name.trim() : '';
    const language = req.query.language === 'en' ? 'en' : 'pt';
    const channelId = typeof req.query.channelId === 'string' && /^UC[\w-]{22}$/.test(req.query.channelId) ? req.query.channelId : '';
    if (!name || name.length > 200) return res.status(400).json({ error: 'invalid_artist' });
    try {
      return res.json(await artistBiography(name, language, channelId));
    } catch (error) {
      logger.warn?.('[biography] Artist lookup failed', { message: error instanceof Error ? error.message : String(error) });
      return res.status(502).json({ error: 'artist_biography_unavailable' });
    }
  });

  app.get('/metadata/artist', async (req, res) => {
    const title = typeof req.query.title === 'string' ? req.query.title.trim() : '';
    const duration = Number(req.query.duration);
    if (!title || title.length > 200 || !Number.isFinite(duration) || duration <= 0 || duration > 86400) {
      return res.status(400).json({ error: 'invalid_metadata_query' });
    }
    const results = await Promise.allSettled([musicBrainzArtist(title, duration), itunesArtist(title, duration)]);
    const found = results.flatMap((result) => result.status === 'fulfilled' && result.value ? [result.value] : []);
    const unique = new Map(found.map((name) => [name.normalize('NFKC').toLocaleLowerCase().trim(), name]));
    if (unique.size > 1) return res.json({ artist: null });
    if (unique.size === 1) return res.json({ artist: [...unique.values()][0] });
    if (results.some((result) => result.status === 'rejected')) return res.status(503).json({ error: 'metadata_unavailable' });
    return res.json({ artist: null });
  });

  app.get('/metadata/recording', async (req, res) => {
    const title = typeof req.query.title === 'string' ? req.query.title.trim() : '';
    const artist = typeof req.query.artist === 'string' ? req.query.artist.trim() : '';
    const duration = Number(req.query.duration);
    if (!title || title.length > 200 || !artist || artist.length > 200 || !Number.isFinite(duration) || duration <= 0 || duration > 86400) {
      return res.status(400).json({ error: 'invalid_metadata_query' });
    }
    try { return res.json({ recording: await itunesArtist.metadata(title, artist, duration) }); }
    catch { return res.status(503).json({ error: 'metadata_unavailable' }); }
  });

  app.get('/catalog/search', (req, res) => {
    const query = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const type = req.query.type;
    if (!query || query.length > MAX_CATALOG_QUERY_LENGTH) {
      res.status(400).json({ error: 'invalid_catalog_query' });
      return;
    }
    if (!['song', 'artist', 'album', 'playlist', 'video'].includes(type)) {
      res.status(400).json({ error: 'invalid_catalog_type' });
      return;
    }
    void withCatalog(res, async (client) => {
      const result = await client.music.search(query, { type });
      const key = { artist: 'artists', song: 'songs', video: 'videos', album: 'albums', playlist: 'playlists' }[type];
      return result[key]?.contents ?? result.contents?.flatMap((section) => section.contents ?? []) ?? [];
    });
  });

  app.get('/catalog/youtube-search', (req, res) => {
    const query = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    if (!query || query.length > MAX_CATALOG_QUERY_LENGTH) return res.status(400).json({ error: 'invalid_catalog_query' });
    void withCatalog(res, async (client) => {
      const page = await client.search(query, { type: 'video' });
      return (page.results ?? []).filter((item) => typeof item.video_id === 'string' && VIDEO_ID_PATTERN.test(item.video_id))
        .slice(0, 40).map((item) => ({ video_id: item.video_id, title: item.title?.toString?.() ?? '',
          author: { name: item.author?.name ?? '', channel_id: item.author?.id ?? item.author?.channel_id }, duration: item.duration ?? null, thumbnails: item.thumbnails ?? [] }));
    });
  });

  app.get('/catalog/suggestions', (req, res) => {
    const query = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    if (!query || query.length > MAX_CATALOG_QUERY_LENGTH) {
      res.status(400).json({ error: 'invalid_catalog_query' });
      return;
    }
    void withCatalog(res, async (client) => {
      const sections = await client.music.getSearchSuggestions(query);
      return sections.map((section) => ({
        contents: (section.contents ?? []).map((item) => ({ suggestion: item.suggestion })),
      }));
    });
  });

  app.get('/catalog/channel/:id', (req, res) => {
    const { id } = req.params;
    if (!/^UC[A-Za-z0-9_-]{22}$/.test(id)) return res.status(400).json({ error: 'invalid_catalog_id' });
    void withCatalog(res, async (client) => {
      const { metadata } = await client.getChannel(id);
      const handle = metadata.vanity_channel_url?.match(/\/(@[^/?#]+)\/?$/)?.[1] ?? null;
      const imageUrl = (metadata.avatar ?? []).reduce(
        (best, image) => !best || image.width > best.width ? image : best, null)?.url ?? null;
      return { title: metadata.title ?? '', handle, imageUrl };
    });
  });

  app.get('/catalog/artist/:id', (req, res) => {
    if (!CATALOG_ID_PATTERN.test(req.params.id)) {
      res.status(400).json({ error: 'invalid_catalog_id' });
      return;
    }
    void withCatalog(res, async (client) => {
      const page = await client.music.getArtist(req.params.id);
      let artistThumbnails = [];
      try {
        const response = await client.actions.execute('/browse', { browseId: req.params.id, client: 'YTMUSIC' });
        const header = response.data?.header?.musicImmersiveHeaderRenderer;
        artistThumbnails = header?.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails ?? [];
      } catch (error) {
        logger.warn?.('[catalog] Could not load artist monthly audience', error);
      }
      let allSongs = [];
      try {
        const allSongsPage = await page.getAllSongs();
        allSongs = allSongsPage?.contents ?? [];
      } catch (error) {
        logger.warn?.('[catalog] Could not load the complete artist song list', error);
      }
      return { header: page.header, sections: page.sections, allSongs, artistThumbnails };
    });
  });

  app.get('/catalog/collection/:kind/:id', (req, res) => {
    const { kind, id } = req.params;
    if ((kind !== 'album' && kind !== 'playlist') || !CATALOG_ID_PATTERN.test(id)) {
      res.status(400).json({ error: 'invalid_catalog_collection' });
      return;
    }
    void withCatalog(res, async (client) => {
      let page = kind === 'album'
        ? await client.music.getAlbum(id)
        : await client.music.getPlaylist(id);
      const header = page.header;
      const items = [];
      let hasMore = false;
      while (page) {
        const contents = kind === 'album' ? page.contents ?? [] : page.items ?? page.contents ?? [];
        for (const item of contents) {
          if (items.length === MAX_CATALOG_ITEMS) {
            hasMore = true;
            break;
          }
          items.push(item);
        }
        if (hasMore || !page.has_continuation) break;
        if (items.length === MAX_CATALOG_ITEMS) {
          hasMore = true;
          break;
        }
        page = await page.getContinuation();
      }
      return { header, contents: items, items, hasMore };
    });
  });

  app.get('/catalog/related/:videoId', (req, res) => {
    if (!VIDEO_ID_PATTERN.test(req.params.videoId)) {
      res.status(400).json({ error: 'invalid_video_id' });
      return;
    }
    void withCatalog(res, async (client) => {
      const seedOnly = req.query.seed === '1';
      const page = await client.music.getUpNext(req.params.videoId, !seedOnly);
      const contents = page.contents ?? [];
      return seedOnly ? contents.filter((item) => item?.video_id === req.params.videoId || item?.id === req.params.videoId) : contents;
    });
  });

  app.get('/download/:videoId', (req, res) => {
    const { videoId } = req.params;
    if (!VIDEO_ID_PATTERN.test(videoId)) {
      res.status(400).json({ error: 'invalid_video_id' });
      return;
    }
    const profile = req.query.profile ?? 'standard';
    if (typeof profile !== 'string' || !Object.hasOwn(AUDIO_FORMATS, profile)) {
      res.status(400).json({ error: 'invalid_playback_profile' });
      return;
    }
    if (activeResolvers >= options.maxConcurrentResolvers) {
      res.setHeader('Retry-After', '2');
      res.status(503).json({ error: 'server_busy' });
      return;
    }

    activeResolvers += 1;
    const startedAt = Date.now();
    let extractor;
    let timeout;
    let forceKillTimer;
    let temporaryDirectory;
    let extractorLog = '';
    let processFinished = false;
    let downloadTimedOut = false;
    let spawnError = null;
    let clientDisconnected = false;
    let logged = false;
    let responseStatus = 502;

    const logRequest = (event, extra = {}) => {
      if (logged) return;
      logged = true;
      logger.info(`[download] ${JSON.stringify({
        event,
        videoId,
        profile,
        resolver: 'ytdlp',
        totalMs: Date.now() - startedAt,
        status: responseStatus,
        ...extra,
      })}`);
    };

    const terminateExtractor = () => {
      if (!extractor || processFinished || extractor.exitCode !== null || extractor.signalCode !== null) return;
      extractor.kill('SIGTERM');
      forceKillTimer = setTimeout(() => {
        if (!processFinished && extractor.exitCode === null && extractor.signalCode === null) {
          extractor.kill('SIGKILL');
        }
      }, 2_000);
    };

    req.once('aborted', () => {
      clientDisconnected = true;
      terminateExtractor();
    });
    res.once('close', () => {
      if (!res.writableEnded) {
        clientDisconnected = true;
        terminateExtractor();
      }
    });

    const cleanupTemporaryDirectory = async () => {
      if (!temporaryDirectory) return;
      try {
        await fs.promises.rm(temporaryDirectory, { recursive: true, force: true });
      } catch (error) {
        logger.warn?.('[download] Could not remove temporary download data', error);
      }
    };

    const fail = (error) => {
      if (clientDisconnected || res.writableEnded || res.destroyed) return;
      responseStatus = error.statusCode || 502;
      logger.error(`[download] ${videoId} failed`, {
        message: error instanceof Error ? error.message : String(error),
        stderr: error.stderr ?? extractorLog.slice(-MAX_LOG_LENGTH),
      });
      if (!res.headersSent) {
        res.status(responseStatus).json({
          error: responseStatus === 503 ? 'server_busy' : responseStatus === 504 ? 'download_timeout' : 'download_unavailable',
        });
      } else {
        res.destroy(error instanceof Error ? error : undefined);
      }
      logRequest('failed');
    };

    void (async () => {
      try {
        temporaryDirectory = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'lify-download-'));
        if (clientDisconnected) return;
        const outputTemplate = path.join(temporaryDirectory, '%(id)s.%(ext)s');
        const sourceUrl = `https://music.youtube.com/watch?v=${videoId}`;
        extractor = spawnProcess(downloaderPath, [
          '--format', AUDIO_FORMATS[profile],
          '--output', outputTemplate,
          '--no-part',
          '--no-continue',
          '--no-playlist',
          '--quiet',
          '--no-warnings',
          '--no-progress',
          ...(playerClients ? ['--extractor-args', `youtube:player_client=${playerClients}`] : []),
          ...(jsRuntime ? ['--js-runtimes', jsRuntime, '--remote-components', 'ejs:github'] : []),
          ...(cookiesPath ? ['--cookies', cookiesPath] : []),
          ...(!cookiesPath && cookiesFromBrowser ? ['--cookies-from-browser', cookiesFromBrowser] : []),
          '--',
          sourceUrl,
        ], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });

        const downloadFinished = new Promise((resolve, reject) => {
          extractor.stderr.on('data', (chunk) => {
            extractorLog = `${extractorLog}${chunk}`.slice(-MAX_LOG_LENGTH);
          });
          extractor.once('error', (error) => { spawnError = error; });
          extractor.once('close', (code) => {
            processFinished = true;
            clearTimeout(timeout);
            clearTimeout(forceKillTimer);
            if (clientDisconnected) {
              resolve(false);
              return;
            }
            if (downloadTimedOut) {
              reject(new StreamError('yt-dlp download timed out', 504));
              return;
            }
            if (spawnError) {
              reject(spawnError);
              return;
            }
            if (code !== 0) {
              const error = new Error(`yt-dlp download exited with code ${code}`);
              error.stderr = extractorLog;
              reject(error);
              return;
            }
            resolve(true);
          });
          timeout = setTimeout(() => {
            if (processFinished) return;
            downloadTimedOut = true;
            terminateExtractor();
          }, options.downloadTimeoutMs);
        });

        const succeeded = await downloadFinished;
        clearTimeout(timeout);
        clearTimeout(forceKillTimer);
        if (!succeeded || clientDisconnected) return;

        const entries = await fs.promises.readdir(temporaryDirectory, { withFileTypes: true });
        const outputFiles = entries.filter((entry) => entry.isFile() && entry.name.startsWith(`${videoId}.`));
        if (outputFiles.length !== 1) {
          throw new Error('yt-dlp did not produce exactly one audio file');
        }
        const outputPath = path.join(temporaryDirectory, outputFiles[0].name);
        const stat = await fs.promises.stat(outputPath);
        if (!stat.isFile() || stat.size <= 0) throw new Error('yt-dlp produced an empty audio file');

        const extension = path.extname(outputFiles[0].name).toLowerCase();
        const mimeTypes = {
          '.m4a': 'audio/mp4',
          '.mp4': 'audio/mp4',
          '.webm': 'audio/webm',
          '.opus': 'audio/opus',
          '.ogg': 'audio/ogg',
          '.mp3': 'audio/mpeg',
        };
        const contentType = mimeTypes[extension] || 'application/octet-stream';
        const filename = `${videoId}${extension}`;
        responseStatus = 200;
        res.status(200);
        res.setHeader('Content-Type', contentType);
        res.setHeader('Content-Length', stat.size);
        res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
        res.setHeader('Cache-Control', 'no-store, no-transform');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        await pipeline(fs.createReadStream(outputPath), res);
        logRequest('complete', { bytes: stat.size });
      } catch (error) {
        clearTimeout(timeout);
        clearTimeout(forceKillTimer);
        fail(error);
      } finally {
        clearTimeout(timeout);
        clearTimeout(forceKillTimer);
        await cleanupTemporaryDirectory();
        activeResolvers -= 1;
      }
    })();
  });

  // Serve um excerto curto, sem guardar o vídeo no disco nem no dispositivo.
  app.get('/canvas/:videoId', (req, res) => {
    const { videoId } = req.params;
    if (!VIDEO_ID_PATTERN.test(videoId)) return res.status(400).json({ error: 'invalid_video_id' });
    const cached = clipCache.get(videoId);
    if (cached && cached.expiresAt > Date.now()) {
      const range = parseClientRange(req.headers.range);
      if (range.requested && range.start >= cached.buffer.length) return res.status(416).set('Content-Range', `bytes */${cached.buffer.length}`).end();
      const end = range.end === null ? cached.buffer.length - 1 : Math.min(range.end, cached.buffer.length - 1);
      const body = range.requested ? cached.buffer.subarray(range.start, end + 1) : cached.buffer;
      res.set({ 'Content-Type': 'video/mp4', 'Accept-Ranges': 'bytes', 'Content-Length': String(body.length), 'Cache-Control': 'no-store' });
      if (range.requested) res.status(206).set('Content-Range', `bytes ${range.start}-${end}/${cached.buffer.length}`);
      return res.end(body);
    }
    clipCache.delete(videoId);
    if (activeClips >= 2) { res.setHeader('Retry-After', '2'); return res.status(503).json({ error: 'server_busy' }); }
    activeClips += 1;
    let child;
    let cancelled = false;
    let released = false;
    let timeout;
    const release = () => { if (!released) { released = true; activeClips -= 1; } clearTimeout(timeout); };
    res.once('close', () => { cancelled = true; if (child && child.exitCode === null) child.kill('SIGTERM'); release(); });
    const resolveCanvas = async () => {
      for (let attempt = 0; attempt < 4; attempt += 1) {
        if (cancelled) return null;
        const { promise, source } = resolveStream(videoId, 'canvas');
        if (source !== 'limited') return promise;
        await promise.catch(() => {});
        if (attempt < 3) await new Promise((resolve) => setTimeout(resolve, 750));
      }
      throw new StreamError('Too many stream resolutions in progress', 503);
    };
    resolveCanvas().then((stream) => {
      if (cancelled || !stream) return;
      if (!Number.isFinite(stream.duration) || stream.duration <= 0) throw new StreamError('Video duration unavailable', 502);
      const start = stream.duration / 2;
      // O proxy limita cada pedido upstream a um bloco e permite ao FFmpeg procurar
      // no ficheiro sem transferir toda a parte anterior do vídeo.
      const address = req.socket.localAddress;
      const host = address.includes(':') ? `[${address}]` : address;
      const inputUrl = `http://${host}:${req.socket.localPort}/stream/${videoId}?profile=canvas`;
      child = spawnClipProcess(ffmpegPath, [
        '-hide_banner', '-loglevel', 'error', '-nostdin',
        '-ss', String(start), '-i', inputUrl, '-t', '8', '-an', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '24',
        '-movflags', 'frag_keyframe+empty_moov+default_base_moof', '-frag_duration', '1000000', '-f', 'mp4', 'pipe:1',
      ], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
      let errors = '';
      let clipBytes = 0;
      let clipChunks = [];
      child.stdout.on('data', (chunk) => {
        clipBytes += chunk.length;
        if (clipChunks && clipBytes <= 16 * 1024 * 1024) clipChunks.push(chunk);
        else clipChunks = null;
      });
      child.stderr.on('data', (data) => { errors = `${errors}${data}`.slice(-MAX_LOG_LENGTH); });
      child.once('error', (error) => {
        if (!cancelled) { logger.warn?.('[canvas] ffmpeg failed', error.message); if (!res.headersSent) res.status(502).json({ error: 'canvas_unavailable' }); else res.destroy(); }
        release();
      });
      child.stdout.once('data', () => { if (!cancelled && !res.headersSent) { res.type('video/mp4'); res.setHeader('Cache-Control', 'no-store'); } });
      child.stdout.pipe(res, { end: false });
      child.once('close', (code) => {
        if (!cancelled) {
          if (code === 0 && res.headersSent) {
            if (clipChunks) {
              clipCache.delete(videoId);
              clipCache.set(videoId, { buffer: Buffer.concat(clipChunks), expiresAt: Date.now() + 5 * 60_000 });
              while (clipCache.size > 6) clipCache.delete(clipCache.keys().next().value);
            }
            res.end();
          }
          else { logger.warn?.('[canvas] clip failed', { code, message: errors }); if (!res.headersSent) res.status(502).json({ error: 'canvas_unavailable' }); else res.destroy(); }
        }
        release();
      });
      timeout = setTimeout(() => { if (child?.exitCode === null) child.kill('SIGTERM'); }, options.extractorTimeoutMs);
    }).catch((error) => {
      if (!cancelled) { if (error.statusCode === 503) res.setHeader('Retry-After', '2'); res.status(error.statusCode || 502).json({ error: 'canvas_unavailable' }); }
      release();
    });
  });

  app.get('/stream/:videoId', (req, res) => {
    const { videoId } = req.params;
    if (!VIDEO_ID_PATTERN.test(videoId)) {
      res.status(400).json({ error: 'invalid_video_id' });
      return;
    }
    const profile = req.query.profile ?? 'standard';
    if (typeof profile !== 'string' || !Object.hasOwn(STREAM_FORMATS, profile)) {
      res.status(400).json({ error: 'invalid_playback_profile' });
      return;
    }

    const requestStartedAt = Date.now();
    let cancelled = false;
    let upstreamRequest;
    let upstreamResponse;
    let upstreamTimer;
    let resolutionSource = 'miss';
    let resolver = null;
    let resolveMs = 0;
    let resolutionCompletedAt = requestStartedAt;
    let resolutionWaitMs = 0;
    let upstreamMs = null;
    let firstByteMs = null;
    let responseStatus = 502;
    let chunksRequested = 0;
    let logged = false;

    const logRequest = (event) => {
      if (logged) return;
      logged = true;
      logger.info(`[stream] ${JSON.stringify({
        event,
        videoId,
        profile,
        resolutionSource,
        resolver,
        resolveMs,
        resolutionWaitMs,
        upstreamMs,
        firstByteMs,
        chunks: chunksRequested,
        chunkBytes: resolver === 'innertube' ? options.upstreamChunkBytes : null,
        totalMs: Date.now() - requestStartedAt,
        status: responseStatus,
      })}`);
    };

    const fail = (error, stage) => {
      if (cancelled || res.writableEnded || res.destroyed) return;
      cancelled = true;
      clearTimeout(upstreamTimer);
      upstreamRequest?.destroy();
      upstreamResponse?.destroy();
      responseStatus = error.statusCode || 502;
      logger.error(`[stream] ${videoId} ${stage} failed`, {
        message: error instanceof Error ? error.message : String(error),
        stderr: error.stderr,
      });
      if (!res.headersSent) {
        res.status(responseStatus).json({
          error: responseStatus === 503 ? 'server_busy' : responseStatus === 504 ? 'stream_timeout' : 'stream_unavailable',
        });
      } else {
        res.destroy(error instanceof Error ? error : undefined);
      }
      logRequest('failed');
    };

    const resolved = resolveStream(videoId, profile);
    resolutionSource = resolved.source;
    if (resolutionSource === 'limited') res.setHeader('Retry-After', '2');

    const cacheKey = `${profile}:${videoId}`;
    let retriedWithYtdlp = false;

    // Proxy em blocos para o resolvedor Innertube: cada bloco é um pedido 'bytes=a-b' com no máximo
    // options.upstreamChunkBytes, escrito na mesma resposta ao app.
    const startChunked = (stream) => {
      const chunkBytes = options.upstreamChunkBytes;
      const range = parseClientRange(req.headers.range);
      const upstreamUrl = new URL(stream.url);
      const baseHeaders = { ...stream.httpHeaders };
      if (typeof req.headers['if-range'] === 'string') baseHeaders['If-Range'] = req.headers['if-range'];
      let total = null;
      let last = range.end; // último byte absoluto pedido (inclusivo); null = até ao fim
      let headersSent = false;

      const openBlock = (targetUrl, headers, redirectsLeft, onResponse) => {
        clearTimeout(upstreamTimer);
        upstreamTimer = setTimeout(() => {
          upstreamRequest?.destroy(new StreamError('Upstream response timed out', 504));
        }, options.upstreamTimeoutMs);
        upstreamRequest = requestUpstream(targetUrl, { headers, agent: upstreamAgent }, (response) => {
          const status = response.statusCode || 502;
          const location = response.headers.location;
          if ([301, 302, 303, 307, 308].includes(status) && location && !cancelled && !res.destroyed) {
            response.resume();
            let next;
            try {
              next = new URL(location, targetUrl);
            } catch {
              fail(new Error('Invalid upstream redirect'), 'upstream');
              return;
            }
            if (redirectsLeft <= 0 || next.protocol !== 'https:' || !next.hostname.endsWith('.googlevideo.com')) {
              fail(new Error('Unsupported upstream redirect'), 'upstream');
              return;
            }
            openBlock(next, headers, redirectsLeft - 1, onResponse);
            return;
          }
          clearTimeout(upstreamTimer);
          onResponse(response);
        });
        const current = upstreamRequest;
        current.once('error', (error) => fail(error, 'upstream'));
        current.setTimeout?.(options.upstreamTimeoutMs, () => {
          current.destroy(new StreamError('Upstream connection timed out', 504));
        });
        current.end();
      };

      const observeBlock = (response) => {
        response.on('data', () => {
          if (firstByteMs === null) firstByteMs = Date.now() - requestStartedAt;
        });
        response.setTimeout?.(options.upstreamInactivityTimeoutMs, () => {
          response.destroy(new StreamError('Upstream audio stalled', 504));
        });
        response.once('error', (error) => fail(error, 'upstream'));
      };

      const requestBlock = (from) => {
        let to = from + chunkBytes - 1;
        if (last !== null) to = Math.min(to, last);
        chunksRequested += 1;
        openBlock(upstreamUrl, { ...baseHeaders, Range: `bytes=${from}-${to}` }, 3, (response) => onBlock(response, from));
      };

      const onBlock = (response, from) => {
        upstreamResponse = response;
        if (cancelled || res.destroyed) {
          response.destroy();
          return;
        }
        const status = response.statusCode || 502;

        if (status === 403 || status === 410) {
          response.resume();
          if (!headersSent && !retriedWithYtdlp) {
            retryWithYtdlp(status);
            return;
          }
          cache.delete(cacheKey);
          preferYtdlpFor(cacheKey);
          logger.warn?.(`[stream] ${videoId} upstream ${status} on a later Innertube block; next request will use yt-dlp`);
          fail(new Error(`Upstream returned ${status} at byte ${from}`), 'upstream');
          return;
        }

        if (status === 200 && from === 0 && !headersSent) {
          // O upstream ignorou Range: o corpo é o ficheiro completo, enviado como 200.
          upstreamMs = Date.now() - resolutionCompletedAt;
          res.setHeader('Server-Timing', `resolution;dur=${resolutionWaitMs}, upstream;dur=${upstreamMs}`);
          for (const name of FORWARDED_RESPONSE_HEADERS) {
            const value = response.headers[name];
            if (value !== undefined) res.setHeader(name, value);
          }
          res.setHeader('Cache-Control', 'no-store, no-transform');
          res.setHeader('X-Content-Type-Options', 'nosniff');
          responseStatus = 200;
          res.status(200);
          headersSent = true;
          observeBlock(response);
          response.pipe(res);
          return;
        }

        const match = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(response.headers['content-range'] ?? '');
        if (status !== 206 || !match || Number(match[1]) !== from || Number(match[2]) < from || Number(match[2]) >= Number(match[3])) {
          response.resume();
          fail(new Error(`Unexpected upstream block response (${status})`), 'upstream');
          return;
        }
        const blockEnd = Number(match[2]);
        const blockTotal = Number(match[3]);
        if (total === null) {
          total = blockTotal;
          last = range.end === null ? total - 1 : Math.min(range.end, total - 1);
          if (range.start > last) {
            response.resume();
            fail(new Error('Requested range is outside the audio'), 'upstream');
            return;
          }
          for (const name of FORWARDED_RESPONSE_HEADERS) {
            if (name === 'content-range' || name === 'content-length') continue;
            const value = response.headers[name];
            if (value !== undefined) res.setHeader(name, value);
          }
          res.setHeader('Cache-Control', 'no-store, no-transform');
          res.setHeader('X-Content-Type-Options', 'nosniff');
          if (range.requested) {
            res.setHeader('Content-Range', `bytes ${range.start}-${last}/${total}`);
            res.setHeader('Content-Length', String(last - range.start + 1));
          } else {
            res.setHeader('Content-Length', String(total));
          }
          responseStatus = range.requested ? 206 : 200;
          res.status(responseStatus);
          headersSent = true;
          upstreamMs = Date.now() - resolutionCompletedAt;
          res.setHeader('Server-Timing', `resolution;dur=${resolutionWaitMs}, upstream;dur=${upstreamMs}`);
        } else if (blockTotal !== total) {
          response.resume();
          fail(new Error('Upstream audio size changed between blocks'), 'upstream');
          return;
        }

        const expected = blockEnd - from + 1;
        let received = 0;
        response.on('data', (chunk) => {
          received += chunk.length;
        });
        observeBlock(response);
        response.once('end', () => {
          if (received !== expected) {
            fail(new Error(`Upstream block ended early (${received}/${expected} bytes)`), 'upstream');
            return;
          }
          if (cancelled || res.destroyed) return;
          const next = blockEnd + 1;
          if (next > last) {
            res.end();
            return;
          }
          requestBlock(next);
        });
        response.pipe(res, { end: false });
      };

      requestBlock(range.start);
    };

    const startStream = (stream) => {
      if (cancelled || res.destroyed) return;
      resolver = stream.resolver;
      resolveMs = stream.resolveMs;
      resolutionCompletedAt = Date.now();
      resolutionWaitMs = resolutionCompletedAt - requestStartedAt;
      if (resolver === 'innertube') {
        startChunked(stream);
        return;
      }
      const clientRange = typeof req.headers.range === 'string';
      const upstreamHeaders = { ...stream.httpHeaders };
      // Sem Range do cliente, o googlevideo recusa URLs do Innertube (403): pede-se 'bytes=0-' ao upstream.
      upstreamHeaders.Range = clientRange ? req.headers.range : 'bytes=0-';
      if (typeof req.headers['if-range'] === 'string') upstreamHeaders['If-Range'] = req.headers['if-range'];

      try {
        const startUpstreamTimer = () => {
          clearTimeout(upstreamTimer);
          upstreamTimer = setTimeout(() => {
            upstreamRequest?.destroy(new StreamError('Upstream response timed out', 504));
          }, options.upstreamTimeoutMs);
        };
        const openUpstream = (targetUrl, redirectsLeft) => {
          startUpstreamTimer();
          upstreamRequest = requestUpstream(targetUrl, { headers: upstreamHeaders, agent: upstreamAgent }, (response) => {
            const status = response.statusCode || 502;
            const location = response.headers.location;
            if ([301, 302, 303, 307, 308].includes(status) && location && !cancelled && !res.destroyed) {
              response.resume();
              let next;
              try {
                next = new URL(location, targetUrl);
              } catch {
                fail(new Error('Invalid upstream redirect'), 'upstream');
                return;
              }
              if (redirectsLeft <= 0 || next.protocol !== 'https:' || !next.hostname.endsWith('.googlevideo.com')) {
                fail(new Error('Unsupported upstream redirect'), 'upstream');
                return;
              }
              openUpstream(next, redirectsLeft - 1);
              return;
            }
            if ((status === 403 || status === 410) && !cancelled && !res.destroyed) {
              if (retriedWithYtdlp) {
                response.resume();
                fail(new Error(`Upstream returned ${status} after yt-dlp retry`), 'upstream');
                return;
              }
              response.resume();
              retryWithYtdlp(status);
              return;
            }
            clearTimeout(upstreamTimer);
            upstreamResponse = response;
            upstreamMs = Date.now() - resolutionCompletedAt;
            res.setHeader('Server-Timing', `resolution;dur=${resolutionWaitMs}, upstream;dur=${upstreamMs}`);
            if (cancelled || res.destroyed) {
              response.destroy();
              return;
            }
            // Cliente sem Range: o 206 de 'bytes=0-' é entregue como 200 completo, sem content-range.
            const stripRange = !clientRange && status === 206;
            for (const name of FORWARDED_RESPONSE_HEADERS) {
              if (stripRange && name === 'content-range') continue;
              const value = response.headers[name];
              if (value !== undefined) res.setHeader(name, value);
            }
            res.setHeader('Cache-Control', 'no-store, no-transform');
            res.setHeader('X-Content-Type-Options', 'nosniff');
            responseStatus = stripRange ? 200 : status;
            res.status(responseStatus);
            response.once('data', () => {
              if (firstByteMs === null) firstByteMs = Date.now() - requestStartedAt;
            });
            response.setTimeout?.(options.upstreamInactivityTimeoutMs, () => {
              response.destroy(new StreamError('Upstream audio stalled', 504));
            });
            response.once('error', (error) => fail(error, 'upstream'));
            response.once('aborted', () => fail(new StreamError('Upstream audio was interrupted'), 'upstream'));
            const contentLength = Number(response.headers['content-length']);
            const expectedBytes = response.headers['content-length'] !== undefined && Number.isSafeInteger(contentLength) && contentLength >= 0
              ? contentLength
              : null;
            let receivedBytes = 0;
            response.on('data', (chunk) => { receivedBytes += chunk.length; });
            response.once('end', () => {
              if (cancelled || res.destroyed) return;
              if (expectedBytes !== null && receivedBytes !== expectedBytes) {
                fail(new StreamError(`Upstream audio ended early (${receivedBytes}/${expectedBytes} bytes)`), 'upstream');
                return;
              }
              res.end();
            });
            response.pipe(res, { end: false });
          });
          const current = upstreamRequest;
          current.once('error', (error) => fail(error, 'upstream'));
          current.setTimeout?.(options.upstreamTimeoutMs, () => {
            current.destroy(new StreamError('Upstream connection timed out', 504));
          });
          current.end();
        };
        openUpstream(new URL(stream.url), 3);
      } catch (error) {
        fail(error, 'upstream');
      }
    };

    // 403/410 antes de enviar bytes: renova a URL via yt-dlp uma única vez.
    const retryWithYtdlp = (status) => {
      retriedWithYtdlp = true;
      clearTimeout(upstreamTimer);
      logger.warn?.(`[stream] ${videoId} upstream ${status} on ${resolver} URL, retrying with yt-dlp`);
      refreshWithYtdlp(cacheKey, videoId, profile, resolver === 'ytdlp')
        .then(startStream)
        .catch((error) => fail(error, 'resolver'));
    };

    resolved.promise.then(startStream).catch((error) => fail(error, 'resolver'));

    res.once('finish', () => logRequest('complete'));
    req.once('aborted', () => {
      cancelled = true;
      clearTimeout(upstreamTimer);
      upstreamRequest?.destroy();
      upstreamResponse?.destroy();
    });
    res.once('close', () => {
      if (!res.writableEnded) {
        cancelled = true;
        clearTimeout(upstreamTimer);
        upstreamRequest?.destroy();
        upstreamResponse?.destroy();
      }
    });
  });

  // Pré-resolve a faixa seguinte sem transmitir áudio; a reprodução usa o cache.
  app.get('/prefetch/:videoId', (req, res) => {
    const { videoId } = req.params;
    if (!VIDEO_ID_PATTERN.test(videoId)) {
      res.status(400).json({ error: 'invalid_video_id' });
      return;
    }
    const profile = req.query.profile ?? 'standard';
    if (typeof profile !== 'string' || !Object.hasOwn(AUDIO_FORMATS, profile)) {
      res.status(400).json({ error: 'invalid_playback_profile' });
      return;
    }

    const { promise, source } = resolveStream(videoId, profile);
    promise.catch((error) => logger.error?.(`[prefetch] ${videoId} failed`, error.message));
    res.status(202).json({ status: source });
  });

  return app;
}

const app = createApp();
module.exports = { app, createApp, chooseCanvasFormat };

if (require.main === module) {
  const port = Number(process.env.PORT) || 4000;
  getInnertubeSession().then(
    () => console.log('[stream] Innertube session ready'),
    (error) => console.error('[stream] Innertube warm-up failed', error.message),
  );
  app.listen(port, process.env.HOST || '0.0.0.0', () => {
    console.log(`[stream] The server is online on port ${port}`);
  });
}
