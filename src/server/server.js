const http = require('http');
const https = require('https');
const url = require('url');
const fs = require('fs');
const path = require('path');
const os = require('os');
const dgram = require('dgram');
const crypto = require('crypto');
const { spawn, execFile } = require('child_process');
const EventEmitter = require('events');

const PORT = process.env.PORT || 54321;
const HOME = process.env.HOME || '/tmp';
const APP_DATA_DIR = path.join(HOME, 'Library', 'Application Support', 'SpotifyYTMusic');
const CACHE_DIR = path.join(HOME, 'Library', 'Caches', 'SpotifyYTMusic', 'tracks');
const HLS_CACHE_DIR = path.join(HOME, 'Library', 'Caches', 'SpotifyYTMusic', 'hls');
const DOWNLOADS_DIR = path.join(APP_DATA_DIR, 'downloads');

// Ensure directories exist
fs.mkdirSync(APP_DATA_DIR, { recursive: true });
fs.mkdirSync(CACHE_DIR, { recursive: true });
fs.mkdirSync(HLS_CACHE_DIR, { recursive: true });
fs.mkdirSync(DOWNLOADS_DIR, { recursive: true });

// Clean up stale partial files and incomplete HLS dirs from previous crashes/restarts
try {
  for (const dir of [CACHE_DIR, DOWNLOADS_DIR]) {
    for (const f of fs.readdirSync(dir)) {
      if (f.endsWith('.downloading.mp3')) {
        try { fs.unlinkSync(path.join(dir, f)); } catch (e) {}
      }
    }
  }
  for (const entry of fs.readdirSync(HLS_CACHE_DIR)) {
    const full = path.join(HLS_CACHE_DIR, entry);
    if (fs.statSync(full).isDirectory() && !fs.existsSync(path.join(full, '.complete'))) {
      try { fs.rmSync(full, { recursive: true, force: true }); } catch (e) {}
    }
  }
} catch (e) {}

const FAVORITES_FILE = path.join(APP_DATA_DIR, 'favorites.json');
const PLAYLISTS_FILE = path.join(APP_DATA_DIR, 'playlists.json');
const HISTORY_FILE = path.join(APP_DATA_DIR, 'history.json');
const SETTINGS_FILE = path.join(APP_DATA_DIR, 'settings.json');
const ACCOUNT_FILE = path.join(APP_DATA_DIR, 'account.json');
const PLAYBACK_FILE = path.join(APP_DATA_DIR, 'playback.json');
const DOWNLOADS_FILE = path.join(APP_DATA_DIR, 'downloads.json');
const DISLIKED_FILE = path.join(APP_DATA_DIR, 'disliked.json');
const ARTISTS_FILE = path.join(APP_DATA_DIR, 'artists.json');
const WATCHED_SHORTS_FILE = path.join(APP_DATA_DIR, 'watched_shorts.json');

// Initialize data files if not present
function initFile(filePath, defaultData) {
  if (!fs.existsSync(filePath)) {
    fs.writeFileSync(filePath, JSON.stringify(defaultData, null, 2));
  }
}
initFile(FAVORITES_FILE, []);
initFile(PLAYBACK_FILE, null);
initFile(DOWNLOADS_FILE, []);
initFile(DISLIKED_FILE, []);
initFile(ARTISTS_FILE, []);
initFile(WATCHED_SHORTS_FILE, { ids: [], titles: [] });
initFile(PLAYLISTS_FILE, [
  {
    id: 'pl-favorites',
    name: 'Liked Songs',
    description: 'Your favorite tracks',
    isSpecial: true,
    cover: 'linear-gradient(135deg, #333333, #111111)',
    tracks: []
  },
  {
    id: 'pl-chill',
    name: 'Lo-Fi Chill & Focus',
    description: 'Relaxing beats to code and study to',
    cover: 'linear-gradient(135deg, #222222, #444444)',
    tracks: []
  },
  {
    id: 'pl-workout',
    name: 'Energy Boost & Gym',
    description: 'High energy beats for workouts',
    cover: 'linear-gradient(135deg, #555555, #111111)',
    tracks: []
  }
]);
initFile(HISTORY_FILE, []);
initFile(SETTINGS_FILE, { bitrate: 'low', volume: 0.8, repeat: 'off', shuffle: false, theme: 'dark' });
initFile(ACCOUNT_FILE, {
  connected: false,
  channelName: '',
  channelHandle: '',
  channelId: '',
  avatar: '',
  cookiesPath: '',
  preferences: {
    mood: 'all',
    favoriteGenres: ['Pop', 'Chill & Lo-Fi', 'Rock & Indie', 'Electronic / EDM'],
    favoriteArtists: ['The Weeknd', 'Daft Punk', 'Queen'],
    listeningPace: 'balanced'
  }
});

function readJSON(filePath, fallback = {}) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (e) {
    return fallback;
  }
}

function writeJSON(filePath, data) {
  try {
    fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
  } catch (e) {
    console.error(`Error writing ${filePath}:`, e);
  }
}

// Resolve bundled self-contained binaries first (zero external dependencies)
function findExecutable(name) {
  const candidates = [];
  if (process.env.SPOTYTUBE_BIN_DIR) {
    candidates.push(path.join(process.env.SPOTYTUBE_BIN_DIR, name));
  }
  candidates.push(
    path.join(__dirname, '..', 'bin', name),
    path.join(__dirname, '..', '..', 'vendor', 'bin', name),
    `/opt/homebrew/bin/${name}`,
    `/usr/local/bin/${name}`,
    `/usr/bin/${name}`
  );
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return name;
}

const YTDLP_BIN = findExecutable('yt-dlp');
const FFMPEG_BIN = findExecutable('ffmpeg');
const IS_SELF_CONTAINED = YTDLP_BIN.includes('/bin/yt-dlp') &&
  FFMPEG_BIN.includes('/bin/ffmpeg') &&
  (YTDLP_BIN.includes('/Resources/bin/') || YTDLP_BIN.includes('/vendor/bin/'));

console.log(`Using node:   ${process.execPath}`);
console.log(`Using yt-dlp: ${YTDLP_BIN}`);
console.log(`Using ffmpeg: ${FFMPEG_BIN}`);
console.log(`Self-contained runtime: ${IS_SELF_CONTAINED}`);

const searchCache = new Map();
const urlCache = new Map();

function formatDuration(sec) {
  if (!sec || isNaN(sec)) return '3:30';
  sec = Math.floor(sec);
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${s < 10 ? '0' : ''}${s}`;
}

function cleanTrackInfo(rawTitle, uploader) {
  let title = rawTitle || 'Unknown Track';
  let artist = uploader || 'Unknown Artist';

  const cleanPatterns = [
    /\s*\[Official\s*(Music\s*)?Video\]/gi,
    /\s*\(Official\s*(Music\s*)?Video\)/gi,
    /\s*\[Official\s*Audio\]/gi,
    /\s*\(Official\s*Audio\)/gi,
    /\s*\[Audio\]/gi,
    /\s*\(Audio\)/gi,
    /\s*\[Visualizer\]/gi,
    /\s*\(Visualizer\)/gi,
    /\s*\[Lyrics\]/gi,
    /\s*\(Lyrics\)/gi,
    /\s*\[HD\]/gi,
    /\s*\(HD\)/gi,
    /\s*\[4K\]/gi,
    /\s*\(4K\)/gi,
    /\s*\(Official\s*Lyric\s*Video\)/gi,
    /\s*\[Official\s*Lyric\s*Video\]/gi,
    /\s*ft\.\s*[^)]+/gi,
    /\s*feat\.\s*[^)]+/gi
  ];

  let cleaned = title;
  for (const p of cleanPatterns) {
    cleaned = cleaned.replace(p, '');
  }
  cleaned = cleaned.replace(/\s*\|\s*(Official\s*(Music\s*|Lyric\s*)?Video|Official\s*Audio|Lyrical\s*Video|Full\s*(Song|Video|Audio)|HD|4K).*$/gi, '');

  if (cleaned.includes(' - ')) {
    const parts = cleaned.split(' - ');
    if (parts.length >= 2) {
      artist = parts[0].trim();
      title = parts.slice(1).join(' - ').trim();
    }
  } else {
    title = cleaned.trim();
  }

  title = title.replace(/\s+/g, ' ').trim();
  artist = artist.replace(/ - Topic$/i, '').trim();

  return { title, artist };
}

function formatTrack(entry) {
  const id = entry.id;
  const rawTitle = entry.title || '';
  const uploader = entry.channel || entry.uploader || '';
  const { title, artist } = cleanTrackInfo(rawTitle, uploader);
  const duration = typeof entry.duration === 'number' ? entry.duration : 210;
  const thumbnail = `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;

  return {
    id,
    title,
    rawTitle,
    artist,
    duration,
    durationStr: formatDuration(duration),
    thumbnail,
    url: `https://www.youtube.com/watch?v=${id}`
  };
}

function parseDurationTextToSec(text) {
  if (!text) return 0;
  const parts = String(text).trim().split(':').map(n => parseInt(n, 10));
  if (parts.some(n => isNaN(n))) return 0;
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return parts[0] || 0;
}

function searchYouTubeInnerTube(query, limit = 20) {
  return new Promise((resolve) => {
    const payload = JSON.stringify({
      context: {
        client: {
          clientName: 'WEB',
          clientVersion: '2.20250501.00.00',
          hl: 'en',
          gl: 'US'
        }
      },
      query
    });

    const req = https.request({
      hostname: 'www.youtube.com',
      path: '/youtubei/v1/search?prettyPrint=false',
      method: 'POST',
      maxHeaderSize: 131072,
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(payload),
        'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
      },
      timeout: 7000
    }, (res) => {
      let body = '';
      res.on('data', chunk => { body += chunk; });
      res.on('end', () => {
        try {
          const json = JSON.parse(body);
          const entries = [];
          const seen = new Set();
          const walk = (node) => {
            if (!node || typeof node !== 'object' || entries.length >= limit + 6) return;
            if (node.videoRenderer && node.videoRenderer.videoId) {
              const vr = node.videoRenderer;
              const id = vr.videoId;
              if (!seen.has(id)) {
                seen.add(id);
                const rawTitle = (vr.title && vr.title.runs && vr.title.runs.map(r => r.text).join('')) ||
                  (vr.title && vr.title.simpleText) || '';
                const uploader = (vr.ownerText && vr.ownerText.runs && vr.ownerText.runs[0] && vr.ownerText.runs[0].text) ||
                  (vr.longBylineText && vr.longBylineText.runs && vr.longBylineText.runs[0] && vr.longBylineText.runs[0].text) || '';
                const durText = (vr.lengthText && (vr.lengthText.simpleText || (vr.lengthText.runs && vr.lengthText.runs[0] && vr.lengthText.runs[0].text))) || '';
                const duration = parseDurationTextToSec(durText);
                // Skip livestreams (no lengthText) or shorts (< 25s)
                if (rawTitle && duration > 25) {
                  entries.push({ id, title: rawTitle, channel: uploader, duration });
                }
              }
              return;
            }
            if (Array.isArray(node)) {
              for (const item of node) walk(item);
            } else {
              for (const key of Object.keys(node)) walk(node[key]);
            }
          };
          walk(json);
          resolve(entries.slice(0, limit));
        } catch (e) {
          resolve([]);
        }
      });
    });

    req.on('error', () => resolve([]));
    req.on('timeout', () => { try { req.destroy(); } catch (e) {} resolve([]); });
    req.write(payload);
    req.end();
  });
}

async function searchYouTube(query, limit = 20, bypassCache = false) {
  const cacheKey = `${query.toLowerCase().trim()}_${limit}`;
  if (!bypassCache && searchCache.has(cacheKey)) {
    const cached = searchCache.get(cacheKey);
    if (Date.now() - cached.time < 1000 * 60 * 15) {
      return cached.results;
    }
  }

  const disliked = readJSON(DISLIKED_FILE, []);
  const dislikedIds = new Set(disliked.map(t => t.id));

  // Primary: Ultra-fast (~350ms) pure HTTPS YouTube InnerTube search
  const fastEntries = await searchYouTubeInnerTube(query, limit);
  if (fastEntries.length > 0) {
    const results = fastEntries
      .filter(e => e && e.id && !dislikedIds.has(e.id) && e.duration > 25)
      .map(formatTrack);
    if (results.length > 0) {
      searchCache.set(cacheKey, { time: Date.now(), results });
      return results;
    }
  }

  // Fallback: yt-dlp flat-playlist search
  return new Promise((resolve) => {
    const args = [
      '-4',
      '--flat-playlist',
      '-J',
      '--default-search',
      'ytsearch',
      `ytsearch${limit}:${query}`
    ];

    execFile(YTDLP_BIN, args, { maxBuffer: 10 * 1024 * 1024 }, (err, stdout) => {
      if (err) {
        console.error('yt-dlp search error:', err.message);
        return resolve([]);
      }
      try {
        const data = JSON.parse(stdout);
        const entries = data.entries || [];
        const results = entries
          .filter(e => e && e.id && !dislikedIds.has(e.id) && (e.duration === undefined || e.duration > 20))
          .map(formatTrack);

        searchCache.set(cacheKey, { time: Date.now(), results });
        resolve(results);
      } catch (parseErr) {
        console.error('Error parsing search output:', parseErr);
        resolve([]);
      }
    });
  });
}

function getAudioStreamUrl(videoId) {
  return new Promise((resolve, reject) => {
    if (urlCache.has(videoId)) {
      const cached = urlCache.get(videoId);
      if (Date.now() - cached.time < 1000 * 60 * 60 * 3) {
        return resolve(cached.url);
      }
    }

    const youtubeUrl = `https://www.youtube.com/watch?v=${videoId}`;
    const primaryArgs = ['-g', '-f', 'ba/b', '--no-playlist', youtubeUrl];

    execFile(YTDLP_BIN, primaryArgs, { timeout: 15000 }, (err, stdout) => {
      let streamUrl = (stdout || '').trim().split('\n')[0];
      if (!err && streamUrl && streamUrl.startsWith('http')) {
        urlCache.set(videoId, { time: Date.now(), url: streamUrl });
        return resolve(streamUrl);
      }

      console.log(`Fallback URL extraction for ${videoId}...`);
      const fallbackArgs = [
        '-g',
        '-f',
        'ba/b',
        '--no-playlist',
        '--extractor-args',
        'youtube:player_client=android',
        youtubeUrl
      ];
      execFile(YTDLP_BIN, fallbackArgs, { timeout: 20000 }, (fErr, fStdout) => {
        let fStreamUrl = (fStdout || '').trim().split('\n')[0];
        if (!fErr && fStreamUrl && fStreamUrl.startsWith('http')) {
          urlCache.set(videoId, { time: Date.now(), url: fStreamUrl });
          return resolve(fStreamUrl);
        }
        reject(new Error(`Failed to extract audio stream URL for ${videoId}: ${err?.message || fErr?.message}`));
      });
    });
  });
}

// =============================================================================
// DOWNLOAD & OFFLINE PLAYBACK MANAGER
// =============================================================================

const activeDownloads = new Map(); // videoId -> Promise

function getDownloadedTracks() {
  const list = readJSON(DOWNLOADS_FILE, []);
  // Filter only those whose physical file exists on disk
  return list.filter(t => {
    const p = path.join(DOWNLOADS_DIR, `${t.id}.mp3`);
    return fs.existsSync(p) && fs.statSync(p).size > 10000;
  });
}

function isTrackDownloaded(videoId) {
  if (!videoId) return false;
  const p = path.join(DOWNLOADS_DIR, `${videoId}.mp3`);
  return fs.existsSync(p) && fs.statSync(p).size > 10000;
}

async function downloadTrack(track, bitrate = '192k') {
  const videoId = track.id;
  const destPath = path.join(DOWNLOADS_DIR, `${videoId}.mp3`);
  const cachePath = path.join(CACHE_DIR, `${videoId}.mp3`);

  // Already downloaded
  if (fs.existsSync(destPath) && fs.statSync(destPath).size > 10000) {
    const list = readJSON(DOWNLOADS_FILE, []);
    if (!list.some(t => t.id === videoId)) {
      list.push({ ...track, fileSize: fs.statSync(destPath).size, downloadedAt: Date.now() });
      writeJSON(DOWNLOADS_FILE, list);
    }
    return { success: true, alreadyDownloaded: true, path: destPath };
  }

  // Already in cache -> fast copy
  if (fs.existsSync(cachePath) && fs.statSync(cachePath).size > 100000) {
    fs.copyFileSync(cachePath, destPath);
    const stat = fs.statSync(destPath);
    const list = readJSON(DOWNLOADS_FILE, []);
    const updated = list.filter(t => t.id !== videoId);
    updated.push({ ...track, fileSize: stat.size, downloadedAt: Date.now() });
    writeJSON(DOWNLOADS_FILE, updated);
    console.log(`[Offline Download] Fast copied from cache for "${track.title}" (${stat.size} bytes)`);
    return { success: true, fromCache: true, path: destPath };
  }

  if (activeDownloads.has(videoId)) {
    return activeDownloads.get(videoId);
  }

  const p = new Promise((resolve, reject) => {
    try {
      const youtubeUrl = `https://www.youtube.com/watch?v=${videoId}`;
      const tmpDest = path.join(DOWNLOADS_DIR, `${videoId}.downloading.mp3`);

      const ytdlpArgs = [
        '-4',
        '--extractor-args', 'youtube:player_client=visionos,android;skip=hls',
        '-f', '140/251/ba[vcodec=none]/ba/b',
        '--no-playlist',
        '-o', '-',
        youtubeUrl
      ];
      const mp3Bitrate = (bitrate === 'low' || bitrate === '64k') ? '128k' : (bitrate === 'auto' ? '192k' : bitrate);
      const ytdlp = spawn(YTDLP_BIN, ytdlpArgs);
      const ffmpeg = spawn(FFMPEG_BIN, ['-v', 'error', '-i', 'pipe:0', '-vn', '-c:a', 'libmp3lame', '-b:a', mp3Bitrate, '-f', 'mp3', tmpDest]);

      let ytdlpCode = null;
      ytdlp.on('close', c => { ytdlpCode = c; });
      ytdlp.stderr.on('data', () => {});
      ffmpeg.stdin.on('error', () => {});
      ytdlp.stdout.pipe(ffmpeg.stdin);

      ffmpeg.on('close', code => {
        activeDownloads.delete(videoId);
        if (code === 0 && (ytdlpCode === null || ytdlpCode === 0) && fs.existsSync(tmpDest) && fs.statSync(tmpDest).size > 50000) {
          try { fs.renameSync(tmpDest, destPath); } catch (e) {}
          try { fs.copyFileSync(destPath, cachePath); } catch (e) {}

          const stat = fs.statSync(destPath);
          const list = readJSON(DOWNLOADS_FILE, []);
          const updated = list.filter(t => t.id !== videoId);
          updated.push({ ...track, fileSize: stat.size, downloadedAt: Date.now() });
          writeJSON(DOWNLOADS_FILE, updated);
          console.log(`[Offline Download Complete] "${track.title}" saved (${stat.size} bytes)`);
          resolve({ success: true, path: destPath });
        } else {
          try { if (fs.existsSync(tmpDest)) fs.unlinkSync(tmpDest); } catch (e) {}
          reject(new Error(`Download exited with code ${code}`));
        }
      });

      ffmpeg.on('error', err => {
        activeDownloads.delete(videoId);
        reject(err);
      });

      ytdlp.on('error', err => {
        activeDownloads.delete(videoId);
        reject(err);
      });
    } catch (err) {
      activeDownloads.delete(videoId);
      reject(err);
    }
  });

  activeDownloads.set(videoId, p);
  return p;
}

function removeDownloadedTrack(videoId) {
  const destPath = path.join(DOWNLOADS_DIR, `${videoId}.mp3`);
  try {
    if (fs.existsSync(destPath)) fs.unlinkSync(destPath);
  } catch (e) {}
  const list = readJSON(DOWNLOADS_FILE, []);
  const updated = list.filter(t => t.id !== videoId);
  writeJSON(DOWNLOADS_FILE, updated);
  return true;
}

// =============================================================================
// AMBIENT LIGHT: Dominant Color Extraction Engine & Thumbnail Proxy
// =============================================================================

const colorCache = new Map();

function hashColor(str) {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = str.charCodeAt(i) + ((hash << 5) - hash);
  }
  const c = (hash & 0x00FFFFFF).toString(16).toUpperCase();
  const hex = '#' + '00000'.substring(0, 6 - c.length) + c;
  const num = parseInt(hex.slice(1), 16);
  return {
    r: (num >> 16) & 255,
    g: (num >> 8) & 255,
    b: num & 255,
    hex,
    rgb: `${(num >> 16) & 255}, ${(num >> 8) & 255}, ${num & 255}`
  };
}

function extractDominantColorServer(videoId, thumbnailUrl) {
  return new Promise((resolve) => {
    if (!videoId) return resolve(hashColor('spotytube'));
    if (colorCache.has(videoId)) return resolve(colorCache.get(videoId));

    const imgUrl = thumbnailUrl || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
    execFile(FFMPEG_BIN, [
      '-i', imgUrl,
      '-vf', 'scale=8:8',
      '-f', 'rawvideo',
      '-pix_fmt', 'rgb24',
      '-'
    ], { encoding: 'buffer', timeout: 5000 }, (err, stdout) => {
      if (err || !stdout || stdout.length < 3) {
        const fallback = hashColor(videoId);
        colorCache.set(videoId, fallback);
        return resolve(fallback);
      }

      let best = null, maxScore = -1;
      let rSum = 0, gSum = 0, bSum = 0, count = 0;

      for (let i = 0; i < stdout.length; i += 3) {
        const r = stdout[i], g = stdout[i + 1], b = stdout[i + 2];
        const max = Math.max(r, g, b), min = Math.min(r, g, b);
        const lum = (max + min) / 2;
        rSum += r; gSum += g; bSum += b; count++;

        if (lum > 25 && lum < 235) {
          const sat = max === min ? 0 : (max - min) / (lum > 127 ? (510 - max - min) : (max + min));
          const score = sat * 2.2 + (lum / 255);
          if (score > maxScore) {
            maxScore = score;
            best = { r, g, b };
          }
        }
      }

      const resColor = best || (count > 0 ? {
        r: Math.round(rSum / count),
        g: Math.round(gSum / count),
        b: Math.round(bSum / count)
      } : hashColor(videoId));

      const hex = '#' + [resColor.r, resColor.g, resColor.b].map(x => x.toString(16).padStart(2, '0')).join('');
      const finalResult = {
        r: resColor.r,
        g: resColor.g,
        b: resColor.b,
        hex,
        rgb: `${resColor.r}, ${resColor.g}, ${resColor.b}`
      };
      colorCache.set(videoId, finalResult);
      resolve(finalResult);
    });
  });
}

// =============================================================================
// QUALITY PROFILES & RANGE FILE HELPER
// =============================================================================

function getQualityProfile(quality = 'auto') {
  const q = String(quality || 'auto').toLowerCase();
  if (q === 'low' || q === '64k' || q === 'fast') {
    return {
      key: 'low',
      ytFormat: '139/249/250/wa[vcodec=none]/ba[vcodec=none]/ba/b',
      aacBitrate: '64k',
      mp3Bitrate: '64k'
    };
  }
  if (q === '128k' || q === 'standard') {
    return {
      key: '128k',
      ytFormat: '140/251/250/ba[vcodec=none]/ba/b',
      aacBitrate: '128k',
      mp3Bitrate: '128k'
    };
  }
  if (q === '320k' || q === 'ultra') {
    return {
      key: '320k',
      ytFormat: '251/140/ba[vcodec=none]/ba/b',
      aacBitrate: '256k',
      mp3Bitrate: '320k'
    };
  }
  // 'auto' and '192k' / 'high' target crisp 192k High Quality!
  return {
    key: '192k',
    ytFormat: '251/140/ba[vcodec=none]/ba/b',
    aacBitrate: '192k',
    mp3Bitrate: '192k'
  };
}

function serveFileWithRange(req, res, filePath, contentType, extraHeaders = {}) {
  let stat;
  try {
    stat = fs.statSync(filePath);
  } catch (e) {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    return res.end('File not found');
  }

  const totalSize = stat.size;
  const etag = `"${totalSize}-${Math.floor(stat.mtimeMs)}"`;
  const lastModified = stat.mtime.toUTCString();
  const baseHeaders = {
    'Accept-Ranges': 'bytes',
    'Content-Type': contentType,
    'ETag': etag,
    'Last-Modified': lastModified,
    ...extraHeaders
  };

  if (req.method === 'HEAD') {
    res.writeHead(200, { ...baseHeaders, 'Content-Length': totalSize });
    return res.end();
  }

  const range = req.headers.range;
  if (range && range.startsWith('bytes=')) {
    const parts = range.replace(/^bytes=/, '').split('-');
    let start, end;
    if (parts[0] === '' && parts[1] !== '') {
      // Suffix range: bytes=-500
      const suffixLen = parseInt(parts[1], 10);
      if (isNaN(suffixLen) || suffixLen <= 0) {
        res.writeHead(416, { 'Content-Range': `bytes */${totalSize}` });
        return res.end();
      }
      start = Math.max(0, totalSize - suffixLen);
      end = totalSize - 1;
    } else {
      start = parseInt(parts[0], 10);
      end = parts[1] ? Math.min(parseInt(parts[1], 10), totalSize - 1) : totalSize - 1;
    }

    if (isNaN(start) || isNaN(end) || start < 0 || start >= totalSize || start > end) {
      res.writeHead(416, { 'Content-Range': `bytes */${totalSize}` });
      return res.end();
    }

    const chunkSize = (end - start) + 1;
    res.writeHead(206, {
      ...baseHeaders,
      'Content-Range': `bytes ${start}-${end}/${totalSize}`,
      'Content-Length': chunkSize
    });

    const stream = fs.createReadStream(filePath, { start, end });
    req.on('close', () => { try { stream.destroy(); } catch (e) {} });
    stream.on('error', () => { if (!res.writableEnded) res.end(); });
    return stream.pipe(res);
  }

  res.writeHead(200, { ...baseHeaders, 'Content-Length': totalSize });
  const stream = fs.createReadStream(filePath);
  req.on('close', () => { try { stream.destroy(); } catch (e) {} });
  stream.on('error', () => { if (!res.writableEnded) res.end(); });
  return stream.pipe(res);
}

// =============================================================================
// APPLE-NATIVE HLS STREAM ENGINE: Zero Mid-Song Restarts & Ultra-Fast Low Start
// =============================================================================

function pruneHlsCache(maxDirs = 40) {
  try {
    const dirs = fs.readdirSync(HLS_CACHE_DIR)
      .map(name => {
        const full = path.join(HLS_CACHE_DIR, name);
        try {
          const st = fs.statSync(full);
          return st.isDirectory() ? { name, full, mtime: st.mtimeMs } : null;
        } catch (e) { return null; }
      })
      .filter(Boolean)
      .sort((a, b) => b.mtime - a.mtime);

    for (let i = maxDirs; i < dirs.length; i++) {
      if (!hlsJobManager.isActiveDir(dirs[i].full)) {
        try { fs.rmSync(dirs[i].full, { recursive: true, force: true }); } catch (e) {}
      }
    }
  } catch (e) {}
}

// =============================================================================
// ZERO-PERMISSION IN-APP BEAT MAP DSP ENGINE (/api/beat-map)
// Computes 50 fps 3-band Biquad (Bass/Mid/Treble) + Beat Transient Punch directly
// from QELORA's own Music & Shorts audio in ~50-150ms — zero OS permission prompts!
// =============================================================================
const beatMapCache = new Map(); // videoId -> { id, fps, duration, complete, segCount, frames, time }
const beatMapInFlight = new Map(); // videoId -> Promise

function makeBiquad(kind, sampleRate, freq, q) {
  const fc = Math.max(20, Math.min(sampleRate * 0.45, freq));
  const w0 = (2 * Math.PI * fc) / sampleRate;
  const cosW = Math.cos(w0);
  const sinW = Math.sin(w0);
  const alpha = sinW / (2 * Math.max(0.25, q));
  const a0 = 1 + alpha;
  let b0 = 1, b1 = 0, b2 = 0;
  if (kind === 'lowpass') {
    b0 = ((1 - cosW) * 0.5) / a0;
    b1 = (1 - cosW) / a0;
    b2 = b0;
  } else if (kind === 'bandpass') {
    b0 = alpha / a0;
    b1 = 0;
    b2 = -b0;
  } else {
    b0 = ((1 + cosW) * 0.5) / a0;
    b1 = -(1 + cosW) / a0;
    b2 = b0;
  }
  return { b0, b1, b2, a1: (-2 * cosW) / a0, a2: (1 - alpha) / a0, z1: 0, z2: 0 };
}

function computeBeatFramesFromFloatPcm(pcmBuf, sampleRate = 12000, fps = 50) {
  const totalSamples = Math.floor(pcmBuf.length / 4);
  const hop = Math.max(64, Math.round(sampleRate / fps));
  const numFrames = Math.floor(totalSamples / hop);
  if (numFrames <= 0) return { duration: 0, frames: [] };

  const f32 = new Float32Array(pcmBuf.buffer, pcmBuf.byteOffset, totalSamples);
  const bassF = makeBiquad('lowpass', sampleRate, 155, 0.78);
  const midF = makeBiquad('bandpass', sampleRate, 880, 0.82);
  const trebF = makeBiquad('highpass', sampleRate, 3200, 0.707);

  let rollingPeak = 0.08;
  let rollingBassAvg = 0.02;
  let prevBass = 0;
  let smoothBass = 0, smoothMid = 0, smoothTreb = 0, beatStrength = 0;
  let framesSinceBeat = 100;
  const minBeatGapFrames = Math.max(4, Math.round(fps * 0.17));

  const frames = new Array(numFrames);
  const invHop = 1 / hop;

  for (let fi = 0; fi < numFrames; fi++) {
    const start = fi * hop;
    const end = start + hop;
    let bSum = 0, mSum = 0, tSum = 0;
    for (let i = start; i < end; i++) {
      const x = f32[i];
      if (!Number.isFinite(x)) continue;

      const by = bassF.b0 * x + bassF.z1;
      bassF.z1 = bassF.b1 * x - bassF.a1 * by + bassF.z2;
      bassF.z2 = bassF.b2 * x - bassF.a2 * by;

      const my = midF.b0 * x + midF.z1;
      midF.z1 = midF.b1 * x - midF.a1 * my + midF.z2;
      midF.z2 = midF.b2 * x - midF.a2 * my;

      const ty = trebF.b0 * x + trebF.z1;
      trebF.z1 = trebF.b1 * x - trebF.a1 * ty + trebF.z2;
      trebF.z2 = trebF.b2 * x - trebF.a2 * ty;

      bSum += by * by;
      mSum += my * my;
      tSum += ty * ty;
    }

    const bassRms = Math.sqrt(bSum * invHop);
    const midRms = Math.sqrt(mSum * invHop);
    const trebRms = Math.sqrt(tSum * invHop);
    const overall = bassRms * 0.52 + midRms * 0.33 + trebRms * 0.15;

    rollingPeak = Math.max(overall, rollingPeak * 0.996);
    const denom = Math.max(0.014, rollingPeak * 0.94);

    const nBass = Math.min(1, (bassRms * 1.48) / denom);
    const nMid = Math.min(1, (midRms * 1.38) / denom);
    const nTreb = Math.min(1, (trebRms * 1.65) / denom);

    rollingBassAvg = rollingBassAvg * 0.92 + bassRms * 0.08;
    const flux = Math.max(0, bassRms - prevBass);
    prevBass = bassRms;
    framesSinceBeat++;

    const thresh = Math.max(0.008, rollingBassAvg * 1.30);
    if (bassRms > thresh && flux > rollingBassAvg * 0.17 && framesSinceBeat >= minBeatGapFrames) {
      framesSinceBeat = 0;
      const punch = Math.min(1, Math.max(0.30, bassRms / Math.max(0.01, rollingBassAvg * 2.1)));
      beatStrength = Math.max(beatStrength, punch);
    } else {
      beatStrength *= 0.87;
      if (beatStrength < 0.004) beatStrength = 0;
    }

    smoothBass = nBass > smoothBass ? (smoothBass * 0.32 + nBass * 0.68) : (smoothBass * 0.82 + nBass * 0.18);
    smoothMid = nMid > smoothMid ? (smoothMid * 0.38 + nMid * 0.62) : (smoothMid * 0.84 + nMid * 0.16);
    smoothTreb = nTreb > smoothTreb ? (smoothTreb * 0.40 + nTreb * 0.60) : (smoothTreb * 0.85 + nTreb * 0.15);

    frames[fi] = [
      Math.round(Math.min(1, smoothBass) * 255),
      Math.round(Math.min(1, smoothMid) * 255),
      Math.round(Math.min(1, smoothTreb) * 255),
      Math.round(Math.min(1, beatStrength) * 255)
    ];
  }

  return { duration: totalSamples / sampleRate, frames };
}

function decodeInputPcmWithFfmpeg(ffmpegInputArgs, maxSec = 420) {
  return new Promise((resolve) => {
    const args = ['-v', 'error', ...ffmpegInputArgs, '-t', String(maxSec), '-vn', '-f', 'f32le', '-ac', '1', '-ar', '12000', 'pipe:1'];
    const proc = spawn(FFMPEG_BIN, args);
    const chunks = [];
    let totalBytes = 0;
    const MAX_BYTES = maxSec * 12000 * 4 + 65536;
    const timer = setTimeout(() => { try { proc.kill('SIGKILL'); } catch (e) {} }, 6000);

    proc.stdout.on('data', c => {
      if (totalBytes < MAX_BYTES) {
        chunks.push(c);
        totalBytes += c.length;
      }
    });
    proc.on('close', () => {
      clearTimeout(timer);
      if (totalBytes < 4096) return resolve(null);
      resolve(Buffer.concat(chunks, totalBytes));
    });
    proc.on('error', () => { clearTimeout(timer); resolve(null); });
  });
}

async function getOrComputeBeatMap(videoId, kind = 'song', preferredQuality = 'auto') {
  const existing = beatMapCache.get(videoId);
  if (existing && existing.complete && Date.now() - existing.time < 30 * 60 * 1000) {
    return existing;
  }

  // Locate best local or internal audio source
  const dlPath = path.join(DOWNLOADS_DIR, `${videoId}.mp3`);
  const mp3CachePath = path.join(CACHE_DIR, `${videoId}.mp3`);
  let inputArgs = null;
  let complete = false;
  let segCount = 0;

  if (kind !== 'short' && fs.existsSync(dlPath) && fs.statSync(dlPath).size > 50000) {
    inputArgs = ['-i', dlPath];
    complete = true;
  } else if (kind !== 'short' && fs.existsSync(mp3CachePath) && fs.statSync(mp3CachePath).size > 50000) {
    inputArgs = ['-i', mp3CachePath];
    complete = true;
  } else if (kind !== 'short') {
    const qTry = [preferredQuality === 'auto' ? '192k' : preferredQuality, '192k', '128k', '320k', 'low'];
    for (const q of qTry) {
      const hlsDir = path.join(HLS_CACHE_DIR, `${videoId}_${q}`);
      const plPath = path.join(hlsDir, 'playlist.m3u8');
      const donePath = path.join(hlsDir, '.complete');
      if (fs.existsSync(donePath) && fs.existsSync(plPath)) {
        inputArgs = ['-allowed_extensions', 'ALL', '-i', plPath];
        complete = true;
        break;
      }
      if (fs.existsSync(hlsDir)) {
        const segs = fs.readdirSync(hlsDir).filter(f => /^seg_\d+\.ts$/.test(f)).sort();
        if (segs.length > 0) {
          segCount = segs.length;
          // Reuse cached partial beatMap if no new segments arrived yet!
          if (existing && existing.segCount >= segCount && Date.now() - existing.time < 3000) {
            return existing;
          }
          const concatSpec = 'concat:' + segs.map(s => path.join(hlsDir, s)).join('|');
          inputArgs = ['-i', concatSpec];
          complete = false;
          break;
        }
      }
    }
  }

  // Short video OR uncached song fallback: use 300ms InnerTube low-bitrate audio stream through our 512KB chunked proxy!
  let usedStreamKey = `${videoId}_low`;
  if (!inputArgs) {
    const lowProfile = getQualityProfile('low');
    const url = await resolveDirectAudioUrl(videoId, lowProfile.ytFormat, usedStreamKey);
    if (!url) return existing || null;
    inputArgs = ['-i', `http://127.0.0.1:${PORT}/api/internal-proxy?key=${encodeURIComponent(usedStreamKey)}`];
    complete = true;
  }

  const key = `${videoId}_${segCount}_${complete ? 1 : 0}`;
  if (beatMapInFlight.has(key)) return beatMapInFlight.get(key);

  const work = (async () => {
    let pcm = await decodeInputPcmWithFfmpeg(inputArgs, kind === 'short' ? 95 : 420);
    if (!pcm && directUrlCache.has(`${videoId}_128k`) && usedStreamKey !== `${videoId}_128k`) {
      const altArgs = ['-i', `http://127.0.0.1:${PORT}/api/internal-proxy?key=${encodeURIComponent(`${videoId}_128k`)}`];
      pcm = await decodeInputPcmWithFfmpeg(altArgs, kind === 'short' ? 95 : 420);
    }
    if (!pcm) return existing || null;
    const { duration, frames } = computeBeatFramesFromFloatPcm(pcm, 12000, 50);
    const result = {
      id: videoId,
      fps: 50,
      duration: Math.round(duration * 100) / 100,
      complete,
      segCount,
      frames,
      time: Date.now()
    };
    beatMapCache.set(videoId, result);
    if (beatMapCache.size > 60) {
      const oldestKey = beatMapCache.keys().next().value;
      beatMapCache.delete(oldestKey);
    }
    return result;
  })();

  beatMapInFlight.set(key, work);
  try {
    return await work;
  } finally {
    beatMapInFlight.delete(key);
  }
}

// Track which Shorts queries were already used across requests so feeds stay endlessly fresh
const usedShortQueryIdxHistory = [];
const directUrlCache = new Map(); // `${videoId}_${quality}` -> { url, time }
const innerTubePlayerCache = new Map(); // videoId -> { formats, captionTracks, time }
const IOS_CLIENT_UA = 'com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)';

function resolveInnerTubePlayer(videoId) {
  const cached = innerTubePlayerCache.get(videoId);
  if (cached && Date.now() - cached.time < 1000 * 60 * 25) {
    return Promise.resolve(cached);
  }
  return new Promise((resolve) => {
    let settled = false;
    const finish = (val) => { if (!settled) { settled = true; resolve(val); } };
    const body = JSON.stringify({
      videoId,
      context: {
        client: {
          clientName: 'IOS',
          clientVersion: '20.10.4',
          deviceMake: 'Apple',
          deviceModel: 'iPhone16,2',
          osName: 'iPhone',
          osVersion: '18.3.2.22D82',
          hl: 'en',
          gl: 'US',
          userAgent: IOS_CLIENT_UA
        }
      }
    });
    const req = https.request('https://www.youtube.com/youtubei/v1/player?prettyPrint=false', {
      method: 'POST',
      family: 4,
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(body),
        'User-Agent': IOS_CLIENT_UA
      }
    }, (res) => {
      let data = '';
      res.on('data', c => data += c);
      res.on('end', () => {
        try {
          const j = JSON.parse(data);
          const af = (j.streamingData && j.streamingData.adaptiveFormats || [])
            .filter(f => f && f.url && f.mimeType && f.mimeType.startsWith('audio/'));
          const captionTracks = (j.captions && j.captions.playerCaptionsTracklistRenderer && j.captions.playerCaptionsTracklistRenderer.captionTracks) || [];
          if (af.length > 0 || captionTracks.length > 0) {
            const now = Date.now();
            const pickByItags = (order) => {
              for (const itag of order) {
                const hit = af.find(f => Number(f.itag) === itag);
                if (hit && hit.url) return hit.url;
              }
              return af[0] ? af[0].url : null;
            };
            // Populate ALL quality profiles into directUrlCache from ONE single ~300ms call!
            const lowUrl = pickByItags([249, 250, 140, 251, 139]);
            const midUrl = pickByItags([140, 251, 250, 249, 139]);
            const hqUrl  = pickByItags([251, 140, 250, 249, 139]);
            if (lowUrl) directUrlCache.set(`${videoId}_low`, { url: lowUrl, time: now });
            if (midUrl) directUrlCache.set(`${videoId}_128k`, { url: midUrl, time: now });
            if (hqUrl) {
              directUrlCache.set(`${videoId}_192k`, { url: hqUrl, time: now });
              directUrlCache.set(`${videoId}_320k`, { url: hqUrl, time: now });
            }
            const entry = { formats: af, captionTracks, time: now };
            innerTubePlayerCache.set(videoId, entry);
            return finish(entry);
          }
        } catch (e) {}
        finish(null);
      });
    });
    req.setTimeout(4500, () => { try { req.destroy(); } catch (e) {} finish(null); });
    req.on('error', () => finish(null));
    req.write(body);
    req.end();
  });
}

async function resolveDirectAudioUrl(videoId, ytFormat, cacheKey) {
  const cached = directUrlCache.get(cacheKey);
  if (cached && Date.now() - cached.time < 1000 * 60 * 25) {
    return cached.url;
  }
  // Fast Path (~300ms!): Direct InnerTube iOS player API resolves all bitrates in one shot
  await resolveInnerTubePlayer(videoId);
  const fastHit = directUrlCache.get(cacheKey);
  if (fastHit && fastHit.url) {
    return fastHit.url;
  }
  // Fallback: yt-dlp extraction if InnerTube ever returned no audio formats
  return new Promise((resolve) => {
    const youtubeUrl = `https://www.youtube.com/watch?v=${videoId}`;
    execFile(YTDLP_BIN, [
      '-4',
      '--extractor-args', 'youtube:player_client=visionos;skip=hls',
      '-f', ytFormat,
      '--no-playlist',
      '-g',
      youtubeUrl
    ], { timeout: 12000 }, (err, stdout) => {
      const directUrl = (stdout || '').trim().split('\n')[0];
      if (!err && directUrl && directUrl.startsWith('http')) {
        directUrlCache.set(cacheKey, { url: directUrl, time: Date.now() });
        return resolve(directUrl);
      }
      resolve(null);
    });
  });
}

class HlsJob extends EventEmitter {
  constructor(videoId, quality = 'low', seekTime = 0) {
    super();
    this.videoId = videoId;
    this.profile = getQualityProfile(quality);
    this.seekTime = Math.max(0, Math.floor(seekTime || 0));
    this.jobKey = this.seekTime > 0 ? `${videoId}_${this.profile.key}_t${this.seekTime}` : `${videoId}_${this.profile.key}`;
    this.jobDir = path.join(HLS_CACHE_DIR, this.jobKey);
    this.playlistPath = path.join(this.jobDir, 'playlist.m3u8');
    this.completeMarker = path.join(this.jobDir, '.complete');
    this.isStarted = false;
    this.isReady = false;
    this.isDone = false;
    this.failed = false;
    this.aborted = false;
    this.startedAt = Date.now();
    this.ytdlp = null;
    this.ffmpeg = null;
    this.readyWaiters = [];
  }

  hasCompleteCache() {
    return this.seekTime === 0 && fs.existsSync(this.completeMarker) && fs.existsSync(this.playlistPath);
  }

  getBufferProgress() {
    const complete = this.hasCompleteCache();
    let bufferedSeconds = 0;
    try {
      if (fs.existsSync(this.playlistPath)) {
        const content = fs.readFileSync(this.playlistPath, 'utf8');
        const matches = content.matchAll(/#EXTINF:([0-9.]+)/g);
        for (const m of matches) {
          bufferedSeconds += parseFloat(m[1]) || 0;
        }
        if (content.includes('#EXT-X-ENDLIST')) {
          return { bufferedSeconds, complete: true };
        }
      }
    } catch (e) {}
    return { bufferedSeconds, complete };
  }

  resolveReady(ok) {
    if (ok) this.isReady = true;
    const waiters = this.readyWaiters.splice(0);
    for (const fn of waiters) {
      try { fn(ok); } catch (e) {}
    }
  }

  waitUntilReady(timeoutMs = 18000) {
    if (this.isReady || this.hasCompleteCache()) {
      this.isReady = true;
      return Promise.resolve(true);
    }
    if (this.isDone) {
      return Promise.resolve(fs.existsSync(this.playlistPath));
    }
    return new Promise((resolve) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          resolve(fs.existsSync(this.playlistPath));
        }
      }, timeoutMs);
      this.readyWaiters.push((ok) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve(ok);
        }
      });
    });
  }

  abort() {
    this.aborted = true;
    try { if (this.ytdlp && !this.ytdlp.killed) this.ytdlp.kill('SIGTERM'); } catch (e) {}
    try { if (this.ffmpeg && !this.ffmpeg.killed) this.ffmpeg.kill('SIGTERM'); } catch (e) {}
    this.resolveReady(false);
  }

  start() {
    if (this.isStarted) return;
    this.isStarted = true;

    if (this.hasCompleteCache()) {
      this.isReady = true;
      this.isDone = true;
      try { fs.utimesSync(this.jobDir, new Date(), new Date()); } catch (e) {}
      this.resolveReady(true);
      return;
    }

    // Prepare clean HLS directory
    try { fs.rmSync(this.jobDir, { recursive: true, force: true }); } catch (e) {}
    fs.mkdirSync(this.jobDir, { recursive: true });

    // Always try fast ~300ms InnerTube direct stream pipeline first (automatically falls back to yt-dlp pipe if needed!)
    this.runSeekPipeline();
  }

  async runSeekPipeline() {
    if (this.aborted) return;
    const t0 = Date.now();
    const cacheKey = `${this.videoId}_${this.profile.key}`;
    const directUrl = await resolveDirectAudioUrl(this.videoId, this.profile.ytFormat, cacheKey);
    if (this.aborted) return;

    if (!directUrl) {
      return this.runPipeline(false);
    }

    const proxyUrl = `http://127.0.0.1:${PORT}/api/internal-proxy?key=${encodeURIComponent(cacheKey)}`;
    const isLowFastStart = (this.profile.key === 'low');

    const ffmpegArgs = [
      '-v', 'error',
      '-reconnect', '1',
      '-reconnect_streamed', '1',
      '-reconnect_delay_max', '2'
    ];
    if (this.seekTime > 0) {
      ffmpegArgs.push('-ss', String(this.seekTime));
    }
    ffmpegArgs.push(
      '-i', proxyUrl,
      '-vn',
      '-c:a', 'aac',
      '-b:a', this.profile.aacBitrate,
      '-ac', '2',
      '-ar', '44100',
      '-f', 'hls',
      '-hls_init_time', '1',
      '-hls_time', isLowFastStart ? '2' : '3',
      '-hls_list_size', '0',
      '-hls_playlist_type', 'event',
      '-hls_flags', 'temp_file',
      '-hls_segment_filename', path.join(this.jobDir, 'seg_%04d.ts'),
      this.playlistPath
    );

    const ffmpeg = spawn(FFMPEG_BIN, ffmpegArgs);
    this.ffmpeg = ffmpeg;
    let ffmpegErr = '';
    ffmpeg.stderr.on('data', d => { ffmpegErr += d.toString().slice(-400); });

    const pollTimer = setInterval(() => {
      if (this.aborted || this.isReady) {
        clearInterval(pollTimer);
        return;
      }
      try {
        if (fs.existsSync(this.playlistPath)) {
          const content = fs.readFileSync(this.playlistPath, 'utf8');
          if (content.includes('#EXTINF:')) {
            clearInterval(pollTimer);
            const elapsed = ((Date.now() - t0) / 1000).toFixed(2);
            console.log(`[HLS Seek Ready] ${this.jobKey} first segment at t=${this.seekTime}s in ${elapsed}s`);
            this.resolveReady(true);
          }
        }
      } catch (e) {}
    }, 40);

    const onFinish = (code) => {
      clearInterval(pollTimer);
      if (this.aborted) {
        this.isDone = true;
        this.resolveReady(false);
        this.emit('done');
        return;
      }
      const hasPlaylist = fs.existsSync(this.playlistPath);
      const playlistText = hasPlaylist ? fs.readFileSync(this.playlistPath, 'utf8') : '';
      const hasSegments = playlistText.includes('#EXTINF:');

      if (!hasSegments) {
        // Direct URL failed or expired — invalidate cache and fallback to yt-dlp pipe
        directUrlCache.delete(cacheKey);
        console.warn(`[HLS Seek Fallback] ${this.jobKey} direct seek failed (${code}: ${ffmpegErr.trim()}), falling back to yt-dlp pipe`);
        try { fs.rmSync(this.jobDir, { recursive: true, force: true }); } catch (e) {}
        fs.mkdirSync(this.jobDir, { recursive: true });
        this.runPipeline(false);
        return;
      }

      if (this.seekTime === 0 && code === 0 && hasSegments && playlistText.includes('#EXT-X-ENDLIST')) {
        try { fs.writeFileSync(this.completeMarker, String(Date.now())); } catch (e) {}
        pruneHlsCache(40);
      }

      this.resolveReady(true);
      this.isDone = true;
      this.emit('done');
    };

    ffmpeg.on('close', onFinish);
    ffmpeg.on('error', () => onFinish(1));
  }

  runPipeline(useFallback) {
    if (this.aborted) return;

    const youtubeUrl = `https://www.youtube.com/watch?v=${this.videoId}`;
    const ytdlpArgs = useFallback
      ? [
          '-4',
          '--retries', '5',
          '--fragment-retries', '5',
          '--socket-timeout', '15',
          '--extractor-args', 'youtube:player_client=android',
          '-f', 'ba/b',
          '--no-playlist',
          '-o', '-',
          youtubeUrl
        ]
      : [
          '-4',
          '--retries', '5',
          '--fragment-retries', '5',
          '--socket-timeout', '15',
          '--extractor-args', 'youtube:player_client=visionos;skip=hls',
          '-f', this.profile.ytFormat,
          '--no-playlist',
          '-o', '-',
          youtubeUrl
        ];

    const ffmpegArgs = ['-v', 'error', '-i', 'pipe:0'];
    if (this.seekTime > 0) {
      ffmpegArgs.push('-ss', String(this.seekTime));
    }
    const isLowFastStart = (this.profile.key === 'low');
    ffmpegArgs.push(
      '-vn',
      '-c:a', 'aac',
      '-b:a', this.profile.aacBitrate,
      '-ac', '2',
      '-ar', '44100',
      '-f', 'hls',
      '-hls_init_time', '1',
      '-hls_time', isLowFastStart ? '2' : '3',
      '-hls_list_size', '0',
      '-hls_playlist_type', 'event',
      '-hls_flags', 'temp_file',
      '-hls_segment_filename', path.join(this.jobDir, 'seg_%04d.ts'),
      this.playlistPath
    );

    const t0 = Date.now();
    const ytdlp = spawn(YTDLP_BIN, ytdlpArgs);
    const ffmpeg = spawn(FFMPEG_BIN, ffmpegArgs);
    this.ytdlp = ytdlp;
    this.ffmpeg = ffmpeg;

    let ytdlpErr = '';
    let ffmpegErr = '';
    let ytdlpClosed = false;
    let ffmpegClosed = false;
    let ytdlpCode = null;
    let ffmpegCode = null;

    ytdlp.stderr.on('data', d => { ytdlpErr += d.toString().slice(-400); });
    ffmpeg.stderr.on('data', d => { ffmpegErr += d.toString().slice(-400); });
    ffmpeg.stdin.on('error', () => {});
    ytdlp.stdout.pipe(ffmpeg.stdin);

    // Poll playlist until first playable segment is atomically written
    const pollTimer = setInterval(() => {
      if (this.aborted || this.isReady) {
        clearInterval(pollTimer);
        return;
      }
      try {
        if (fs.existsSync(this.playlistPath)) {
          const content = fs.readFileSync(this.playlistPath, 'utf8');
          if (content.includes('#EXTINF:')) {
            clearInterval(pollTimer);
            const elapsed = ((Date.now() - t0) / 1000).toFixed(2);
            console.log(`[HLS Ready] ${this.jobKey} (${this.profile.aacBitrate}, fallback=${useFallback}) first segment in ${elapsed}s`);
            this.resolveReady(true);
          }
        }
      } catch (e) {}
    }, 40);

    const checkFinished = () => {
      if (!ytdlpClosed || !ffmpegClosed) return;
      clearInterval(pollTimer);

      if (this.aborted) {
        this.isDone = true;
        this.resolveReady(false);
        this.emit('done');
        return;
      }

      const hasPlaylist = fs.existsSync(this.playlistPath);
      const playlistText = hasPlaylist ? fs.readFileSync(this.playlistPath, 'utf8') : '';
      const hasSegments = playlistText.includes('#EXTINF:');
      const hasEndlist = playlistText.includes('#EXT-X-ENDLIST');

      // Automatic fallback to android client if visionos failed before any segment was generated
      if (!hasSegments && !useFallback) {
        console.warn(`[HLS Fallback] ${this.jobKey}: visionos produced no segments (yt=${ytdlpCode}, ff=${ffmpegCode}). Retrying android client...`);
        try { fs.rmSync(this.jobDir, { recursive: true, force: true }); } catch (e) {}
        fs.mkdirSync(this.jobDir, { recursive: true });
        this.runPipeline(true);
        return;
      }

      if (this.seekTime === 0 && ytdlpCode === 0 && ffmpegCode === 0 && hasSegments && hasEndlist) {
        try { fs.writeFileSync(this.completeMarker, String(Date.now())); } catch (e) {}
        const elapsed = ((Date.now() - t0) / 1000).toFixed(2);
        console.log(`[HLS Complete] ${this.jobKey} finished cleanly in ${elapsed}s`);
        this.resolveReady(true);
        pruneHlsCache(40);
      } else {
        if (this.seekTime === 0) {
          console.error(`[HLS Incomplete] ${this.jobKey}: yt=${ytdlpCode} ff=${ffmpegCode} hasSegs=${hasSegments} endlist=${hasEndlist} ytErr=${ytdlpErr.trim()} ffErr=${ffmpegErr.trim()}`);
        }
        this.failed = !hasSegments;
        this.resolveReady(hasSegments);
      }

      this.isDone = true;
      this.emit('done');
    };

    ytdlp.on('close', code => {
      ytdlpCode = code;
      ytdlpClosed = true;
      checkFinished();
    });
    ytdlp.on('error', err => {
      ytdlpErr += err.message;
      ytdlpCode = 1;
      ytdlpClosed = true;
      try { ffmpeg.stdin.end(); } catch (e) {}
      checkFinished();
    });

    ffmpeg.on('close', code => {
      ffmpegCode = code;
      ffmpegClosed = true;
      checkFinished();
    });
    ffmpeg.on('error', err => {
      ffmpegErr += err.message;
      ffmpegCode = 1;
      ffmpegClosed = true;
      checkFinished();
    });
  }
}

class HlsJobManager {
  constructor() {
    this.jobs = new Map();
    this.activeVideoId = null;
    this.preloadQueue = []; // [{ videoId, quality }]
    this.preloadTimer = null;
  }

  setActiveTrack(videoId) {
    this.activeVideoId = videoId;
    // Remove active track from pending preload queue since it is now foreground
    this.preloadQueue = this.preloadQueue.filter(item => item.videoId !== videoId);
  }

  isActiveDir(dirPath) {
    for (const job of this.jobs.values()) {
      if (job.jobDir === dirPath && !job.isDone) return true;
    }
    return false;
  }

  hasPlayableCache(videoId, quality) {
    const profile = getQualityProfile(quality);
    const jobKey = `${videoId}_${profile.key}`;
    const jobDir = path.join(HLS_CACHE_DIR, jobKey);
    const playlistPath = path.join(jobDir, 'playlist.m3u8');
    const completeMarker = path.join(jobDir, '.complete');
    if (fs.existsSync(completeMarker) && fs.existsSync(playlistPath)) {
      return { playable: true, complete: true, bufferedSeconds: 999 };
    }
    const existing = this.jobs.get(jobKey);
    if (existing && !existing.failed && !existing.aborted) {
      const prog = existing.getBufferProgress();
      if (prog.complete || prog.bufferedSeconds >= 2.0) {
        return { playable: true, complete: prog.complete, bufferedSeconds: prog.bufferedSeconds };
      }
    }
    return { playable: false, complete: false, bufferedSeconds: 0 };
  }

  enqueuePreload(videoId, quality = '192k') {
    if (!videoId || videoId === this.activeVideoId) return 'active';
    const profile = getQualityProfile(quality);
    const dlPath = path.join(DOWNLOADS_DIR, `${videoId}.mp3`);
    const cachePath = path.join(CACHE_DIR, `${videoId}.mp3`);
    const hqComplete = path.join(HLS_CACHE_DIR, `${videoId}_${profile.key}`, '.complete');
    if (fs.existsSync(dlPath) || fs.existsSync(cachePath) || fs.existsSync(hqComplete)) {
      return 'cached';
    }
    const jobKey = `${videoId}_${profile.key}`;
    const existing = this.jobs.get(jobKey);
    if (existing && !existing.failed && !existing.aborted) {
      return 'preloading';
    }
    if (!this.preloadQueue.some(q => q.videoId === videoId && q.quality === profile.key)) {
      // Keep queue fresh with up to 3 upcoming tracks
      this.preloadQueue.push({ videoId, quality: profile.key });
      if (this.preloadQueue.length > 3) this.preloadQueue.shift();
    }
    this.pumpPreloadQueue();
    return 'queued';
  }

  pumpPreloadQueue() {
    if (this.preloadTimer) return;
    if (this.preloadQueue.length === 0) return;

    // Never steal bandwidth while the currently playing track's fast-start low stream hasn't even delivered its first segment!
    if (this.activeVideoId) {
      const activeLow = this.jobs.get(`${this.activeVideoId}_low`);
      if (activeLow && !activeLow.isReady && !activeLow.isDone && !activeLow.aborted) {
        this.preloadTimer = setTimeout(() => {
          this.preloadTimer = null;
          this.pumpPreloadQueue();
        }, 600);
        return;
      }
    }

    // Allow at most 1 background preload pipeline at a time so it finishes fast and never starves active audio!
    const runningPreloads = Array.from(this.jobs.values()).filter(
      j => !j.isDone && !j.aborted && j.isPreload && j.videoId !== this.activeVideoId
    );
    if (runningPreloads.length >= 1) return;

    const next = this.preloadQueue.shift();
    if (!next) return;
    if (next.videoId === this.activeVideoId) {
      this.pumpPreloadQueue();
      return;
    }

    const job = this.getJob(next.videoId, next.quality, 0, { isPreload: true });
    job.once('done', () => {
      setTimeout(() => this.pumpPreloadQueue(), 250);
    });
  }

  getJob(videoId, quality = 'low', seekTime = 0, opts = {}) {
    const isPreload = Boolean(opts && opts.isPreload);
    const profile = getQualityProfile(quality);
    const safeSeek = Math.max(0, Math.floor(seekTime || 0));
    const jobKey = safeSeek > 0 ? `${videoId}_${profile.key}_t${safeSeek}` : `${videoId}_${profile.key}`;
    const existing = this.jobs.get(jobKey);
    if (existing && !existing.failed && !existing.aborted) {
      if (!isPreload) existing.isPreload = false; // Promote preload to active foreground job!
      return existing;
    }

    // NEVER abort jobs belonging to the active track! Only trim stale non-active jobs if > 3 concurrent
    const evictable = Array.from(this.jobs.values())
      .filter(j => !j.isDone && !j.aborted && j.jobKey !== jobKey && j.videoId !== videoId && j.videoId !== this.activeVideoId)
      .sort((a, b) => a.startedAt - b.startedAt);
    while (evictable.length >= 2) {
      const oldest = evictable.shift();
      console.log(`[HLS Cancel] Aborting superseded background stream ${oldest.jobKey}`);
      oldest.abort();
      this.jobs.delete(oldest.jobKey);
    }

    const job = new HlsJob(videoId, profile.key, safeSeek);
    job.isPreload = isPreload;
    this.jobs.set(jobKey, job);
    job.once('done', () => {
      setTimeout(() => {
        if (this.jobs.get(jobKey) === job) {
          this.jobs.delete(jobKey);
          if (safeSeek > 0) {
            try { fs.rmSync(job.jobDir, { recursive: true, force: true }); } catch (e) {}
          }
        }
      }, safeSeek > 0 ? 180000 : 60000);
    });
    job.start();
    return job;
  }
}

const hlsJobManager = new HlsJobManager();

// =============================================================================
// FALLBACK MP3 STREAM JOB MANAGER (Direct /api/stream fallback)
// =============================================================================

class StreamJob extends EventEmitter {
  constructor(videoId, bitrate = 'low', seekTime = 0) {
    super();
    this.videoId = videoId;
    this.profile = getQualityProfile(bitrate);
    this.bitrate = this.profile.mp3Bitrate;
    this.seekTime = seekTime;
    this.chunks = [];
    this.totalBytes = 0;
    this.isDone = false;
    this.isStarted = false;
    this.finalPath = path.join(CACHE_DIR, `${videoId}.mp3`);
    this.tmpPath = path.join(CACHE_DIR, `${videoId}.downloading.mp3`);
  }

  start() {
    if (this.isStarted) return;
    this.isStarted = true;

    const youtubeUrl = `https://www.youtube.com/watch?v=${this.videoId}`;
    const diskStream = fs.createWriteStream(this.tmpPath, { flags: 'w' });

    const ytdlpArgs = [
      '-4',
      '--extractor-args', 'youtube:player_client=visionos,android;skip=hls',
      '-f', this.profile.ytFormat,
      '--no-playlist',
      '-o', '-',
      youtubeUrl
    ];
    const ytdlp = spawn(YTDLP_BIN, ytdlpArgs);

    const ffmpegArgs = ['-v', 'error', '-i', 'pipe:0'];
    if (this.seekTime > 0) {
      ffmpegArgs.push('-ss', String(this.seekTime));
    }
    ffmpegArgs.push('-vn', '-c:a', 'libmp3lame', '-b:a', this.bitrate, '-f', 'mp3', 'pipe:1');

    const ffmpeg = spawn(FFMPEG_BIN, ffmpegArgs);

    let ytdlpCode = null;
    ytdlp.stderr.on('data', () => {});
    ytdlp.on('close', c => { ytdlpCode = c; });
    ffmpeg.stdin.on('error', () => {});
    ytdlp.stdout.pipe(ffmpeg.stdin);

    ffmpeg.stdout.on('data', chunk => {
      this.chunks.push(chunk);
      this.totalBytes += chunk.length;
      diskStream.write(chunk);
      this.emit('data', chunk);
    });

    let finished = false;
    const finalize = (ffCode) => {
      if (finished) return;
      finished = true;
      diskStream.end(() => {
        const cleanExit = (ffCode === 0) && (ytdlpCode === null || ytdlpCode === 0);
        if (cleanExit && this.seekTime === 0 && fs.existsSync(this.tmpPath) && fs.statSync(this.tmpPath).size > 50000) {
          try {
            fs.renameSync(this.tmpPath, this.finalPath);
            const size = fs.statSync(this.finalPath).size;
            console.log(`[Cache Complete] ${this.videoId}.mp3 saved (${size} bytes)`);
          } catch (e) {}
        } else {
          try { if (fs.existsSync(this.tmpPath)) fs.unlinkSync(this.tmpPath); } catch (e) {}
        }
        this.isDone = true;
        this.emit('done');
      });
    };

    ffmpeg.on('close', code => finalize(code));
    ffmpeg.on('error', (err) => {
      console.error(`[FFmpeg error ${this.videoId}]:`, err.message);
      finalize(1);
    });
    ytdlp.on('error', (err) => {
      console.error(`[yt-dlp error ${this.videoId}]:`, err.message);
      finalize(1);
    });
  }
}

class JobManager {
  constructor() {
    this.jobs = new Map();
  }
  getJob(jobKey, videoId, bitrate = 'low', seekTime = 0) {
    if (this.jobs.has(jobKey)) {
      return this.jobs.get(jobKey);
    }
    const job = new StreamJob(videoId, bitrate, seekTime);
    this.jobs.set(jobKey, job);
    job.on('done', () => {
      setTimeout(() => this.jobs.delete(jobKey), 60000);
    });
    job.start();
    return job;
  }
}

const jobManager = new JobManager();

// =============================================================================
// Spotify Browse All Genres & Synced Lyrics Engine
// =============================================================================

const GENRES = [
  { id: 'pop', name: 'Pop', color: '#148A08', query: 'top pop hits 2026', image: 'assets/figma/art-soft-focus.png' },
  { id: 'hiphop', name: 'Hip-Hop', color: '#BA5D07', query: 'hip hop hits rap bangers', image: 'assets/figma/art-night-drive.png' },
  { id: 'rock', name: 'Rock', color: '#E91429', query: 'classic rock modern rock hits', image: 'assets/figma/art-blue-hour.png' },
  { id: 'lofi', name: 'Lo-Fi Chill', color: '#8D67AB', query: 'lofi hip hop chill beats study relax', image: 'assets/figma/art-slow-mornings.png' },
  { id: 'indie', name: 'Indie & Alt', color: '#8c1932', query: 'indie pop aesthetic songs playlist', image: 'assets/figma/art-open-skies.png' },
  { id: 'dance', name: 'Dance / EDM', color: '#006450', query: 'electronic dance music edm club hits', image: 'assets/figma/art-night-drive.png' },
  { id: 'focus', name: 'Deep Focus', color: '#503750', query: 'deep focus study ambient concentration', image: 'assets/figma/art-open-skies.png' },
  { id: 'workout', name: 'Workout', color: '#E13300', query: 'high energy gym workout motivation hits', image: 'assets/figma/art-night-drive.png' },
  { id: 'sleep', name: 'Sleep & Ambient', color: '#1E3264', query: 'peaceful ambient sleep relaxing music', image: 'assets/figma/art-blue-hour.png' },
  { id: 'jazz', name: 'Jazz & Blues', color: '#777777', query: 'smooth jazz relaxing cafe music', image: 'assets/figma/art-slow-mornings.png' },
  { id: 'quran', name: 'Quran Recitation', color: '#056952', query: 'heart touching quran recitation peaceful', image: 'assets/figma/featured-landscape.png' },
  { id: 'lofi_hindi', name: 'Hindi Lo-Fi', color: '#D84000', query: 'hindi lofi chill mix songs', image: 'assets/figma/art-soft-focus.png' },
  { id: 'lofi_bangla', name: 'Bangla Lo-Fi', color: '#27856A', query: 'bangla lofi aesthetic chill acoustic songs', image: 'assets/figma/art-slow-mornings.png' }
];

const lyricsCache = new Map();

function httpsGetJson(reqUrl, timeoutMs = 5000) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (val) => {
      if (!settled) {
        settled = true;
        resolve(val);
      }
    };
    const req = https.get(reqUrl, { headers: { 'User-Agent': 'QELORA/2.7 (Music Player)' } }, (res) => {
      if (res.statusCode && res.statusCode >= 400) {
        res.resume();
        return finish(null);
      }
      let data = '';
      res.on('data', chunk => {
        data += chunk;
        if (data.length > 2 * 1024 * 1024) { try { req.destroy(); } catch (e) {} }
      });
      res.on('end', () => {
        try { finish(JSON.parse(data)); } catch (e) { finish(null); }
      });
    });
    req.setTimeout(timeoutMs, () => {
      try { req.destroy(); } catch (e) {}
      finish(null);
    });
    req.on('error', () => finish(null));
  });
}

function normalizeLyricsText(str) {
  return String(str || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenOverlapRatio(a, b) {
  const ta = normalizeLyricsText(a).split(' ').filter(w => w.length >= 2);
  const tb = normalizeLyricsText(b).split(' ').filter(w => w.length >= 2);
  if (ta.length === 0 || tb.length === 0) return 0;
  const setB = new Set(tb);
  let hits = 0;
  for (const w of ta) {
    if (setB.has(w)) hits++;
  }
  return hits / Math.max(ta.length, 1);
}

function cleanTrackMetadataForLyrics(rawTitle, rawArtist) {
  const normTitle = String(rawTitle || '').normalize('NFKC').replace(/[\u{1F000}-\u{1FFFF}]/gu, ' ').trim();
  const normArtist = String(rawArtist || '').normalize('NFKC').replace(/[\u{1F000}-\u{1FFFF}]/gu, ' ').trim();

  const isSlowed = /\b(slowed|reverb)\b/i.test(normTitle);
  const isSpedUp = /\b(sped\s*up|nightcore)\b/i.test(normTitle);

  const stripNoise = (s) => String(s || '')
    .replace(/\(.*?\)|\[.*?\]|\{.*?\}/g, ' ')
    .replace(/\b(official\s*(music\s*)?(video|audio|lyric\s*video|visualizer)|lyric\s*(video|visualizer)|lyrics?|slowed\s*[\+&x×]?\s*reverb|slowed|reverb|sped\s*up|nightcore|remix|mashup|unplugged|acoustic|lofi|lo-fi|full\s*song|hd|4k|8d\s*audio)\b/gi, ' ')
    .replace(/\b(ft\.?|feat\.?|featuring)\b.*$/gi, ' ')
    .replace(/\s*[-–—|•·:]\s*$/g, '')
    .replace(/^\s*[-–—|•·:]\s*/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  let titlePart = normTitle;
  // Trim trailing pipe metadata only if left side has real song title
  if (titlePart.includes('|')) {
    const firstSeg = titlePart.split('|')[0].trim();
    if (firstSeg.length >= 2) titlePart = firstSeg;
  }

  let cleanTitle = stripNoise(titlePart);
  if (!cleanTitle) cleanTitle = normTitle.replace(/\(.*?\)|\[.*?\]/g, '').trim();

  const cleanArtistFull = normArtist
    .replace(/\(.*?\)|\[.*?\]/g, ' ')
    .replace(/\s*-\s*Topic$/i, '')
    .replace(/\b(official|vevo|music|records|channel|original'?s?)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const primaryArtist = cleanArtistFull
    .split(/,|&|\bx\b|\band\b|\bfeat\.?\b|\bft\.?\b/i)[0]
    .trim();

  // Detect "Artist - Song Title" inside YouTube title
  let splitArtist = '';
  let splitTitle = '';
  const dashMatch = titlePart.match(/^([^-–—]{2,40})\s+[-–—]\s+(.{2,})$/);
  if (dashMatch) {
    splitArtist = stripNoise(dashMatch[1]);
    splitTitle = stripNoise(dashMatch[2]);
  }

  return { cleanTitle, cleanArtistFull, primaryArtist, splitArtist, splitTitle, isSlowed, isSpedUp };
}

function scoreLrcCandidate(r, wantTitle, wantArtist, targetDuration, isSlowed, isSpedUp) {
  if (!r || (!r.syncedLyrics && !r.plainLyrics)) return -999;
  const candTitle = r.trackName || r.name || '';
  const candArtist = r.artistName || '';
  const normWantT = normalizeLyricsText(wantTitle);
  const normCandT = normalizeLyricsText(candTitle);
  const normWantA = normalizeLyricsText(wantArtist);
  const normCandA = normalizeLyricsText(candArtist);

  // Strip "Artist - " prefix that LRCLIB sometimes embeds in trackName (e.g., "Ariana Grande - bye")
  const candTitleStripped = candTitle.includes(' - ') ? candTitle.split(' - ').slice(1).join(' - ') : candTitle;
  const normCandTStripped = normalizeLyricsText(candTitleStripped);

  const exactTitle = (normCandT === normWantT || normCandTStripped === normWantT);
  const containsTitle = normWantT.length >= 3 && (normCandT.includes(normWantT) || normWantT.includes(normCandTStripped));
  const titleSim = exactTitle ? 1.0 : Math.max(tokenOverlapRatio(wantTitle, candTitle), tokenOverlapRatio(wantTitle, candTitleStripped));
  const artistSim = normWantA
    ? (normCandA.includes(normWantA) || normWantA.includes(normCandA) ? 1.0 : tokenOverlapRatio(wantArtist, candArtist))
    : 0;

  // Hard rejection: NEVER return an unrelated track whose title doesn't match!
  if (!exactTitle && !containsTitle && titleSim < 0.55) {
    return -999;
  }

  let score = (exactTitle ? 140 : titleSim * 110) + (artistSim * 105) + (r.syncedLyrics ? 85 : 22);

  if (targetDuration > 20 && typeof r.duration === 'number' && r.duration > 20) {
    if (isSlowed || isSpedUp) {
      const ratio = targetDuration / r.duration;
      if ((isSlowed && ratio >= 1.04 && ratio <= 1.55) || (isSpedUp && ratio >= 0.65 && ratio <= 0.96)) {
        score += 45;
      }
    } else {
      const diff = Math.abs(r.duration - targetDuration);
      if (diff <= 6) score += 60;
      else if (diff <= 15) score += 38;
      else if (diff <= 30) score += 12;
      else if (diff <= 60) score -= 18;
      else score -= 55;
    }
  }
  return score;
}

function scaleLrcTimestamps(lrc, scaleFactor) {
  if (!lrc || !Number.isFinite(scaleFactor) || Math.abs(scaleFactor - 1.0) < 0.04) return lrc;
  return lrc.replace(/\[(\d{1,2}):(\d{2})(?:[\.:](\d{1,3}))?\]/g, (_m, mm, ss, frac) => {
    const f = frac ? (frac.length === 3 ? Number(frac) / 1000 : frac.length === 2 ? Number(frac) / 100 : Number(frac) / 10) : 0;
    const origSec = Number(mm) * 60 + Number(ss) + f;
    const scaled = Math.max(0, origSec * scaleFactor);
    const outM = Math.floor(scaled / 60);
    const outS = Math.floor(scaled % 60);
    const outCs = Math.floor((scaled - Math.floor(scaled)) * 100);
    return `[${String(outM).padStart(2, '0')}:${String(outS).padStart(2, '0')}.${String(outCs).padStart(2, '0')}]`;
  });
}

async function fetchYouTubeTimedCaptionsLrc(videoId) {
  if (!videoId || !/^[a-zA-Z0-9_-]{11}$/.test(videoId)) return null;
  try {
    const player = await resolveInnerTubePlayer(videoId);
    const tracks = (player && Array.isArray(player.captionTracks)) ? player.captionTracks : [];
    if (tracks.length === 0) return null;

    // Prefer manual (non-ASR) track first, then original-language / English ASR track
    const chosen = tracks.find(t => t && t.baseUrl && t.kind !== 'asr')
      || tracks.find(t => t && t.baseUrl && /^en/i.test(t.languageCode || ''))
      || tracks.find(t => t && t.baseUrl);
    if (!chosen || !chosen.baseUrl) return null;

    const jsonUrl = chosen.baseUrl.includes('fmt=') ? chosen.baseUrl : `${chosen.baseUrl}&fmt=json3`;
    const capJson = await httpsGetJson(jsonUrl, 4500);
    if (!capJson || !Array.isArray(capJson.events)) return null;

    const lrcLines = [];
    let lastText = '';
    for (const ev of capJson.events) {
      if (typeof ev.tStartMs !== 'number' || !Array.isArray(ev.segs)) continue;
      const text = ev.segs.map(s => (s && s.utf8) ? s.utf8 : '').join('')
        .replace(/\s+/g, ' ')
        .replace(/\[Music\]|\[Applause\]|\[Laughter\]|♪/gi, '')
        .trim();
      if (!text || text.length < 2 || text === lastText) continue;
      lastText = text;
      const sec = Math.max(0, ev.tStartMs / 1000);
      const m = Math.floor(sec / 60);
      const s = Math.floor(sec % 60);
      const cs = Math.floor((sec - Math.floor(sec)) * 100);
      lrcLines.push(`[${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}] ${text}`);
    }
    if (lrcLines.length >= 4) {
      return lrcLines.join('\n');
    }
  } catch (e) {}
  return null;
}

async function fetchLyrics(title, artist, targetDuration = 0, videoId = '') {
  const meta = cleanTrackMetadataForLyrics(title, artist);
  const durBucket = targetDuration > 20 ? Math.round(targetDuration / 10) * 10 : 0;
  const cacheKey = `${videoId || meta.cleanTitle}_${meta.primaryArtist}_${durBucket}`.toLowerCase();

  const cached = lyricsCache.get(cacheKey);
  if (cached) {
    if (cached.found || (Date.now() - (cached._ts || 0) < 30000)) {
      return cached;
    }
  }

  // Reject 15-minute+ ambience / multi-song compilation mixes from pulling wrong single-song lyrics
  const isLongCompilation = targetDuration > 720 && /\b(hour|hrs|playlist|mix|mixtape|jukebox|ambience|compilation|mashup)\b/i.test(title || '');
  if (isLongCompilation) {
    const miss = { found: false, _ts: Date.now() };
    lyricsCache.set(cacheKey, miss);
    return miss;
  }

  // Build ordered candidate search queries (structured track_name + artist_name first!)
  const queries = [];
  if (meta.cleanTitle && meta.primaryArtist && !/^unknown/i.test(meta.primaryArtist)) {
    queries.push({
      url: `https://lrclib.net/api/search?track_name=${encodeURIComponent(meta.cleanTitle)}&artist_name=${encodeURIComponent(meta.primaryArtist)}`,
      wantT: meta.cleanTitle,
      wantA: meta.primaryArtist
    });
  }
  if (meta.splitTitle && meta.splitArtist) {
    queries.push({
      url: `https://lrclib.net/api/search?track_name=${encodeURIComponent(meta.splitTitle)}&artist_name=${encodeURIComponent(meta.splitArtist)}`,
      wantT: meta.splitTitle,
      wantA: meta.splitArtist
    });
  }
  if (meta.cleanTitle && meta.primaryArtist && !/^unknown/i.test(meta.primaryArtist)) {
    queries.push({
      url: `https://lrclib.net/api/search?q=${encodeURIComponent(`${meta.cleanTitle} ${meta.primaryArtist}`)}`,
      wantT: meta.cleanTitle,
      wantA: meta.primaryArtist
    });
  }
  if (meta.cleanTitle) {
    queries.push({
      url: `https://lrclib.net/api/search?track_name=${encodeURIComponent(meta.cleanTitle)}`,
      wantT: meta.cleanTitle,
      wantA: meta.primaryArtist || meta.splitArtist
    });
  }

  let bestItem = null;
  let bestScore = -999;

  for (const q of queries) {
    const results = await httpsGetJson(q.url, 4800);
    if (!Array.isArray(results) || results.length === 0) continue;
    for (const r of results) {
      const sc = scoreLrcCandidate(r, q.wantT, q.wantA, targetDuration, meta.isSlowed, meta.isSpedUp);
      if (sc > bestScore) {
        bestScore = sc;
        bestItem = r;
      }
    }
    // Stop early if we already found a strong synced match with matching artist!
    if (bestItem && bestItem.syncedLyrics && bestScore >= 240) {
      break;
    }
  }

  let syncedLyrics = bestItem && bestItem.syncedLyrics ? bestItem.syncedLyrics : null;
  let plainLyrics = bestItem && bestItem.plainLyrics ? bestItem.plainLyrics : null;

  // Auto-scale synced LRC timestamps when playing Slowed+Reverb or Sped-Up versions so vocals stay locked!
  if (syncedLyrics && (meta.isSlowed || meta.isSpedUp) && bestItem && typeof bestItem.duration === 'number' && bestItem.duration > 40 && targetDuration > 40 && targetDuration < 480) {
    const ratio = targetDuration / bestItem.duration;
    if ((meta.isSlowed && ratio >= 1.07 && ratio <= 1.55) || (meta.isSpedUp && ratio >= 0.65 && ratio <= 0.93)) {
      syncedLyrics = scaleLrcTimestamps(syncedLyrics, ratio);
    }
  }

  // Fallback Source #2: YouTube native timed captions (json3 -> real synced LRC!) whenever LRCLIB has no synced lyrics
  if (!syncedLyrics && videoId && targetDuration < 540) {
    const ytLrc = await fetchYouTubeTimedCaptionsLrc(videoId);
    if (ytLrc) {
      syncedLyrics = ytLrc;
    }
  }

  // Fallback Source #3: lyrics.ovh plain lyrics if still nothing found
  if (!syncedLyrics && !plainLyrics && meta.cleanTitle && (meta.primaryArtist || meta.splitArtist)) {
    const aName = meta.primaryArtist || meta.splitArtist;
    const tName = meta.splitTitle || meta.cleanTitle;
    const ovh = await httpsGetJson(`https://api.lyrics.ovh/v1/${encodeURIComponent(aName)}/${encodeURIComponent(tName)}`, 3500);
    if (ovh && typeof ovh.lyrics === 'string' && ovh.lyrics.trim().length > 30) {
      plainLyrics = ovh.lyrics.trim();
    }
  }

  if (syncedLyrics || plainLyrics) {
    const lyricsData = {
      found: true,
      syncedLyrics: syncedLyrics || null,
      plainLyrics: plainLyrics || null,
      trackName: (bestItem && bestItem.trackName) || title,
      artistName: (bestItem && bestItem.artistName) || artist,
      _ts: Date.now()
    };
    lyricsCache.set(cacheKey, lyricsData);
    return lyricsData;
  }

  const miss = { found: false, _ts: Date.now() };
  lyricsCache.set(cacheKey, miss);
  return miss;
}

// =============================================================================
// Curated Categories & Personalization System
// =============================================================================

const MOOD_COLLECTIONS = {
  all: {
    title: 'Made for You',
    subtitle: 'Dynamically tailored to your listening history and taste',
    queries: ['indie chill acoustic songs', 'melodic lo-fi chill beats', 'modern atmospheric pop songs']
  },
  made_for_you: {
    title: 'Made for You',
    subtitle: 'Dynamically tailored to your listening history and taste',
    queries: ['indie chill acoustic songs', 'melodic lo-fi chill beats', 'modern atmospheric pop songs']
  },
  trending: {
    title: 'Trending Songs',
    subtitle: 'Hottest songs trending worldwide right now',
    queries: ['trending hit songs 2026 official audio', 'top viral pop songs official audio', 'most popular songs 2026 audio']
  },
  lofi_hindi: {
    title: 'Lofi Hindi',
    subtitle: 'Aesthetic Hindi lo-fi beats, mellow acoustic and slow reverb',
    queries: ['hindi slowed reverb song lyrics', 'arijit singh slowed reverb lofi song', 'bollywood aesthetic lofi song']
  },
  lofi_bangla: {
    title: 'Lofi Bangla',
    subtitle: 'Soothing Bangla lo-fi melodies and midnight nostalgic acoustic',
    queries: ['bangla slowed reverb song', 'bengali acoustic romantic song official', 'bangla aesthetic chill song']
  },
  lofi_english: {
    title: 'Lofi English',
    subtitle: 'English lo-fi, mellow indie and late-night aesthetic songs',
    queries: ['english slowed reverb aesthetic song', 'chill indie pop english song official audio', 'soft late night english song lyrics']
  },
  quran: {
    title: 'Quran Recitation',
    subtitle: 'Heart-touching and peaceful Quran recitations',
    queries: ['surah ar rahman mishary rashid alafasy', 'emotional quran recitation short surah peaceful', 'surah mulk beautiful recitation']
  }
};

// =============================================================================
// Smart Vibe Detection, Personalization & Similar-Queue Engine
// =============================================================================
const GENERIC_ARTIST_RE = /^(unknown artist|test|subscribe now|various artists|topic|official|lyrics|music|songs|playlist|billboard.*|trending hits.*|tiktok songs.*|revive music|cool vibes)$/i;

const LANGUAGE_RULES = [
  { key: 'hindi', label: 'Hindi', re: /\b(hindi|bollywood|arijit|atif|jubin|pritam|shreya|arman|darshan|vishal|anuv|dil|pyar|ishq|mohabbat|raat|tere|mera|sanam|tum|hum|kesariya|judaiyaan|aashiqui|kabir singh)\b/i },
  { key: 'bangla', label: 'Bangla', re: /\b(bangla|bengali|tahsan|habib|arnob|artcell|warfaze|shironamhin|james|minar|bhalobasha|valobasha|mon|gaan|dhaka|kolkata|rabindra)\b/i },
  { key: 'punjabi', label: 'Punjabi', re: /\b(punjabi|diljit|ap dhillon|karan aujla|sidhu|shubh|gurinder|talwiinder|bhangra)\b/i },
  { key: 'urdu', label: 'Urdu', re: /\b(urdu|pakistani|coke studio|rahat|nusrat|ali zafar|kaifi|ghazal|qawwali)\b/i },
  { key: 'arabic', label: 'Arabic', re: /\b(arabic|nasheed|habibi|amr diab|nancy ajram)\b/i },
  { key: 'korean', label: 'K-Pop', re: /\b(kpop|k-pop|korean|bts|blackpink|newjeans|jungkook|stray kids|twice)\b/i },
  { key: 'spanish', label: 'Latin', re: /\b(spanish|latin|reggaeton|bad bunny|karol g|feid|daddy yankee|con calma|despacito)\b/i }
];

const VIBE_RULES = [
  { key: 'quran', label: 'Quran Recitation', re: /\b(quran|quraan|surah|tilawat|recitation|ayah|sheikh|mishary|alafasy|sudais|abdul basit|yasser al dosari)\b/i, queryWords: 'peaceful quran recitation' },
  { key: 'lofi', label: 'Lo-Fi Chill', re: /\b(lofi|lo-fi|lo fi|chillhop|study beats|chill beats|relaxing beats)\b/i, queryWords: 'lofi chill beats' },
  { key: 'slowed', label: 'Slowed & Reverb', re: /\b(slowed|reverb|slow \+ reverb|aesthetic|late night|midnight)\b/i, queryWords: 'slowed and reverb aesthetic songs' },
  { key: 'mashup', label: 'Mashup & Remix', re: /\b(mashup|nonstop|non-stop|non stop|remix|jukebox|dj mix|party mix)\b/i, queryWords: 'romantic chill mashup songs' },
  { key: 'romantic', label: 'Romantic', re: /\b(love|romantic|heartbreak|sad|emotional|broken|soul|feelings|nostalgic)\b/i, queryWords: 'romantic soulful chill songs' },
  { key: 'acoustic', label: 'Acoustic', re: /\b(acoustic|unplugged|guitar|piano|soft|mellow|coffeehouse|calm|peaceful)\b/i, queryWords: 'acoustic mellow soft songs' },
  { key: 'indie', label: 'Indie & Alt', re: /\b(indie|folk|dream pop|alternative|coldplay|cigarettes after sex|arctic monkeys|radiohead|lana del rey|the 1975|tame impala|bon iver|hoazier|keane)\b/i, queryWords: 'indie alternative chill songs' },
  { key: 'electronic', label: 'Electronic', re: /\b(electronic|edm|synthwave|house|techno|ambient|chillout|night drive|daft punk|kygo|avicii|alan walker|marshmello|odesza)\b/i, queryWords: 'melodic electronic chill music' },
  { key: 'hiphop', label: 'Hip-Hop & R&B', re: /\b(rap|hip hop|hip-hop|trap|r&b|rnb|drake|weeknd|the weeknd|travis scott|kendrick|eminem|sza|frank ocean|post malone|future)\b/i, queryWords: 'chill hip hop r&b songs' },
  { key: 'rock', label: 'Rock', re: /\b(rock|metal|punk|grunge|linkin park|queen|nirvana|pink floyd|metallica|green day|imagine dragons)\b/i, queryWords: 'classic alternative rock songs' },
  { key: 'workout', label: 'Workout & Phonk', re: /\b(workout|gym|phonk|bass boosted|hype|motivation|running|energy)\b/i, queryWords: 'energetic workout hype music' },
  { key: 'pop', label: 'Modern Pop', re: /\b(pop|taylor swift|billie eilish|dua lipa|ed sheeran|bruno mars|shawn mendes|justin bieber|ariana|rihanna|olivia rodrigo|sabrina)\b/i, queryWords: 'modern pop hit songs' }
];

function shuffleArray(arr) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function cleanArtistName(rawArtist) {
  if (!rawArtist) return '';
  let a = String(rawArtist)
    .replace(/\s*-\s*Topic$/i, '')
    .replace(/\b(Official|VEVO|Music|Channel|Records|Entertainment|Lyrics|Audio)\b/gi, '')
    .replace(/[|•·\[\]()]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!a || a.length < 2 || a.length > 36 || GENERIC_ARTIST_RE.test(a) || /\d{4}/.test(a)) {
    return '';
  }
  return a;
}

function normalizeTitleTokens(title) {
  const stopWords = new Set([
    'official', 'video', 'audio', 'lyrics', 'lyric', 'music', 'song', 'songs',
    'full', 'hd', '4k', 'mv', 'ft', 'feat', 'prod', 'by', 'the', 'and', 'with',
    'new', 'best', 'top', 'hits', 'mix', 'playlist', '2024', '2025', '2026', 'slowed', 'reverb', 'lofi'
  ]);
  return String(title || '')
    .toLowerCase()
    .replace(/[\(\[\{].*?[\)\]\}]/g, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(w => w.length >= 2 && !stopWords.has(w));
}

function isSameSongTitle(titleA, titleB) {
  const a = normalizeTitleTokens(titleA);
  const b = normalizeTitleTokens(titleB);
  if (a.length === 0 || b.length === 0) return false;
  const setB = new Set(b);
  let overlap = 0;
  for (const tok of a) {
    if (setB.has(tok)) overlap++;
  }
  const ratio = overlap / Math.min(a.length, b.length);
  return ratio >= 0.72;
}

function detectVibeProfile(text) {
  const haystack = String(text || '');
  const languages = LANGUAGE_RULES.filter(r => r.re.test(haystack));
  const vibes = VIBE_RULES.filter(r => r.re.test(haystack));
  return { languages, vibes };
}

function buildPersonalizedQueryPlan(history, favorites, downloads, account) {
  const weightedSeeds = [
    ...history.slice(0, 18).map((t, i) => ({ track: t, weight: Math.max(1, 5 - Math.floor(i / 4)) })),
    ...favorites.slice(0, 18).map(t => ({ track: t, weight: 4 })),
    ...downloads.slice(0, 12).map(t => ({ track: t, weight: 2 }))
  ];

  const langScores = new Map();
  const vibeScores = new Map();
  const artistPool = new Map();

  for (const { track, weight } of weightedSeeds) {
    if (!track) continue;
    const text = `${track.title || ''} ${track.artist || ''}`;
    const { languages, vibes } = detectVibeProfile(text);
    languages.forEach(l => langScores.set(l.key, (langScores.get(l.key) || 0) + weight));
    vibes.forEach(v => vibeScores.set(v.key, (vibeScores.get(v.key) || 0) + weight));

    const artist = cleanArtistName(track.artist);
    if (artist) {
      artistPool.set(artist, (artistPool.get(artist) || 0) + weight);
    }
  }

  // Factor in explicit user taste preferences + Followed Artists Library (high priority!)
  const favArtists = (account.preferences?.favoriteArtists || []).map(a => a.trim()).filter(Boolean);
  const favGenres = (account.preferences?.genres || []).map(g => g.trim()).filter(Boolean);
  const followedArtists = readJSON(ARTISTS_FILE, []).map(a => String(a?.name || '').trim()).filter(Boolean);
  favArtists.forEach(a => artistPool.set(a, (artistPool.get(a) || 0) + 8));
  followedArtists.forEach(a => artistPool.set(a, (artistPool.get(a) || 0) + 12));

  const topLangs = Array.from(langScores.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([k]) => LANGUAGE_RULES.find(r => r.key === k))
    .filter(Boolean);

  const topVibes = Array.from(vibeScores.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([k]) => VIBE_RULES.find(r => r.key === k))
    .filter(Boolean);

  const topArtists = Array.from(artistPool.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([name]) => name);

  const candidateQueries = [];
  const labelBits = [];

  // 1. Quran special-case if dominant
  if (topVibes[0] && topVibes[0].key === 'quran') {
    const quranVariants = [
      'beautiful peaceful quran recitation',
      'emotional quran tilawat relaxing',
      'mishary rashid alafasy quran recitation',
      'soothing surah rahman yasin recitation'
    ];
    candidateQueries.push(...shuffleArray(quranVariants).slice(0, 2));
    labelBits.push('Quran Recitation');
  } else {
    // 2. Language + Vibe combo templates (fresh variety on every launch!)
    const langPrefix = topLangs[0] ? topLangs[0].key : '';
    const v1 = topVibes[0];
    const v2 = topVibes[1];

    if (langPrefix && v1) {
      const combos = [
        `${langPrefix} ${v1.queryWords}`,
        `best ${langPrefix} ${v1.label.toLowerCase()} songs`,
        `late night ${langPrefix} ${v1.queryWords}`,
        `chill ${langPrefix} ${v2 ? v2.queryWords : v1.queryWords}`,
        `aesthetic ${langPrefix} songs ${v1.key === 'lofi' ? 'slowed reverb' : 'unplugged acoustic'}`
      ];
      candidateQueries.push(...shuffleArray(combos).slice(0, 2));
      labelBits.push(`${topLangs[0].label} ${v1.label}`);
    } else if (v1) {
      const combos = [
        `${v1.queryWords} playlist`,
        `best ${v1.label.toLowerCase()} chill songs`,
        `fresh ${v1.queryWords}`,
        `${v2 ? v2.queryWords : v1.queryWords} vibes`
      ];
      candidateQueries.push(...shuffleArray(combos).slice(0, 2));
      labelBits.push(v1.label);
    } else if (langPrefix) {
      candidateQueries.push(...shuffleArray([
        `best ${langPrefix} chill songs`,
        `romantic ${langPrefix} acoustic songs`,
        `new ${langPrefix} hit songs`
      ]).slice(0, 2));
      labelBits.push(topLangs[0].label);
    }

    // 3. Secondary vibe / language rotation for discovery variety
    if (topVibes.length > 1) {
      const pickVibe = topVibes[Math.min(topVibes.length - 1, 1 + Math.floor(Math.random() * Math.min(2, topVibes.length - 1)))];
      const secLang = topLangs[1] ? topLangs[1].key : (topLangs[0] ? topLangs[0].key : '');
      candidateQueries.push(`${secLang ? secLang + ' ' : ''}${pickVibe.queryWords}`);
      if (!labelBits.includes(pickVibe.label)) labelBits.push(pickVibe.label);
    }
  }

  // 4. Prioritize Followed Artists + Lyrics / Lyric Mix / Lo-Fi songs!
  if (followedArtists.length > 0) {
    const pickedFollowed = followedArtists[Math.floor(Math.random() * followedArtists.length)];
    const followedTemplates = [
      `${pickedFollowed} lyrics song`,
      `${pickedFollowed} lofi slowed reverb`,
      `${pickedFollowed} best songs lyric video`
    ];
    candidateQueries.unshift(followedTemplates[Math.floor(Math.random() * followedTemplates.length)]);
    if (!labelBits.includes(pickedFollowed)) labelBits.unshift(pickedFollowed);
  } else if (topArtists.length > 0) {
    const artistSlice = topArtists.slice(0, Math.min(8, topArtists.length));
    const chosenArtist = artistSlice[Math.floor(Math.random() * artistSlice.length)];
    const artistTemplates = [
      `${chosenArtist} lyrics song`,
      `${chosenArtist} lofi slowed reverb mix`,
      `${chosenArtist} best songs audio`
    ];
    candidateQueries.push(artistTemplates[Math.floor(Math.random() * artistTemplates.length)]);
    if (labelBits.length < 2) labelBits.push(chosenArtist);
  }

  // 4.5 Always include user-preferred Lyrics, Lyric Mix & Lo-Fi flavor in personalized rotation
  const langKey = topLangs[0] ? topLangs[0].key : '';
  const lyricLofiTemplates = shuffleArray([
    `${langKey ? langKey + ' ' : ''}aesthetic lyrics song mix`,
    `${langKey ? langKey + ' ' : ''}lofi slowed reverb lyric video`,
    `${langKey ? langKey + ' ' : ''}chill lofi songs lyrics`,
    `${langKey ? langKey + ' ' : ''}best lyric mix romantic chill songs`
  ]);
  candidateQueries.push(lyricLofiTemplates[0]);

  // 5. Explicit preference genres from Settings
  if (favGenres.length > 0) {
    const g = favGenres[Math.floor(Math.random() * favGenres.length)];
    candidateQueries.push(`best ${g} lyrics lofi songs`);
  }

  // 6. Fresh taste-agnostic fallback mixes ONLY if user has no listening signals yet
  if (candidateQueries.length < 2) {
    const freshDefaults = shuffleArray([
      'aesthetic lyric video chill pop songs',
      'late night lofi slowed reverb songs lyrics',
      'best lyric mix indie chill songs',
      'acoustic morning coffeehouse lyrics songs',
      'lofi chill romantic songs mix'
    ]);
    candidateQueries.push(...freshDefaults.slice(0, 3));
  }

  // Deduplicate queries and pick 3 distinct ones per open (always keeping followed artist / lyrics-lofi priority!)
  const uniqueQueries = Array.from(new Set(candidateQueries.map(q => q.trim()).filter(Boolean)));
  const selectedQueries = uniqueQueries.length <= 3
    ? uniqueQueries
    : [uniqueQueries[0], ...shuffleArray(uniqueQueries.slice(1)).slice(0, 2)];
  const subtitle = labelBits.length > 0
    ? `Fresh picks inspired by ${labelBits.slice(0, 2).join(' & ')}`
    : 'Fresh daily picks tailored to your listening';

  const topVibeLabel = labelBits.length > 0 ? labelBits[0] : 'For You';
  return { queries: selectedQueries, subtitle, topVibeLabel };
}

function buildSimilarVibePlan(title, artist, searchQuery = '') {
  const combinedText = `${title || ''} ${artist || ''} ${searchQuery || ''}`;
  const { languages, vibes } = detectVibeProfile(combinedText);
  const cleanArtist = cleanArtistName(artist);
  const langPrefix = languages[0] ? languages[0].key : '';
  const langLabel = languages[0] ? languages[0].label : '';
  const primaryVibe = vibes[0] || null;
  const secondaryVibe = vibes[1] || null;

  const queries = [];
  let vibeLabel = 'Similar Vibes';

  if (primaryVibe && primaryVibe.key === 'quran') {
    vibeLabel = 'Quran Recitation';
    queries.push(
      cleanArtist ? `${cleanArtist} quran recitation` : 'peaceful emotional quran recitation',
      'beautiful relaxing surah tilawat quran'
    );
  } else {
    if (langPrefix && primaryVibe) {
      vibeLabel = `${langLabel} ${primaryVibe.label}`;
      queries.push(`${langPrefix} ${primaryVibe.queryWords}`);
      if (secondaryVibe) {
        queries.push(`${langPrefix} ${secondaryVibe.queryWords}`);
      } else if (cleanArtist) {
        queries.push(`songs like ${cleanArtist} ${langPrefix}`);
      } else {
        queries.push(`best ${langPrefix} chill romantic songs`);
      }
    } else if (cleanArtist && primaryVibe) {
      vibeLabel = `${cleanArtist} · ${primaryVibe.label}`;
      queries.push(`songs like ${cleanArtist}`);
      queries.push(`${primaryVibe.queryWords} similar to ${cleanArtist}`);
    } else if (cleanArtist) {
      vibeLabel = `Similar to ${cleanArtist}`;
      queries.push(`songs similar to ${cleanArtist}`);
      queries.push(`${cleanArtist} radio mix songs`);
    } else if (primaryVibe) {
      vibeLabel = primaryVibe.label;
      queries.push(`${primaryVibe.queryWords} playlist`);
      queries.push(`best ${primaryVibe.label.toLowerCase()} songs mix`);
    } else if (langPrefix) {
      vibeLabel = `${langLabel} Mix`;
      queries.push(`best ${langPrefix} songs playlist`);
      queries.push(`${langPrefix} chill acoustic hits`);
    } else {
      const tokens = normalizeTitleTokens(title).slice(0, 3).join(' ');
      vibeLabel = searchQuery ? `${searchQuery} Vibe` : 'Similar Vibes';
      queries.push(tokens ? `songs similar to ${tokens}` : 'chill indie pop vibes songs');
      queries.push(searchQuery ? `${searchQuery} similar songs mix` : 'relaxing acoustic chill music');
    }
  }

  return {
    vibeLabel,
    queries: Array.from(new Set(queries.map(q => q.trim()).filter(Boolean))).slice(0, 2)
  };
}

// =============================================================================
// QELORA Short Songs (YouTube Shorts Vertical Video Clips) Engine
// =============================================================================
const VISIONOS_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 15_7_3) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15';
let cachedVisitorId = '';
let cachedVisitorTime = 0;
const shortMediaCache = new Map(); // videoId -> { videoUrl, videoLen, videoMime, audioUrl, audioLen, audioMime, time }
const shortsFeedCache = new Map(); // key -> { shorts, time }

function fetchVisitorId(forceRefresh = false) {
  return new Promise((resolve) => {
    if (!forceRefresh && cachedVisitorId && Date.now() - cachedVisitorTime < 2 * 60 * 60 * 1000) {
      return resolve(cachedVisitorId);
    }
    const req = https.get('https://www.youtube.com/sw.js_data', {
      headers: { 'User-Agent': VISIONOS_UA },
      maxHeaderSize: 131072,
      timeout: 6000
    }, (res) => {
      let body = '';
      res.on('data', c => body += c);
      res.on('end', () => {
        const m = body.match(/"(Cg[A-Za-z0-9_%-]{20,})"/);
        if (m && m[1]) {
          cachedVisitorId = m[1];
          cachedVisitorTime = Date.now();
        }
        resolve(cachedVisitorId);
      });
    });
    req.on('error', () => resolve(cachedVisitorId));
    req.on('timeout', () => { try { req.destroy(); } catch (e) {} resolve(cachedVisitorId); });
  });
}

function resolveVisionOsShortMedia(videoId, forceRefresh = false) {
  return new Promise(async (resolve) => {
    if (!forceRefresh && shortMediaCache.has(videoId)) {
      const c = shortMediaCache.get(videoId);
      if (Date.now() - c.time < 45 * 60 * 1000) return resolve(c);
    }
    const visitorId = await fetchVisitorId(forceRefresh);
    const payload = JSON.stringify({
      context: {
        client: {
          clientName: 'VISIONOS',
          clientVersion: '1.02',
          deviceMake: 'Apple',
          deviceModel: 'RealityDevice17,1',
          userAgent: VISIONOS_UA,
          osName: 'visionOS',
          osVersion: '26.5.23O471',
          hl: 'en',
          timeZone: 'UTC',
          utcOffsetMinutes: 0,
          ...(visitorId ? { visitorData: visitorId } : {})
        }
      },
      videoId,
      contentCheckOk: true,
      racyCheckOk: true
    });

    const req = https.request({
      hostname: 'www.youtube.com',
      path: '/youtubei/v1/player?prettyPrint=false',
      method: 'POST',
      maxHeaderSize: 131072,
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(payload),
        'User-Agent': VISIONOS_UA,
        'X-Youtube-Client-Name': '101',
        'X-Youtube-Client-Version': '1.02',
        'Origin': 'https://www.youtube.com',
        ...(visitorId ? { 'X-Goog-Visitor-Id': visitorId } : {})
      },
      timeout: 8000
    }, (res) => {
      let body = '';
      res.on('data', c => body += c);
      res.on('end', () => {
        try {
          const d = JSON.parse(body);
          const sd = d.streamingData || {};
          const adaptive = sd.adaptiveFormats || [];
          const prog = sd.formats || [];

          // Prefer crisp H.264 (avc1) 480p / 360p / 720p vertical MP4 video (instant load + hardware decode!)
          const mp4Vids = adaptive.filter(f => f && f.url && String(f.mimeType || '').startsWith('video/mp4'));
          const avcVids = mp4Vids.filter(f => String(f.mimeType || '').includes('avc1'));
          const vidPool = avcVids.length > 0 ? avcVids : mp4Vids;
          let chosenVid = vidPool.find(f => f.itag === 135) ||
            vidPool.find(f => f.itag === 134) ||
            vidPool.find(f => f.itag === 136) ||
            vidPool.find(f => f.itag === 298) ||
            vidPool.sort((a, b) => (a.height || 9999) - (b.height || 9999))[0] ||
            prog.find(f => f && f.url);

          const mp4Auds = adaptive.filter(f => f && f.url && String(f.mimeType || '').startsWith('audio/mp4'));
          const chosenAud = mp4Auds.find(f => f.itag === 140) || mp4Auds.find(f => f.itag === 139) || mp4Auds[0] || chosenVid;

          if (!chosenVid || !chosenVid.url) return resolve(null);
          const hlsManifestUrl = sd.hlsManifestUrl || '';
          const vidWidth = parseInt(chosenVid.width || '0', 10) || 0;
          const vidHeight = parseInt(chosenVid.height || '0', 10) || 0;
          const result = {
            hlsManifestUrl,
            hlsPlaylistText: '',
            width: vidWidth,
            height: vidHeight,
            isVertical: vidHeight >= vidWidth,
            videoUrl: chosenVid.url,
            videoLen: parseInt(chosenVid.contentLength || '0', 10) || 0,
            videoMime: String(chosenVid.mimeType || 'video/mp4').split(';')[0].trim(),
            audioUrl: chosenAud ? chosenAud.url : chosenVid.url,
            audioLen: chosenAud ? (parseInt(chosenAud.contentLength || '0', 10) || 0) : 0,
            audioMime: chosenAud ? String(chosenAud.mimeType || 'audio/mp4').split(';')[0].trim() : 'audio/mp4',
            time: Date.now()
          };
          shortMediaCache.set(videoId, result);
          resolve(result);
        } catch (e) {
          resolve(null);
        }
      });
    });
    req.on('error', () => resolve(null));
    req.on('timeout', () => { try { req.destroy(); } catch (e) {} resolve(null); });
    req.write(payload);
    req.end();
  });
}

function proxyBoundedMedia(req, res, mediaUrl, contentLen, defaultMime) {
  const maxChunk = 524288; // 512 KB unthrottled burst
  let effectiveRange = req.headers.range || '';
  if (req.method !== 'HEAD' && contentLen > 0) {
    if (effectiveRange.startsWith('bytes=')) {
      const parts = effectiveRange.slice(6).trim().split('-');
      const start = parseInt(parts[0], 10);
      if (!isNaN(start) && start >= 0) {
        if (!parts[1]) {
          const end = Math.min(contentLen - 1, start + maxChunk - 1);
          effectiveRange = `bytes=${start}-${end}`;
        } else {
          const reqEnd = parseInt(parts[1], 10);
          if (!isNaN(reqEnd) && (reqEnd - start + 1) > maxChunk * 2) {
            const end = Math.min(contentLen - 1, start + maxChunk - 1);
            effectiveRange = `bytes=${start}-${end}`;
          }
        }
      }
    } else {
      const end = Math.min(contentLen - 1, maxChunk - 1);
      effectiveRange = `bytes=0-${end}`;
    }
  }

  const parsed = new URL(mediaUrl);
  const clientMod = parsed.protocol === 'https:' ? https : http;
  const headers = { 'User-Agent': VISIONOS_UA, 'Accept': '*/*' };
  if (effectiveRange) headers['Range'] = effectiveRange;

  const upReq = clientMod.request({
    hostname: parsed.hostname,
    port: parsed.port || (parsed.protocol === 'https:' ? 443 : 80),
    path: parsed.pathname + parsed.search,
    method: req.method === 'HEAD' ? 'HEAD' : 'GET',
    maxHeaderSize: 131072,
    headers,
    timeout: 15000
  }, (upRes) => {
    if (upRes.statusCode >= 300 && upRes.statusCode < 400 && upRes.headers.location) {
      upRes.resume();
      return proxyBoundedMedia(req, res, upRes.headers.location, contentLen, defaultMime);
    }
    const respHeaders = {
      'Content-Type': upRes.headers['content-type'] || defaultMime,
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'no-store',
      'Access-Control-Allow-Origin': '*'
    };
    if (upRes.headers['content-length']) respHeaders['Content-Length'] = upRes.headers['content-length'];
    if (upRes.headers['content-range']) respHeaders['Content-Range'] = upRes.headers['content-range'];
    res.writeHead(upRes.statusCode || 200, respHeaders);
    if (req.method === 'HEAD') { upRes.resume(); return res.end(); }
    upRes.pipe(res);
  });

  upReq.on('error', () => {
    if (!res.headersSent) res.writeHead(502, { 'Content-Type': 'text/plain' });
    if (!res.writableEnded) res.end();
  });
  req.on('close', () => { try { upReq.destroy(); } catch (e) {} });
  upReq.end();
}

function fetchFilteredShortHlsMaster(videoId, forceRefresh = false) {
  return new Promise(async (resolve) => {
    const media = await resolveVisionOsShortMedia(videoId, forceRefresh);
    if (!media || !media.hlsManifestUrl) return resolve(null);
    if (!forceRefresh && media.hlsPlaylistText && Date.now() - media.time < 45 * 60 * 1000) {
      return resolve(media.hlsPlaylistText);
    }
    const req = https.get(media.hlsManifestUrl, {
      headers: { 'User-Agent': VISIONOS_UA },
      maxHeaderSize: 131072,
      timeout: 8000
    }, (res) => {
      if (res.statusCode !== 200) { res.resume(); return resolve(null); }
      let raw = '';
      res.on('data', c => raw += c);
      res.on('end', () => {
        // Keep ONLY crisp fast-start H.264 (avc1) 360p-720p + highest AAC audio group (eliminates slow multi-audio negotiation!)
        const lines = raw.split(/\r?\n/);
        const has234Audio = lines.some(l => l.includes('GROUP-ID="234"'));
        const preferredAudioGroup = has234Audio ? '234' : null;
        const out = [];
        let skipNextUri = false;
        for (let i = 0; i < lines.length; i++) {
          const line = lines[i];
          if (line.startsWith('#EXT-X-MEDIA:') && preferredAudioGroup) {
            if (!line.includes(`GROUP-ID="${preferredAudioGroup}"`)) continue;
            out.push(line);
          } else if (line.startsWith('#EXT-X-STREAM-INF:')) {
            const isAvc = /avc1\./i.test(line);
            const resMatch = line.match(/RESOLUTION=(\d+)x(\d+)/i);
            const minDim = resMatch ? Math.min(parseInt(resMatch[1], 10), parseInt(resMatch[2], 10)) : 480;
            const audioMatch = line.match(/AUDIO="([^"]+)"/);
            const wrongAudio = preferredAudioGroup && audioMatch && audioMatch[1] !== preferredAudioGroup;
            if (!isAvc || wrongAudio || minDim < 300 || minDim > 720) {
              skipNextUri = true;
              continue;
            }
            skipNextUri = false;
            out.push(line);
          } else if (skipNextUri) {
            skipNextUri = false;
            continue;
          } else {
            out.push(line);
          }
        }
        const filtered = out.join('\n');
        media.hlsPlaylistText = filtered.includes('#EXT-X-STREAM-INF:') ? filtered : raw;
        // Silently warm InnerTube audio URL + Beat Map for this Short so Beat Glow activates immediately!
        resolveInnerTubePlayer(videoId).then(() => {
          getOrComputeBeatMap(videoId, 'short', 'low').catch(() => {});
        }).catch(() => {});
        resolve(media.hlsPlaylistText);
      });
    });
    req.on('error', () => resolve(null));
    req.on('timeout', () => { try { req.destroy(); } catch (e) {} resolve(null); });
  });
}

function parseViewCountText(str) {
  const s = String(str || '').toLowerCase().replace(/,/g, '');
  const m = s.match(/(\d+(?:\.\d+)?)\s*([kmb])?\s*view/);
  if (!m) return 0;
  let num = parseFloat(m[1]);
  if (!Number.isFinite(num)) return 0;
  if (m[2] === 'k') num *= 1e3;
  else if (m[2] === 'm') num *= 1e6;
  else if (m[2] === 'b') num *= 1e9;
  return Math.round(num);
}

const SPAM_SHORT_RE = /\b(gameplay|minecraft|fortnite|free fire|pubg|bgmi|prank|comedy|roast|podcast|interview|news|reaction|unboxing|tutorial|coding|makeup|cooking|recipe|mukbang|football skills|cricket highlights|mrbeast)\b/i;
const AESTHETIC_MUSIC_RE = /\b(song|songs|music|lyrics|lyric|aesthetic|edit|reels|reel|viral|trending|best part|slowed|reverb|cover|vocal|singing|chorus|melody|vibe|vibes|acoustic|mashup|status|lofi|lo-fi|soundtrack|bgm)\b/i;

function searchYouTubeShorts(query, limit = 18) {
  return new Promise((resolve) => {
    const payload = JSON.stringify({
      context: { client: { clientName: 'WEB', clientVersion: '2.20250501.00.00', hl: 'en', gl: 'US' } },
      query
    });
    const req = https.request({
      hostname: 'www.youtube.com',
      path: '/youtubei/v1/search?prettyPrint=false',
      method: 'POST',
      maxHeaderSize: 131072,
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(payload),
        'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
      },
      timeout: 8000
    }, (res) => {
      let body = '';
      res.on('data', c => body += c);
      res.on('end', () => {
        try {
          const json = JSON.parse(body);
          const clips = [];
          const seen = new Set();
          const cleanShortTitle = (t) => String(t || '')
            .replace(/#[a-zA-Z0-9_]+/g, '')
            .replace(/\s*\|\s*$/, '')
            .replace(/\s+/g, ' ')
            .trim() || String(t || '').trim();
          const pushCurated = (id, rawOriginal, uploader, sec, viewsText, isNativeShort) => {
            if (!id || id.length !== 11 || seen.has(id)) return;
            const rawTitle = cleanShortTitle(rawOriginal);
            if (!rawTitle || SPAM_SHORT_RE.test(rawOriginal)) return;
            const views = parseViewCountText(viewsText);
            const aestheticBoost = AESTHETIC_MUSIC_RE.test(rawOriginal) ? 250000 : 0;
            const verticalBoost = isNativeShort ? 300000 : 0;
            const cleaned = cleanTrackInfo(rawTitle, uploader);
            seen.add(id);
            clips.push({
              id,
              title: cleaned.title || rawTitle,
              artist: cleaned.artist && cleaned.artist !== 'Unknown Artist' ? cleaned.artist : 'Aesthetic Cut',
              duration: sec,
              durationStr: formatDuration(sec),
              thumbnail: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
              views,
              viewsLabel: views >= 1e6 ? `${(views / 1e6).toFixed(1)}M` : (views >= 1e3 ? `${Math.round(views / 1e3)}K` : ''),
              score: views + aestheticBoost + verticalBoost,
              isVertical: Boolean(isNativeShort),
              isShort: true
            });
          };
          const walk = (node) => {
            if (!node || typeof node !== 'object' || clips.length >= limit * 2) return;
            if (node.shortsLockupViewModel) {
              const s = node.shortsLockupViewModel;
              const id = s.onTap?.innertubeCommand?.reelWatchEndpoint?.videoId || s.entityId?.replace(/^shorts-shelf-item-/, '') || '';
              const orig = s.overlayMetadata?.primaryText?.content || s.accessibilityText || '';
              const viewsText = s.overlayMetadata?.secondaryText?.content || s.accessibilityText || '';
              pushCurated(id, orig, '', 35, viewsText, true);
              return;
            }
            if (node.reelItemRenderer && node.reelItemRenderer.videoId) {
              const r = node.reelItemRenderer;
              const orig = r.headline?.simpleText || '';
              const viewsText = r.viewCountText?.simpleText || '';
              pushCurated(r.videoId, orig, '', 35, viewsText, true);
              return;
            }
            if (node.videoRenderer && node.videoRenderer.videoId) {
              const vr = node.videoRenderer;
              const durText = vr.lengthText?.simpleText || '';
              const sec = parseDurationTextToSec(durText);
              if (sec >= 12 && sec <= 75) {
                const orig = (vr.title?.runs || []).map(x => x.text).join('') || vr.title?.simpleText || '';
                const uploader = vr.ownerText?.runs?.[0]?.text || '';
                const viewsText = vr.viewCountText?.simpleText || vr.shortViewCountText?.simpleText || '';
                pushCurated(vr.videoId, orig, uploader, sec, viewsText, false);
              }
              return;
            }
            if (Array.isArray(node)) { for (const x of node) walk(x); }
            else { for (const k of Object.keys(node)) walk(node[k]); }
          };
          walk(json);
          // Rank most popular & aesthetic vertical Shorts first
          clips.sort((a, b) => (b.score || 0) - (a.score || 0));
          resolve(clips.slice(0, limit));
        } catch (e) { resolve([]); }
      });
    });
    req.on('error', () => resolve([]));
    req.on('timeout', () => { try { req.destroy(); } catch (e) {} resolve([]); });
    req.write(payload);
    req.end();
  });
}

// =============================================================================
// QELORA Connect — Spotify Connect–Style Remote Playback + LAN UDP Discovery
// =============================================================================
const REMOTE_TOKEN = crypto.randomBytes(6).toString('hex');
const REMOTE_PAIR_CODE = String(100000 + (parseInt(REMOTE_TOKEN.slice(0, 6), 16) % 900000));
const DEVICE_NAME = (os.hostname() || 'Mac').replace(/\.local$/i, '');
const DISCOVERY_PORT = 54322;

let remotePlaybackState = {
  deviceName: DEVICE_NAME,
  platform: 'mac',
  track: null,
  isPlaying: false,
  currentTime: 0,
  duration: 0,
  volume: 0.8,
  shuffleMode: 'off',
  repeatMode: 'off',
  queue: [],
  updatedAt: Date.now()
};
const remoteSseClients = new Set(); // { res, role: 'host' | 'remote' }

function getLocalLanIp() {
  const ifaces = os.networkInterfaces();
  let fallback = '127.0.0.1';
  for (const name of Object.keys(ifaces)) {
    for (const iface of ifaces[name] || []) {
      if (iface.family === 'IPv4' && !iface.internal) {
        if (/^en0$|^en1$|^wlan0$/i.test(name)) return iface.address;
        fallback = iface.address;
      }
    }
  }
  return fallback;
}

function broadcastSse(eventName, payload, targetRole = null) {
  const frame = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const client of Array.from(remoteSseClients)) {
    if (targetRole && client.role !== targetRole) continue;
    try {
      client.res.write(frame);
    } catch (e) {
      remoteSseClients.delete(client);
    }
  }
}

// Start lightweight UDP Discovery responder so Android QELORA finds this Mac with 1 tap!
try {
  const udpResponder = dgram.createSocket({ type: 'udp4', reuseAddr: true });
  udpResponder.on('message', (msg, rinfo) => {
    if (msg.toString('utf8').trim() === 'QELORA_DISCOVER') {
      const reply = Buffer.from(JSON.stringify({
        app: 'QELORA',
        deviceName: DEVICE_NAME,
        platform: 'mac',
        ip: getLocalLanIp(),
        port: Number(PORT),
        token: REMOTE_TOKEN,
        pairCode: REMOTE_PAIR_CODE
      }));
      udpResponder.send(reply, rinfo.port, rinfo.address, () => {});
    }
  });
  udpResponder.on('error', () => {});
  udpResponder.bind(DISCOVERY_PORT);
} catch (e) {}

function discoverLanDevices(timeoutMs = 1100) {
  return new Promise((resolve) => {
    const found = new Map();
    const selfIp = getLocalLanIp();
    try {
      const sock = dgram.createSocket('udp4');
      sock.on('message', (msg) => {
        try {
          const d = JSON.parse(msg.toString('utf8'));
          if (d && d.app === 'QELORA' && d.ip && d.ip !== selfIp) {
            found.set(`${d.ip}:${d.port}`, d);
          }
        } catch (e) {}
      });
      sock.on('error', () => {});
      sock.bind(() => {
        try {
          sock.setBroadcast(true);
          const ping = Buffer.from('QELORA_DISCOVER');
          sock.send(ping, DISCOVERY_PORT, '255.255.255.255', () => {});
        } catch (e) {}
      });
      setTimeout(() => {
        try { sock.close(); } catch (e) {}
        resolve(Array.from(found.values()));
      }, timeoutMs);
    } catch (e) {
      resolve([]);
    }
  });
}

// HTTP Server
const server = http.createServer(async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS, DELETE');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Range');

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    return res.end();
  }

  const reqUrl = new URL(req.url, `http://${req.headers.host || '127.0.0.1'}`);
  const pathname = reqUrl.pathname;
  const query = Object.fromEntries(reqUrl.searchParams.entries());

  // Static files handling (including /remote standalone mobile controller page)
  if (pathname === '/' || pathname === '/index.html' || pathname === '/remote' || (!pathname.startsWith('/api') && !pathname.startsWith('/stream'))) {
    let filePath = pathname === '/' ? '/index.html' : (pathname === '/remote' ? '/remote.html' : pathname);
    const staticDir = path.join(__dirname, '..', 'ui');
    const fullPath = path.join(staticDir, filePath);

    if (fs.existsSync(fullPath) && fs.statSync(fullPath).isFile()) {
      const ext = path.extname(fullPath).toLowerCase();
      const mimeTypes = {
        '.html': 'text/html; charset=utf-8',
        '.css': 'text/css; charset=utf-8',
        '.js': 'application/javascript; charset=utf-8',
        '.json': 'application/json',
        '.png': 'image/png',
        '.jpg': 'image/jpeg',
        '.svg': 'image/svg+xml',
        '.ico': 'image/x-icon',
        '.woff2': 'font/woff2'
      };
      const contentType = mimeTypes[ext] || 'application/octet-stream';
      res.writeHead(200, { 'Content-Type': contentType, 'Cache-Control': 'no-store, no-cache, must-revalidate' });
      return fs.createReadStream(fullPath).pipe(res);
    }
  }

  // --- API: Status check ---
  if (pathname === '/api/status') {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    return res.end(JSON.stringify({
      app: 'QELORA',
      status: 'ok',
      platform: 'mac',
      deviceName: DEVICE_NAME,
      selfContained: IS_SELF_CONTAINED,
      node: process.execPath,
      scriptPath: __filename,
      ytdlp: YTDLP_BIN,
      ffmpeg: FFMPEG_BIN,
      cacheDir: CACHE_DIR,
      downloadsDir: DOWNLOADS_DIR,
      version: '2.7.3'
    }));
  }

  // --- API: Followed Artists Library (GET / POST / DELETE) ---
  if (pathname === '/api/artists') {
    if (req.method === 'GET') {
      const list = readJSON(ARTISTS_FILE, []);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify(list));
    }
    if (req.method === 'POST') {
      let body = '';
      req.on('data', chunk => body += chunk);
      req.on('end', async () => {
        try {
          const item = JSON.parse(body || '{}');
          const cleanName = String(item.name || '').replace(/\s*-\s*Topic$/i, '').trim();
          if (!cleanName) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: 'Missing artist name' }));
          }
          let avatar = item.avatar || '';
          if (!avatar) {
            const sample = await searchYouTube(`${cleanName} official audio`, 3, false);
            if (sample[0] && sample[0].thumbnail) avatar = sample[0].thumbnail;
          }
          const list = readJSON(ARTISTS_FILE, []);
          const existing = list.find(a => a && a.name && a.name.toLowerCase() === cleanName.toLowerCase());
          const updatedEntry = {
            name: cleanName,
            avatar: avatar || (existing && existing.avatar) || '',
            followedAt: (existing && existing.followedAt) || Date.now()
          };
          const next = [updatedEntry, ...list.filter(a => a && a.name && a.name.toLowerCase() !== cleanName.toLowerCase())];
          writeJSON(ARTISTS_FILE, next);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: true, artist: updatedEntry, artists: next }));
        } catch (e) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: false, error: e.message }));
        }
      });
      return;
    }
    if (req.method === 'DELETE') {
      const name = String(query.name || '').trim().toLowerCase();
      const list = readJSON(ARTISTS_FILE, []);
      const next = list.filter(a => a && a.name && a.name.toLowerCase() !== name);
      writeJSON(ARTISTS_FILE, next);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: true, artists: next }));
    }
  }

  // --- API: Shuffle Songs Across All Followed Artists ---
  if (pathname === '/api/artists/shuffle') {
    try {
      const artists = readJSON(ARTISTS_FILE, []);
      if (artists.length === 0) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ artists: [], tracks: [] }));
      }
      const disliked = readJSON(DISLIKED_FILE, []);
      const dislikedIds = new Set(disliked.map(t => t.id));
      const pickedArtists = shuffleArray(artists).slice(0, 6);
      const sets = await Promise.all(pickedArtists.map(a => searchYouTube(`${a.name} songs official audio`, 8, false)));

      const seenIds = new Set();
      const mixed = [];
      const maxLen = Math.max(...sets.map(s => s.length), 0);
      for (let i = 0; i < maxLen; i++) {
        for (const list of sets) {
          const t = list[i];
          if (!t || !t.id || seenIds.has(t.id) || dislikedIds.has(t.id)) continue;
          if (t.duration && t.duration > 1200) continue;
          if (mixed.some(ex => isSameSongTitle(ex.title, t.title))) continue;
          seenIds.add(t.id);
          mixed.push(t);
        }
      }
      const shuffled = shuffleArray(mixed).slice(0, 30);
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      return res.end(JSON.stringify({ artists: pickedArtists.map(a => a.name), tracks: shuffled }));
    } catch (e) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: e.message, tracks: [] }));
    }
  }

  // --- API: Zero-Permission Real-Time Beat Map (50 fps Biquad + Beat Onset) ---
  if (pathname === '/api/beat-map') {
    const videoId = (query.id || '').trim();
    const kind = query.kind === 'short' ? 'short' : 'song';
    const quality = (query.quality || 'auto').trim();
    if (!/^[a-zA-Z0-9_-]{11}$/.test(videoId)) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ ok: false, error: 'Invalid video id' }));
    }
    try {
      const map = await getOrComputeBeatMap(videoId, kind, quality);
      if (!map) {
        res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
        return res.end(JSON.stringify({ ok: false, id: videoId, complete: false, fps: 50, duration: 0, frames: [] }));
      }
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      return res.end(JSON.stringify({
        ok: true,
        id: map.id,
        fps: map.fps,
        duration: map.duration,
        complete: map.complete,
        frames: map.frames
      }));
    } catch (e) {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      return res.end(JSON.stringify({ ok: false, id: videoId, complete: false, frames: [] }));
    }
  }

  // --- API: Record Watched Short persistently on disk so it NEVER repeats ---
  if (pathname === '/api/shorts/watched' && req.method === 'POST') {
    let body = '';
    req.on('data', chunk => { body += chunk; if (body.length > 65536) body = body.slice(0, 65536); });
    req.on('end', () => {
      try {
        const item = JSON.parse(body || '{}');
        const id = String(item.id || '').trim();
        const title = String(item.title || '').trim();
        if (/^[a-zA-Z0-9_-]{11}$/.test(id)) {
          const store = readJSON(WATCHED_SHORTS_FILE, { ids: [], titles: [] });
          if (!Array.isArray(store.ids)) store.ids = [];
          if (!Array.isArray(store.titles)) store.titles = [];
          if (!store.ids.includes(id)) {
            store.ids.push(id);
            if (store.ids.length > 1500) store.ids = store.ids.slice(-1500);
          }
          const tk = title.toLowerCase()
            .replace(/[^\p{L}\p{N}\s]/gu, ' ')
            .replace(/\b(shorts?|reels?|aesthetic|lyrics?|edit|viral|trending|status|whatsapp|slowed|reverb|song|music|best|part|full|hd|4k|video|audio|official)\b/g, ' ')
            .replace(/\s+/g, ' ').trim().slice(0, 48);
          if (tk.length >= 4 && !store.titles.includes(tk)) {
            store.titles.push(tk);
            if (store.titles.length > 700) store.titles = store.titles.slice(-700);
          }
          writeJSON(WATCHED_SHORTS_FILE, store);
        }
      } catch (e) {}
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ ok: true }));
    });
    return;
  }

  // --- API: Short Songs Vertical Video Feed (Fresh Never-Watched + Multi-Wave Discovery) ---
  if (pathname === '/api/shorts') {
    const customQ = (query.q || '').trim();
    const page = Math.max(0, parseInt(query.page || '0', 10) || 0);
    const excludeRaw = (query.exclude || '').trim();

    try {
      const history = readJSON(HISTORY_FILE, []);
      const favorites = readJSON(FAVORITES_FILE, []);
      const artists = readJSON(ARTISTS_FILE, []);
      const disliked = readJSON(DISLIKED_FILE, []);
      const watchedStore = readJSON(WATCHED_SHORTS_FILE, { ids: [], titles: [] });
      const excludeSet = new Set([
        ...(excludeRaw ? excludeRaw.split(',').map(x => x.trim()).filter(Boolean) : []),
        ...(Array.isArray(watchedStore.ids) ? watchedStore.ids : [])
      ]);
      const dislikedIds = new Set(disliked.map(t => t.id));

      const CURATED_VIRAL_SHORT_QUERIES = [
        'viral instagram reels aesthetic song lyrics #shorts',
        'most popular aesthetic song best part edit #shorts',
        'trending instagram reels music aesthetic lyrics #shorts',
        'viral slowed reverb aesthetic song edit #shorts',
        'best part of viral song aesthetic lyrics #shorts',
        'popular hindi aesthetic song reels lyrics #shorts',
        'trending english aesthetic song edit reels #shorts',
        'night drive aesthetic song best part #shorts',
        'goosebumps live vocal singing best part #shorts',
        'viral indie aesthetic song lyrics edit #shorts',
        'bollywood iconic song best part aesthetic reels #shorts',
        'most viewed song highlight lyrics edit #shorts',
        'viral acoustic cover best part singing #shorts',
        'cinematic aesthetic music edit trending reels #shorts',
        'romantic aesthetic song chorus lyrics reels #shorts',
        'trending phonk electronic aesthetic edit #shorts',
        'iconic pop chorus best part aesthetic #shorts',
        'late night chill aesthetic song lyrics reels #shorts',
        'viral r&b soul song best part edit #shorts',
        'popular bangla aesthetic song lyrics reels #shorts',
        'lofi slowed aesthetic rain song lyrics #shorts',
        'heart touching song lyrics status aesthetic #shorts',
        'best bridge of song goosebumps reels #shorts',
        'midnight vibes slowed song lyrics edit #shorts',
        'dreamy indie pop lyrics aesthetic reels #shorts',
        'punjabi aesthetic love song reels lyrics #shorts',
        'urdu sufi aesthetic song best part #shorts',
        'unplugged guitar song lyrics aesthetic #shorts',
        'viral piano cover song aesthetic reels #shorts',
        'sad aesthetic slowed song lyrics edit #shorts',
        'sunset drive chill song lyrics reels #shorts',
        'viral duet vocal harmony song #shorts',
        '2025 2026 trending aesthetic music edit #shorts',
        'underrated gem song chorus aesthetic lyrics #shorts',
        'spanish latin viral song aesthetic reels #shorts',
        'kpop vocal bridge goosebumps aesthetic #shorts',
        'bedroom pop chill aesthetic lyrics #shorts',
        'arijit singh aesthetic lofi best part #shorts',
        'the weeknd dark synth aesthetic edit #shorts',
        'chase atlantic late night vibe edit #shorts',
        'arctic monkeys slowed aesthetic lyrics #shorts',
        'taylor swift best bridge live tour #shorts',
        'lana del rey dreamy aesthetic song edit #shorts',
        'billie eilish whisper vocal best part #shorts',
        'acoustic sunset rooftop singing session #shorts',
        'concert crowd singing chorus chills #shorts',
        'tiny desk live soulful vocal clip #shorts',
        'spotify viral hits chorus snippet #shorts',
        'slowed + reverb anime night aesthetic song #shorts',
        'chill r&b neo soul vocal run #shorts'
      ];

      const seedOffset = Math.max(0, parseInt(query.seed || '0', 10) || 0);
      const excludeTitlesRaw = (query.excludeTitles || '').trim();
      const normalizeShortTitle = (t) => String(t || '').toLowerCase()
        .replace(/[^\p{L}\p{N}\s]/gu, ' ')
        .replace(/\b(shorts?|reels?|aesthetic|lyrics?|edit|viral|trending|status|whatsapp|slowed|reverb|song|music|best|part|full|hd|4k|video|audio|official|use|headphones|for|the|and|with|you|your|this|that|from)\b/g, ' ')
        .replace(/\s+/g, ' ').trim().slice(0, 48);
      const shortCoreTokens = (norm) => norm.split(' ').filter(w => w.length >= 3);
      const isFuzzyDuplicateShort = (norm, existingNorms) => {
        if (!norm || norm.length < 4) return false;
        const toks = shortCoreTokens(norm);
        for (const ex of existingNorms) {
          if (!ex) continue;
          if (norm === ex) return true;
          if (norm.length >= 8 && ex.length >= 8 && (norm.includes(ex) || ex.includes(norm))) return true;
          if (toks.length >= 2) {
            const exToks = shortCoreTokens(ex);
            if (exToks.length >= 2) {
              const exSet = new Set(exToks);
              let overlap = 0;
              for (const w of toks) if (exSet.has(w)) overlap++;
              if (overlap / Math.min(toks.length, exToks.length) >= 0.6) return true;
            }
          }
        }
        return false;
      };

      // Build huge personalized + rotated query deck
      const queryDeck = [];
      if (customQ) {
        const suffixes = [
          'aesthetic song best part reels #shorts',
          'viral song lyrics edit #shorts',
          'most popular song highlight #shorts',
          'slowed reverb aesthetic edit #shorts',
          'live concert vocal best part #shorts',
          'chill remix aesthetic #shorts'
        ];
        for (let i = 0; i < suffixes.length; i++) {
          queryDeck.push(`${customQ} ${suffixes[(page + seedOffset + i) % suffixes.length]}`);
        }
      } else {
        const tasteSeeds = [...history.slice(0, 12), ...favorites.slice(0, 12)].map(t => `${t.title || ''} ${t.artist || ''}`).join(' ');
        const { languages } = detectVibeProfile(tasteSeeds);
        // Inject fresh artist & track queries from user taste!
        for (const a of artists.slice(0, 8)) {
          if (a && a.name) queryDeck.push(`${a.name} best part aesthetic song lyrics #shorts`);
        }
        for (const t of [...history.slice(0, 6), ...favorites.slice(0, 6)]) {
          if (t && t.title && t.duration && t.duration < 420) {
            const cleanT = String(t.title).replace(/\(.*?\)|\[.*?\]|\|.*$/g, '').trim();
            if (cleanT.length >= 3 && cleanT.length <= 36) {
              queryDeck.push(`${cleanT} best part edit #shorts`);
            }
          }
        }
        for (const lang of languages.slice(0, 2)) {
          queryDeck.push(`${lang.key} viral instagram reels aesthetic song #shorts`);
          queryDeck.push(`${lang.key} trending chorus lyrics edit #shorts`);
        }
        queryDeck.push(...CURATED_VIRAL_SHORT_QUERIES);
      }

      const seen = new Set(excludeSet);
      const seenTitles = [
        ...(excludeTitlesRaw ? excludeTitlesRaw.split('||').join('|').split('|').map(x => normalizeShortTitle(x)).filter(x => x.length >= 4) : []),
        ...(Array.isArray(watchedStore.titles) ? watchedStore.titles.slice(-400) : [])
      ];
      const shorts = [];

      const pickFreshQueries = (count) => {
        const picked = [];
        const total = queryDeck.length;
        const startOffset = ((page * 5) + seedOffset * 7 + usedShortQueryIdxHistory.length * 3) % Math.max(1, total);
        for (let step = 0; step < total && picked.length < count; step++) {
          const idx = (startOffset + step * 5) % total;
          const q = queryDeck[idx];
          if (!usedShortQueryIdxHistory.includes(q)) {
            usedShortQueryIdxHistory.push(q);
            if (usedShortQueryIdxHistory.length > Math.max(12, total - 8)) usedShortQueryIdxHistory.shift();
            picked.push(q);
          }
        }
        while (picked.length < count && queryDeck.length > 0) {
          picked.push(queryDeck[(startOffset + picked.length) % queryDeck.length]);
        }
        return picked;
      };

      const collectWave = async (queryCount) => {
        const qList = pickFreshQueries(queryCount);
        const sets = await Promise.all(qList.map(q => searchYouTubeShorts(q, 24)));
        const maxLen = Math.max(...sets.map(s => s.length), 0);
        for (let i = 0; i < maxLen; i++) {
          for (const list of sets) {
            const item = list[i];
            if (!item || !item.id || seen.has(item.id) || dislikedIds.has(item.id)) continue;
            const tk = normalizeShortTitle(`${item.title || ''} ${item.artist && item.artist !== 'Aesthetic Cut' ? item.artist : ''}`);
            if (isFuzzyDuplicateShort(tk, seenTitles)) continue;
            seen.add(item.id);
            if (tk.length >= 4) seenTitles.push(tk);
            shorts.push(item);
          }
        }
      };

      // Wave 1 (4 parallel diverse searches) -> automatically run Wave 2 if fewer than 12 unseen clips!
      await collectWave(4);
      if (shorts.length < 12) {
        await collectWave(4);
      }

      // Shuffle slightly within top popular tiers so first clip varies fresh each open!
      shorts.sort((a, b) => (b.score || 0) - (a.score || 0));
      const topBucket = shuffleArray(shorts.slice(0, Math.min(8, shorts.length)));
      const restBucket = shorts.slice(topBucket.length);
      const finalList = [...topBucket, ...restBucket].slice(0, 22);

      // Proactively pre-warm HLS manifests & Beat Glow audio URLs for the top 5 clips so startup is near-instant!
      finalList.slice(0, 5).forEach((clip, idx) => {
        fetchFilteredShortHlsMaster(clip.id, false).catch(() => {});
        if (idx < 2) {
          resolveInnerTubePlayer(clip.id).catch(() => {});
        }
      });
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      return res.end(JSON.stringify({ shorts: finalList, page, hasMore: true }));
    } catch (e) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ shorts: [], error: e.message }));
    }
  }

  // --- API: Short Songs Single-Stream Synced Native HLS (Zero Sync Lag!) ---
  if (pathname === '/api/short-hls' || pathname === '/api/short-hls.m3u8') {
    const videoId = (query.id || '').trim();
    if (!/^[a-zA-Z0-9_-]{11}$/.test(videoId)) {
      res.writeHead(400, { 'Content-Type': 'text/plain' });
      return res.end('Invalid short id');
    }
    const forceHlsRefresh = query.refresh === '1' || query.refresh === 'true';
    // Optional pre-warm hint for next 3 clips in background
    const nextIds = (query.prewarm || '').split(',').map(x => x.trim()).filter(x => /^[a-zA-Z0-9_-]{11}$/.test(x));
    nextIds.slice(0, 3).forEach(nid => {
      fetchFilteredShortHlsMaster(nid, false).catch(() => {});
    });

    let manifest = await fetchFilteredShortHlsMaster(videoId, forceHlsRefresh);
    if (!manifest) manifest = await fetchFilteredShortHlsMaster(videoId, true);
    if (!manifest) {
      res.writeHead(502, { 'Content-Type': 'text/plain' });
      return res.end('Short HLS unavailable');
    }
    res.writeHead(200, {
      'Content-Type': 'application/vnd.apple.mpegurl',
      'Cache-Control': 'no-store',
      'Access-Control-Allow-Origin': '*'
    });
    return res.end(manifest);
  }

  // --- API: Proactive Queue Preloader (Sequential non-competing HQ preload + URL warmup!) ---
  if (pathname === '/api/preload') {
    const rawIds = (query.ids || query.id || '').split(',').map(x => x.trim()).filter(x => /^[a-zA-Z0-9_-]{11}$/.test(x));
    const reqQ = String(query.quality || 'auto').toLowerCase();
    const profile = getQualityProfile(reqQ === 'auto' ? '192k' : reqQ);
    const preloaded = [];
    for (const vid of rawIds.slice(0, 3)) {
      const status = hlsJobManager.enqueuePreload(vid, profile.key);
      preloaded.push({ id: vid, status, quality: profile.key });
    }
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    return res.end(JSON.stringify({ ok: true, preloaded }));
  }

  // --- API: Hover URL Prewarmer (Resolves direct YouTube stream URL ahead of click for instant start!) ---
  if (pathname === '/api/preload-url') {
    const videoId = query.id;
    if (!videoId || !/^[a-zA-Z0-9_-]{11}$/.test(videoId)) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ ok: false }));
    }
    const lowProfile = getQualityProfile('low');
    resolveDirectAudioUrl(videoId, lowProfile.ytFormat, `${videoId}_low`).catch(() => {});
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    return res.end(JSON.stringify({ ok: true, warming: videoId }));
  }

  // --- API: Seamless High-Quality Upgrade Readiness Check ---
  if (pathname === '/api/hq-status') {
    const videoId = query.id;
    const targetRaw = String(query.target || '192k').toLowerCase();
    const pos = Math.max(0, Number(query.pos) || 0);
    if (!videoId || !/^[a-zA-Z0-9_-]{11}$/.test(videoId)) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ ready: false, error: 'Invalid video ID' }));
    }
    const targetProfile = getQualityProfile(targetRaw === 'low' ? '192k' : targetRaw);
    const job = hlsJobManager.getJob(videoId, targetProfile.key, 0);
    const prog = job.getBufferProgress();
    const minNeeded = Math.max(pos + 16, 22);
    const ready = prog.complete || (prog.bufferedSeconds >= minNeeded);
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    return res.end(JSON.stringify({
      ready,
      complete: prog.complete,
      bufferedSeconds: Math.round(prog.bufferedSeconds * 10) / 10,
      quality: targetProfile.key,
      url: `/api/hls/${videoId}/${targetProfile.key}/playlist.m3u8`
    }));
  }

  // --- API: Short Songs Direct Video & Synced Audio Streams (VISIONOS 1.02 Bounded 206) ---
  if (pathname === '/api/short-video' || pathname === '/api/short-audio') {
    const videoId = (query.id || '').trim();
    if (!/^[a-zA-Z0-9_-]{11}$/.test(videoId)) {
      res.writeHead(400, { 'Content-Type': 'text/plain' });
      return res.end('Invalid short id');
    }
    const isVideo = pathname === '/api/short-video';
    let media = await resolveVisionOsShortMedia(videoId, false);
    if (!media) media = await resolveVisionOsShortMedia(videoId, true);
    if (!media) {
      res.writeHead(502, { 'Content-Type': 'text/plain' });
      return res.end('Short stream unavailable');
    }
    return proxyBoundedMedia(
      req, res,
      isVideo ? media.videoUrl : media.audioUrl,
      isVideo ? media.videoLen : media.audioLen,
      isVideo ? media.videoMime : media.audioMime
    );
  }

  // --- API: QELORA Connect — Remote Playback Control & Pairing ---
  if (pathname === '/api/remote/info') {
    const ip = getLocalLanIp();
    const baseUrl = `http://${ip}:${PORT}`;
    // Native QELORA deep-link so scanning the QR opens the native QELORA Android app directly (ZERO browser!)
    const pairUrl = `qelora://connect?host=${ip}:${PORT}&token=${REMOTE_TOKEN}`;
    const activeRemotes = Array.from(remoteSseClients).filter(c => c.role === 'remote').length;
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    return res.end(JSON.stringify({
      app: 'QELORA',
      deviceName: DEVICE_NAME,
      platform: 'mac',
      ip,
      port: Number(PORT),
      token: REMOTE_TOKEN,
      pairCode: REMOTE_PAIR_CODE,
      pairUrl,
      baseUrl,
      activeRemotes
    }));
  }

  if (pathname === '/api/remote/discover') {
    const devices = await discoverLanDevices(1100);
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    return res.end(JSON.stringify({ devices }));
  }

  if (pathname === '/api/remote/state') {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    return res.end(JSON.stringify(remotePlaybackState));
  }

  if (pathname === '/api/remote/sync' && req.method === 'POST') {
    let body = '';
    req.on('data', chunk => body += chunk);
    req.on('end', () => {
      try {
        const snap = JSON.parse(body || '{}');
        remotePlaybackState = {
          ...remotePlaybackState,
          ...snap,
          deviceName: DEVICE_NAME,
          platform: 'mac',
          updatedAt: Date.now()
        };
        broadcastSse('state', remotePlaybackState, 'remote');
      } catch (e) {}
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{"ok":true}');
    });
    return;
  }

  if (pathname === '/api/remote/command' && req.method === 'POST') {
    let body = '';
    req.on('data', chunk => body += chunk);
    req.on('end', () => {
      try {
        const cmd = JSON.parse(body || '{}');
        const tok = String(cmd.token || query.token || '');
        if (tok && tok !== REMOTE_TOKEN && tok !== REMOTE_PAIR_CODE) {
          res.writeHead(403, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ ok: false, error: 'Invalid pairing token' }));
        }
        broadcastSse('command', { ...cmd, ts: Date.now() }, 'host');
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ ok: true }));
      } catch (e) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ ok: false, error: e.message }));
      }
    });
    return;
  }

  if (pathname === '/api/remote/events') {
    const role = query.role === 'host' ? 'host' : 'remote';
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-store',
      'Connection': 'keep-alive',
      'Access-Control-Allow-Origin': '*'
    });
    res.write(': connected\n\n');
    const clientObj = { res, role };
    remoteSseClients.add(clientObj);
    if (role === 'remote') {
      res.write(`event: state\ndata: ${JSON.stringify(remotePlaybackState)}\n\n`);
      broadcastSse('remotes', { count: Array.from(remoteSseClients).filter(c => c.role === 'remote').length }, 'host');
    }
    const heartbeat = setInterval(() => {
      try { res.write(': ping\n\n'); } catch (e) { clearInterval(heartbeat); }
    }, 20000);
    req.on('close', () => {
      clearInterval(heartbeat);
      remoteSseClients.delete(clientObj);
      if (role === 'remote') {
        broadcastSse('remotes', { count: Array.from(remoteSseClients).filter(c => c.role === 'remote').length }, 'host');
      }
    });
    return;
  }

  // --- API: Browse All Genres ---
  if (pathname === '/api/genres') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ genres: GENRES }));
  }

  // --- API: Synced & Plain Lyrics ---
  if (pathname === '/api/lyrics') {
    const title = query.title || '';
    const artist = query.artist || '';
    const duration = Number(query.duration) || 0;
    const videoId = query.id || '';
    if (!title) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ found: false, error: 'Missing track title' }));
    }
    fetchLyrics(title, artist, duration, videoId).then(data => {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(data));
    }).catch(err => {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ found: false, error: err.message }));
    });
    return;
  }

  // --- API: Search ---
  if (pathname === '/api/search') {
    const q = (query.q || '').trim();
    if (!q) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ results: [] }));
    }
    const limit = parseInt(query.limit, 10) || 20;
    try {
      const results = await searchYouTube(q, limit);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ query: q, results }));
    } catch (e) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: e.message }));
    }
  }

  // --- API: Artist Profile & Full Song Catalog ---
  if (pathname === '/api/artist') {
    const rawName = (query.name || '').trim();
    if (!rawName) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'Missing artist name', tracks: [] }));
    }

    const displayName = rawName.replace(/\s*-\s*Topic$/i, '').trim();
    const cleaned = cleanArtistName(displayName) || displayName;
    const normTarget = displayName.toLowerCase();
    const normClean = cleaned.toLowerCase();
    const artistTokens = normClean
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter(w => w.length >= 2 && !['the', 'official', 'music', 'topic', 'vevo', 'records', 'channel'].includes(w));

    try {
      const favorites = readJSON(FAVORITES_FILE, []);
      const disliked = readJSON(DISLIKED_FILE, []);
      const dislikedIds = new Set(disliked.map(t => t.id));
      const junkRe = /\b(reaction|interview|podcast|tutorial|lesson|karaoke|ringtone|vlog|prank|news|explained|behind\s*the\s*scenes|type\s*beat|how\s*to\s*sing)\b/i;

      const strictMatchesArtist = (track) => {
        if (!track || !track.id) return false;
        const a = String(track.artist || '').toLowerCase().replace(/\s*-\s*topic$/i, '').trim();
        const t = String(track.title || '').toLowerCase();
        if (junkRe.test(t)) return false;
        if (normClean.length >= 2 && (a === normClean || a.includes(normClean) || t.includes(normClean))) return true;
        if (normTarget.length >= 2 && (a === normTarget || a.includes(normTarget) || t.includes(normTarget))) return true;
        if (artistTokens.length >= 2) {
          const hay = `${a} ${t}`.replace(/[^a-z0-9\s]/g, ' ');
          const matched = artistTokens.filter(tok => new RegExp(`\\b${tok}\\b`, 'i').test(hay)).length;
          return matched === artistTokens.length || (artistTokens.length >= 3 && matched >= artistTokens.length - 1);
        }
        return false;
      };

      const scoreArtistTrack = (track) => {
        const a = String(track.artist || '').toLowerCase();
        const t = String(track.title || '').toLowerCase();
        let score = 0;
        if (a.includes(normClean) || a.includes(normTarget)) score += 10;
        if (/\b(lyrics?|lyric\s*video|lofi|lo-fi|slowed|reverb|acoustic|unplugged)\b/i.test(t)) score += 5;
        if (/\b(official|audio)\b/i.test(t)) score += 3;
        return score;
      };

      const likedByArtist = favorites.filter(t => t && t.id && !dislikedIds.has(t.id) && strictMatchesArtist(t));
      const [officialSet, lyricLofiSet, hitsSet] = await Promise.all([
        searchYouTube(`"${cleaned}" official song audio`, 16, false),
        searchYouTube(`"${cleaned}" lyrics lofi slowed`, 14, false),
        searchYouTube(`"${cleaned}" best songs`, 14, false)
      ]);

      const seenIds = new Set();
      const tracks = [];
      const strictlyMatched = [...likedByArtist, ...officialSet, ...lyricLofiSet, ...hitsSet]
        .filter(t => t && t.id && !dislikedIds.has(t.id) && strictMatchesArtist(t));
      strictlyMatched.sort((a, b) => scoreArtistTrack(b) - scoreArtistTrack(a));

      for (const t of strictlyMatched) {
        if (seenIds.has(t.id)) continue;
        if (tracks.some(existing => isSameSongTitle(existing.title, t.title) && !likedByArtist.some(l => l.id === t.id))) {
          continue;
        }
        seenIds.add(t.id);
        tracks.push(t);
        if (tracks.length >= 25) break;
      }

      const avatar = (likedByArtist[0] && likedByArtist[0].thumbnail) || (tracks[0] && tracks[0].thumbnail) || '';
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({
        artist: displayName,
        avatar,
        likedByArtist,
        tracks
      }));
    } catch (e) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: e.message, tracks: [] }));
    }
  }

  // --- API: Spotify-Like Smart Shuffle (Vibe-Matched Discovery + Lyrics/Lo-Fi/Followed Priority) ---
  if (pathname === '/api/smart-shuffle') {
    const seedId = (query.id || '').trim();
    const seedTitle = (query.title || '').trim();
    const seedArtist = (query.artist || '').trim();
    const excludeRaw = (query.exclude || '').trim();
    const excludeTitlesRaw = (query.excludeTitles || '').trim();
    const limit = Math.min(18, parseInt(query.limit, 10) || 10);

    try {
      const disliked = readJSON(DISLIKED_FILE, []);
      const followed = readJSON(ARTISTS_FILE, []);
      const history = readJSON(HISTORY_FILE, []);
      const dislikedIds = new Set(disliked.map(t => t.id));
      const excludeIds = new Set(excludeRaw ? excludeRaw.split(',').map(x => x.trim()).filter(Boolean) : []);
      if (seedId) excludeIds.add(seedId);
      const excludeTitles = excludeTitlesRaw ? excludeTitlesRaw.split('|').filter(Boolean) : [];
      if (seedTitle) excludeTitles.push(seedTitle);

      const recentText = `${seedTitle} ${seedArtist} ` + history.slice(0, 6).map(t => `${t.title || ''} ${t.artist || ''}`).join(' ');
      const { languages, vibes } = detectVibeProfile(recentText);
      const topLang = languages[0] ? languages[0].key : '';
      const topVibe = vibes[0] ? vibes[0] : null;
      const cleanSeedArtist = cleanArtistName(seedArtist);

      const smartQueries = [];
      let vibeLabel = topVibe ? `${topLang ? topLang.toUpperCase() + ' · ' : ''}${topVibe.label}` : (cleanSeedArtist ? `${cleanSeedArtist} Vibe` : 'Lofi & Lyrics Mix');

      if (cleanSeedArtist) {
        smartQueries.push(`songs like ${cleanSeedArtist} lyrics lofi`);
      }
      if (topLang && topVibe) {
        smartQueries.push(`${topLang} ${topVibe.queryWords} lyrics`);
      } else if (topLang) {
        smartQueries.push(`${topLang} lofi slowed reverb lyrics mix`);
      } else {
        smartQueries.push('aesthetic chill lofi lyrics song mix');
      }
      if (followed.length > 0) {
        const pick = followed[Math.floor(Math.random() * followed.length)];
        if (pick && pick.name) smartQueries.push(`"${pick.name}" lyrics lofi song`);
      }

      const resultSets = await Promise.all(smartQueries.slice(0, 3).map(q => searchYouTube(q, 12, false)));
      const seenIds = new Set(excludeIds);
      const picked = [];
      const followedLower = followed.map(a => String(a?.name || '').toLowerCase()).filter(Boolean);

      const maxLen = Math.max(...resultSets.map(r => r.length), 0);
      for (let i = 0; i < maxLen; i++) {
        for (const list of resultSets) {
          const t = list[i];
          if (!t || !t.id || seenIds.has(t.id) || dislikedIds.has(t.id)) continue;
          if (excludeTitles.some(et => isSameSongTitle(et, t.title))) continue;
          if (picked.some(ex => isSameSongTitle(ex.title, t.title))) continue;
          seenIds.add(t.id);
          const tl = String(t.title || '').toLowerCase();
          const al = String(t.artist || '').toLowerCase();
          let boost = 0;
          if (/\b(lyrics?|lyric\s*mix|lofi|lo-fi|slowed|reverb|acoustic)\b/i.test(tl)) boost += 3;
          if (followedLower.some(fn => al.includes(fn) || tl.includes(fn))) boost += 4;
          picked.push({ ...t, smartPick: true, _boost: boost });
        }
      }

      picked.sort((a, b) => (b._boost || 0) - (a._boost || 0));
      const finalTracks = shuffleArray(picked.slice(0, Math.min(picked.length, limit + 4)))
        .slice(0, limit)
        .map(({ _boost, ...rest }) => rest);

      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      return res.end(JSON.stringify({ vibeLabel, tracks: finalTracks }));
    } catch (e) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: e.message, tracks: [] }));
    }
  }

  // --- API: Vibe & Genre Matched Similar Songs Queue ---
  if (pathname === '/api/similar') {
    const seedId = (query.id || '').trim();
    const seedTitle = (query.title || '').trim();
    const seedArtist = (query.artist || '').trim();
    const seedSearch = (query.query || '').trim();
    const excludeRaw = (query.exclude || '').trim();
    const excludeTitlesRaw = (query.excludeTitles || '').trim();
    const limit = Math.min(25, parseInt(query.limit, 10) || 15);

    const plan = buildSimilarVibePlan(seedTitle, seedArtist, seedSearch);
    try {
      const disliked = readJSON(DISLIKED_FILE, []);
      const followed = readJSON(ARTISTS_FILE, []);
      const followedLower = followed.map(a => String(a?.name || '').toLowerCase()).filter(Boolean);
      const dislikedIds = new Set(disliked.map(t => t.id));
      const resultSets = await Promise.all(plan.queries.map(q => searchYouTube(q, 12, false)));

      const seenIds = new Set(seedId ? [seedId] : []);
      if (excludeRaw) excludeRaw.split(',').forEach(x => { const s = x.trim(); if (s) seenIds.add(s); });
      const excludeTitles = excludeTitlesRaw ? excludeTitlesRaw.split('|').filter(Boolean) : [];
      if (seedTitle) excludeTitles.push(seedTitle);

      const picked = [];
      // Interleave results from both queries so the queue stays varied and fresh
      const maxLen = Math.max(...resultSets.map(r => r.length), 0);
      for (let i = 0; i < maxLen && picked.length < limit + 6; i++) {
        for (const list of resultSets) {
          const t = list[i];
          if (!t || !t.id || seenIds.has(t.id) || dislikedIds.has(t.id)) continue;
          if (excludeTitles.some(et => isSameSongTitle(et, t.title))) continue;
          if (picked.some(existing => isSameSongTitle(existing.title, t.title))) continue;
          seenIds.add(t.id);
          const tl = String(t.title || '').toLowerCase();
          const al = String(t.artist || '').toLowerCase();
          let boost = 0;
          if (/\b(lyrics?|lyric\s*mix|lofi|lo-fi|slowed|reverb|acoustic)\b/i.test(tl)) boost += 3;
          if (followedLower.some(fn => al.includes(fn) || tl.includes(fn))) boost += 4;
          picked.push({ ...t, _boost: boost });
          if (picked.length >= limit + 6) break;
        }
      }

      picked.sort((a, b) => (b._boost || 0) - (a._boost || 0));
      const cleanPicked = picked.slice(0, limit).map(({ _boost, ...rest }) => rest);
      // Lightly shuffle beyond the first 3 strong matches so consecutive sessions feel fresh
      const head = cleanPicked.slice(0, 3);
      const tail = shuffleArray(cleanPicked.slice(3));

      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({
        vibeLabel: plan.vibeLabel,
        queries: plan.queries,
        tracks: [...head, ...tail]
      }));
    } catch (e) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: e.message, tracks: [] }));
    }
  }

  // --- API: Personalized Recommendations & Mood Feeds (Dynamic on Every Launch) ---
  if (pathname === '/api/recommendations') {
    const moodKey = query.mood || 'made_for_you';
    const isPersonalFeed = (moodKey === 'all' || moodKey === 'made_for_you');
    const moodConfig = MOOD_COLLECTIONS[moodKey] || MOOD_COLLECTIONS.made_for_you;
    const bypassCache = query.refresh === '1' || query.refresh === 'true';

    const account = readJSON(ACCOUNT_FILE, { preferences: {} });
    const history = readJSON(HISTORY_FILE, []);
    const favorites = readJSON(FAVORITES_FILE, []);
    const downloads = getDownloadedTracks();
    const disliked = readJSON(DISLIKED_FILE, []);
    const dislikedIds = new Set(disliked.map(t => t.id));

    let queriesToFetch = [...moodConfig.queries];
    let dynamicSubtitle = moodConfig.subtitle;
    let topVibeLabel = moodConfig.title;

    if (isPersonalFeed) {
      const plan = buildPersonalizedQueryPlan(history, favorites, downloads, account);
      queriesToFetch = plan.queries;
      dynamicSubtitle = plan.subtitle;
      topVibeLabel = plan.topVibeLabel || 'For You';
    } else {
      queriesToFetch = shuffleArray(moodConfig.queries).slice(0, 2);
    }

    try {
      const rawSets = await Promise.all(
        queriesToFetch.slice(0, 3).map(q => searchYouTube(q, 10, bypassCache))
      );

      const seenIds = new Set();
      const recentPlayedTopIds = new Set(history.slice(0, 3).map(t => t.id));
      const allUnique = [];
      const longFallback = [];

      // Interleave & deduplicate across personalized queries
      const maxLen = Math.max(...rawSets.map(r => r.length), 0);
      for (let i = 0; i < maxLen; i++) {
        for (const list of rawSets) {
          const t = list[i];
          if (!t || !t.id || seenIds.has(t.id) || dislikedIds.has(t.id)) continue;
          if (/\b24\/7\b|\blive\s*radio\b|\bno\s*extra\s*ads\b/i.test(t.title || '')) continue;
          if (allUnique.some(existing => isSameSongTitle(existing.title, t.title))) continue;
          if (t.duration && t.duration > 1500) {
            longFallback.push(t);
            continue;
          }
          seenIds.add(t.id);
          allUnique.push(t);
        }
      }

      // Safety net so Browse moods (e.g. Lofi English / Quran) ALWAYS return rich playable cards!
      for (const t of longFallback) {
        if (allUnique.length >= 15) break;
        if (seenIds.has(t.id)) continue;
        seenIds.add(t.id);
        allUnique.push(t);
      }

      // Prioritize followed artists, lyrics/lyric-mix & lo-fi tracks at the top while staying fresh!
      const followedLowerRec = readJSON(ARTISTS_FILE, []).map(a => String(a?.name || '').toLowerCase()).filter(Boolean);
      const scoreTaste = (t) => {
        const tl = String(t.title || '').toLowerCase();
        const al = String(t.artist || '').toLowerCase();
        let sc = Math.random() * 2.5;
        if (followedLowerRec.some(fn => al.includes(fn) || tl.includes(fn))) sc += 6;
        if (/\b(lyrics?|lyric\s*mix|lofi|lo-fi|slowed|reverb|acoustic)\b/i.test(tl)) sc += 4;
        return sc;
      };
      const freshPool = allUnique.filter(t => !recentPlayedTopIds.has(t.id));
      if (isPersonalFeed) freshPool.sort((a, b) => scoreTaste(b) - scoreTaste(a));
      else shuffleArray(freshPool);
      const recentPool = shuffleArray(allUnique.filter(t => recentPlayedTopIds.has(t.id)));
      const orderedTracks = [...freshPool, ...recentPool].slice(0, 18);

      const sections = orderedTracks.length > 0 ? [{
        title: moodConfig.title,
        subtitle: dynamicSubtitle,
        tracks: orderedTracks
      }] : [];

      res.writeHead(200, {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store'
      });
      return res.end(JSON.stringify({
        mood: moodKey,
        title: moodConfig.title,
        subtitle: dynamicSubtitle,
        topVibeLabel,
        queries: queriesToFetch,
        sections
      }));
    } catch (e) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: e.message }));
    }
  }

  // --- API: YouTube Account Integration ---
  if (pathname === '/api/account') {
    if (req.method === 'GET') {
      const account = readJSON(ACCOUNT_FILE, {});
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify(account));
    }

    if (req.method === 'POST') {
      let body = '';
      req.on('data', chunk => body += chunk);
      req.on('end', async () => {
        try {
          const { handle, channelUrl } = JSON.parse(body);
          const target = (handle || channelUrl || '').trim();
          if (!target) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ error: 'Please provide a YouTube handle or channel URL' }));
          }

          let formattedTarget = target;
          if (!formattedTarget.startsWith('http') && !formattedTarget.startsWith('@')) {
            formattedTarget = `@${formattedTarget}`;
          }
          if (formattedTarget.startsWith('@')) {
            formattedTarget = `https://www.youtube.com/${formattedTarget}`;
          }

          execFile(YTDLP_BIN, ['--flat-playlist', '-J', '--playlist-items', '1', formattedTarget], { timeout: 15000 }, (err, stdout) => {
            let channelName = target.replace('https://www.youtube.com/', '');
            let channelId = '';
            let avatar = '';

            if (!err && stdout) {
              try {
                const data = JSON.parse(stdout);
                channelName = data.channel || data.uploader || channelName;
                channelId = data.channel_id || data.id || '';
                if (data.thumbnails && data.thumbnails.length > 0) {
                  avatar = data.thumbnails[data.thumbnails.length - 1].url;
                }
              } catch (e) {}
            }

            const current = readJSON(ACCOUNT_FILE, {});
            const updated = {
              ...current,
              connected: true,
              channelName,
              channelHandle: target.startsWith('@') ? target : `@${channelName.replace(/\s+/g, '')}`,
              channelId,
              avatar,
              connectedAt: Date.now()
            };

            writeJSON(ACCOUNT_FILE, updated);
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, account: updated }));
          });
        } catch (e) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ error: 'Failed to process account connection' }));
        }
      });
      return;
    }

    if (req.method === 'DELETE') {
      const current = readJSON(ACCOUNT_FILE, {});
      const disconnected = {
        ...current,
        connected: false,
        channelName: '',
        channelHandle: '',
        channelId: '',
        avatar: ''
      };
      writeJSON(ACCOUNT_FILE, disconnected);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: true, account: disconnected }));
    }
  }

  // --- API: Update User Preferences ---
  if (pathname === '/api/account/preferences' && req.method === 'POST') {
    let body = '';
    req.on('data', chunk => body += chunk);
    req.on('end', () => {
      try {
        const prefs = JSON.parse(body);
        const current = readJSON(ACCOUNT_FILE, {});
        current.preferences = {
          ...current.preferences,
          ...prefs
        };
        writeJSON(ACCOUNT_FILE, current);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ success: true, preferences: current.preferences }));
      } catch (e) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ error: 'Invalid preferences' }));
      }
    });
    return;
  }

  // --- API: Settings (Theme & Audio) ---
  if (pathname === '/api/settings') {
    if (req.method === 'GET') {
      const settings = readJSON(SETTINGS_FILE, { theme: 'light' });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify(settings));
    }
    if (req.method === 'POST') {
      let body = '';
      req.on('data', chunk => body += chunk);
      req.on('end', () => {
        try {
          const updates = JSON.parse(body);
          const current = readJSON(SETTINGS_FILE, {});
          const updated = { ...current, ...updates };
          writeJSON(SETTINGS_FILE, updated);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify(updated));
        } catch (e) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ error: 'Failed to update settings' }));
        }
      });
      return;
    }
  }

  // --- API: Playback Persistence ---
  if (pathname === '/api/playback') {
    if (req.method === 'GET') {
      const state = readJSON(PLAYBACK_FILE, null);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify(state || {}));
    }
    if (req.method === 'POST') {
      let body = '';
      req.on('data', chunk => body += chunk);
      req.on('end', () => {
        try {
          const state = JSON.parse(body);
          writeJSON(PLAYBACK_FILE, state);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: true }));
        } catch (e) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ error: 'Invalid playback state' }));
        }
      });
      return;
    }
  }

  // --- API: Smart Shuffle Recommendations ---
  if (pathname === '/api/smart-shuffle') {
    const artist = (query.artist || '').trim();
    const title = (query.title || '').trim();
    const searchQuery = artist ? `songs like ${artist}` : (title ? `similar to ${title}` : 'popular hits');
    try {
      const results = await searchYouTube(searchQuery, 8);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ results }));
    } catch (e) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: e.message, results: [] }));
    }
  }

  // --- API: Disliked / Removed Songs ---
  if (pathname === '/api/disliked') {
    if (req.method === 'GET') {
      const disliked = readJSON(DISLIKED_FILE, []);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify(disliked));
    }
    if (req.method === 'POST') {
      let body = '';
      req.on('data', chunk => body += chunk);
      req.on('end', () => {
        try {
          const track = JSON.parse(body);
          if (!track || !track.id) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ error: 'Missing track id' }));
          }

          let disliked = readJSON(DISLIKED_FILE, []);
          if (!disliked.some(t => t.id === track.id)) {
            disliked.unshift({ ...track, dislikedAt: Date.now() });
            writeJSON(DISLIKED_FILE, disliked);
          }

          // Automatically remove from Favorites
          let favs = readJSON(FAVORITES_FILE, []);
          favs = favs.filter(t => t.id !== track.id);
          writeJSON(FAVORITES_FILE, favs);

          // Automatically remove from Custom Playlists
          let playlists = readJSON(PLAYLISTS_FILE, []);
          playlists.forEach(pl => {
            if (pl.tracks) pl.tracks = pl.tracks.filter(t => t.id !== track.id);
          });
          writeJSON(PLAYLISTS_FILE, playlists);

          // Automatically remove from Downloads and delete physical MP3
          removeDownloadedTrack(track.id);

          // Remove cached MP3 file if present
          const cachePath = path.join(CACHE_DIR, `${track.id}.mp3`);
          try { if (fs.existsSync(cachePath)) fs.unlinkSync(cachePath); } catch (e) {}

          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: true, track, total: disliked.length }));
        } catch (e) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ error: 'Invalid payload' }));
        }
      });
      return;
    }
    if (req.method === 'DELETE') {
      const id = query.id;
      if (!id) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ error: 'Missing id' }));
      }
      let disliked = readJSON(DISLIKED_FILE, []);
      disliked = disliked.filter(t => t.id !== id);
      writeJSON(DISLIKED_FILE, disliked);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: true, restoredId: id, total: disliked.length }));
    }
  }

  // --- API: Liked Songs (Favorites) ---
  if (pathname === '/api/favorites') {
    if (req.method === 'GET') {
      const favs = readJSON(FAVORITES_FILE, []);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify(favs));
    }
    if (req.method === 'POST') {
      let body = '';
      req.on('data', chunk => body += chunk);
      req.on('end', () => {
        try {
          const track = JSON.parse(body);
          let favs = readJSON(FAVORITES_FILE, []);
          const index = favs.findIndex(t => t.id === track.id);
          if (index >= 0) {
            favs.splice(index, 1);
          }
          favs.unshift({ ...track, addedAt: track.addedAt || Date.now() });
          writeJSON(FAVORITES_FILE, favs);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ liked: true, total: favs.length, track }));
        } catch (e) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ error: 'Invalid track data' }));
        }
      });
      return;
    }
    if (req.method === 'DELETE') {
      const id = query.id;
      if (!id) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ error: 'Missing track id' }));
      }
      let favs = readJSON(FAVORITES_FILE, []);
      favs = favs.filter(t => t.id !== id);
      writeJSON(FAVORITES_FILE, favs);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ liked: false, removedId: id, total: favs.length }));
    }
  }

  // --- API: Playlists ---
  if (pathname === '/api/playlists') {
    if (req.method === 'GET') {
      const playlists = readJSON(PLAYLISTS_FILE, []);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify(playlists));
    }
    if (req.method === 'POST') {
      let body = '';
      req.on('data', chunk => body += chunk);
      req.on('end', () => {
        try {
          const data = JSON.parse(body);
          let playlists = readJSON(PLAYLISTS_FILE, []);
          const newPlaylist = {
            id: 'pl-' + Date.now(),
            name: data.name || 'My Playlist #' + (playlists.length + 1),
            description: data.description || 'Created in Spotytube',
            cover: 'linear-gradient(135deg, #333333, #111111)',
            tracks: []
          };
          playlists.push(newPlaylist);
          writeJSON(PLAYLISTS_FILE, playlists);
          res.writeHead(201, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify(newPlaylist));
        } catch (e) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ error: 'Failed to create playlist' }));
        }
      });
      return;
    }
  }

  // --- API: Specific Playlist Details & Updates ---
  if (pathname.startsWith('/api/playlists/')) {
    const plId = pathname.replace('/api/playlists/', '');
    let playlists = readJSON(PLAYLISTS_FILE, []);
    const plIndex = playlists.findIndex(p => p.id === plId);

    if (plIndex === -1 && plId !== 'pl-favorites') {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'Playlist not found' }));
    }

    if (req.method === 'GET') {
      if (plId === 'pl-favorites') {
        const favs = readJSON(FAVORITES_FILE, []);
        return res.end(JSON.stringify({
          id: 'pl-favorites',
          name: 'Liked Songs',
          description: 'Your favorite tracks',
          cover: 'linear-gradient(135deg, #333333, #111111)',
          tracks: favs
        }));
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify(playlists[plIndex]));
    }

    if (req.method === 'POST') {
      let body = '';
      req.on('data', chunk => body += chunk);
      req.on('end', () => {
        try {
          const { action, track, trackId } = JSON.parse(body);
          if (action === 'add' && track) {
            if (!playlists[plIndex].tracks.some(t => t.id === track.id)) {
              playlists[plIndex].tracks.push(track);
            }
          } else if (action === 'remove' && trackId) {
            playlists[plIndex].tracks = playlists[plIndex].tracks.filter(t => t.id !== trackId);
          }
          writeJSON(PLAYLISTS_FILE, playlists);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify(playlists[plIndex]));
        } catch (e) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ error: 'Failed to update playlist' }));
        }
      });
      return;
    }

    if (req.method === 'DELETE') {
      if (playlists[plIndex].isSpecial) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ error: 'Cannot delete special playlist' }));
      }
      playlists.splice(plIndex, 1);
      writeJSON(PLAYLISTS_FILE, playlists);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: true }));
    }
  }

  // --- API: Recently Played History ---
  if (pathname === '/api/history') {
    if (req.method === 'GET') {
      const history = readJSON(HISTORY_FILE, []);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify(history));
    }
    if (req.method === 'POST') {
      let body = '';
      req.on('data', chunk => body += chunk);
      req.on('end', () => {
        try {
          const track = JSON.parse(body);
          let history = readJSON(HISTORY_FILE, []);
          history = history.filter(t => t.id !== track.id);
          history.unshift({ ...track, playedAt: Date.now() });
          if (history.length > 50) history.pop();
          writeJSON(HISTORY_FILE, history);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: true }));
        } catch (e) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ error: 'Invalid track' }));
        }
      });
      return;
    }
  }

  // --- API: Cache Info and Management ---
  if (pathname === '/api/cache' || pathname === '/api/clear-cache') {
    const computeDirSize = (dirPath) => {
      let bytes = 0;
      let count = 0;
      if (!fs.existsSync(dirPath)) return { bytes, count };
      for (const entry of fs.readdirSync(dirPath)) {
        const full = path.join(dirPath, entry);
        try {
          const s = fs.statSync(full);
          if (s.isDirectory()) {
            count++;
            for (const sub of fs.readdirSync(full)) {
              try { bytes += fs.statSync(path.join(full, sub)).size; } catch (e) {}
            }
          } else {
            count++;
            bytes += s.size;
          }
        } catch (e) {}
      }
      return { bytes, count };
    };

    if (req.method === 'GET' && pathname === '/api/cache') {
      try {
        const mp3Stats = computeDirSize(CACHE_DIR);
        const hlsStats = computeDirSize(HLS_CACHE_DIR);
        const totalBytes = mp3Stats.bytes + hlsStats.bytes;
        const filesCount = mp3Stats.count + hlsStats.count;
        const mb = (totalBytes / (1024 * 1024)).toFixed(1);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({
          filesCount,
          count: filesCount,
          sizeMb: mb,
          totalBytes,
          size: totalBytes
        }));
      } catch (e) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ error: e.message }));
      }
    }
    if (req.method === 'DELETE' || (req.method === 'POST' && pathname === '/api/clear-cache')) {
      try {
        let removedCount = 0;
        for (const f of fs.readdirSync(CACHE_DIR)) {
          try { fs.unlinkSync(path.join(CACHE_DIR, f)); removedCount++; } catch (e) {}
        }
        for (const entry of fs.readdirSync(HLS_CACHE_DIR)) {
          const full = path.join(HLS_CACHE_DIR, entry);
          if (!hlsJobManager.isActiveDir(full)) {
            try { fs.rmSync(full, { recursive: true, force: true }); removedCount++; } catch (e) {}
          }
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ cleared: true, removedCount }));
      } catch (e) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ error: e.message }));
      }
    }
  }

  // --- API: Downloads & Offline Storage ---
  if (pathname === '/api/downloads') {
    if (req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify(getDownloadedTracks()));
    }
  }

  if (pathname === '/api/download') {
    if (req.method === 'POST') {
      let body = '';
      req.on('data', chunk => body += chunk);
      req.on('end', async () => {
        try {
          const bodyObj = JSON.parse(body);
          const track = (bodyObj && bodyObj.track) ? bodyObj.track : bodyObj;
          if (!track || !track.id) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ error: 'Missing track id' }));
          }

          if (isTrackDownloaded(track.id)) {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, alreadyDownloaded: true, track }));
          }

          // Trigger download in background
          const reqBitrate = (bodyObj && bodyObj.bitrate) ? bodyObj.bitrate : '192k';
          downloadTrack(track, reqBitrate).catch(err => {
            console.error(`[Download Background Error ${track.id}]:`, err.message);
          });

          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: true, started: true, isDownloading: true, track }));
        } catch (e) {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ error: e.message }));
        }
      });
      return;
    }
    if (req.method === 'DELETE') {
      let body = '';
      req.on('data', chunk => body += chunk);
      req.on('end', () => {
        let videoId = query.id;
        if (!videoId && body) {
          try {
            const parsed = JSON.parse(body);
            videoId = parsed.id || (parsed.track && parsed.track.id);
          } catch (e) {}
        }
        if (videoId) {
          removeDownloadedTrack(videoId);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: true }));
        } else {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ error: 'Missing track id to remove' }));
        }
      });
      return;
    }
  }

  if (pathname === '/api/download/status') {
    const videoId = query.id;
    const isDownloaded = isTrackDownloaded(videoId);
    const isDownloading = activeDownloads.has(videoId);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ isDownloaded, isDownloading }));
  }

  // --- API: Dominant Color for Ambient Light ---
  if (pathname === '/api/color') {
    const videoId = query.id;
    const thumbUrl = query.url;
    extractDominantColorServer(videoId, thumbUrl).then(color => {
      res.writeHead(200, {
        'Content-Type': 'application/json',
        'Cache-Control': 'public, max-age=604800'
      });
      res.end(JSON.stringify(color));
    });
    return;
  }

  // --- API: Same-Origin Thumbnail Proxy ---
  if (pathname === '/api/thumbnail') {
    const videoId = query.id;
    if (!videoId) {
      res.writeHead(400, { 'Content-Type': 'text/plain' });
      return res.end('Missing video id');
    }
    const targetUrl = `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
    https.get(targetUrl, ytRes => {
      if (ytRes.statusCode !== 200) {
        res.writeHead(ytRes.statusCode, { 'Content-Type': 'text/plain' });
        return res.end('Could not fetch thumbnail');
      }
      res.writeHead(200, {
        'Content-Type': ytRes.headers['content-type'] || 'image/jpeg',
        'Cache-Control': 'public, max-age=604800',
        'Access-Control-Allow-Origin': '*'
      });
      ytRes.pipe(res);
    }).on('error', () => {
      res.writeHead(500, { 'Content-Type': 'text/plain' });
      res.end('Error fetching thumbnail');
    });
    return;
  }

  // =========================================================================
  // INTERNAL IPv4 BOUNDED-RANGE PROXY (Streams 512KB HTTP 206 chunks cleanly to ffmpeg!)
  // =========================================================================
  if (pathname === '/api/internal-proxy') {
    const key = query.key;
    const entry = key ? directUrlCache.get(key) : null;
    if (!entry || !entry.url) {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      return res.end('Proxy target not found');
    }

    const CHUNK_SIZE = 512 * 1024;
    let clientClosed = false;
    let activeUpReq = null;
    req.on('close', () => {
      clientClosed = true;
      try { if (activeUpReq) activeUpReq.destroy(); } catch (e) {}
    });

    let reqStart = 0;
    let reqEnd = null;
    let hasClientRange = false;
    if (req.headers.range) {
      const m = String(req.headers.range).match(/bytes=(\d+)-(\d*)/);
      if (m) {
        hasClientRange = true;
        reqStart = parseInt(m[1], 10) || 0;
        reqEnd = m[2] ? parseInt(m[2], 10) : null;
      }
    }

    let resolvedUrl = entry.url;
    let totalSize = null;
    let contentType = 'audio/webm';
    let headersSentToClient = false;

    const fetchChunk = (start, end, depth = 0) => {
      if (clientClosed || res.writableEnded) return;
      if (depth > 4) {
        if (!headersSentToClient) res.writeHead(502, { 'Content-Type': 'text/plain' });
        if (!res.writableEnded) res.end();
        return;
      }
      const parsedTarget = new URL(resolvedUrl);
      const clientMod = parsedTarget.protocol === 'http:' ? http : https;
      const upHeaders = {
        'User-Agent': IOS_CLIENT_UA,
        'Range': `bytes=${start}-${end}`
      };

      const upReq = clientMod.request(parsedTarget, {
        method: 'GET',
        family: 4,
        headers: upHeaders
      }, (upRes) => {
        if ([301, 302, 303, 307, 308].includes(upRes.statusCode) && upRes.headers.location) {
          upRes.resume();
          resolvedUrl = upRes.headers.location;
          return fetchChunk(start, end, depth + 1);
        }

        if (upRes.statusCode !== 200 && upRes.statusCode !== 206) {
          upRes.resume();
          if (!headersSentToClient) {
            res.writeHead(upRes.statusCode || 502, { 'Content-Type': 'text/plain' });
            headersSentToClient = true;
          }
          if (!res.writableEnded) res.end();
          return;
        }

        if (upRes.headers['content-type']) contentType = upRes.headers['content-type'];
        const cr = upRes.headers['content-range'];
        if (cr) {
          const cm = cr.match(/bytes\s+(\d+)-(\d+)\/(\d+)/);
          if (cm) totalSize = parseInt(cm[3], 10);
        }
        if (totalSize === null && upRes.headers['content-length'] && upRes.statusCode === 200) {
          totalSize = parseInt(upRes.headers['content-length'], 10);
        }

        const effectiveEnd = (reqEnd !== null && totalSize !== null)
          ? Math.min(reqEnd, totalSize - 1)
          : (reqEnd !== null ? reqEnd : (totalSize !== null ? totalSize - 1 : null));

        if (!headersSentToClient) {
          headersSentToClient = true;
          const outHeaders = {
            'Content-Type': contentType,
            'Accept-Ranges': 'bytes'
          };
          if (totalSize !== null && effectiveEnd !== null) {
            const outLen = Math.max(0, effectiveEnd - reqStart + 1);
            outHeaders['Content-Length'] = String(outLen);
            if (hasClientRange) {
              outHeaders['Content-Range'] = `bytes ${reqStart}-${effectiveEnd}/${totalSize}`;
              res.writeHead(206, outHeaders);
            } else {
              res.writeHead(200, outHeaders);
            }
          } else {
            res.writeHead(200, outHeaders);
          }
          if (req.method === 'HEAD') {
            upRes.destroy();
            return res.end();
          }
        }

        let chunkBytes = 0;
        upRes.on('data', (buf) => {
          if (clientClosed || res.writableEnded) {
            upRes.destroy();
            return;
          }
          chunkBytes += buf.length;
          if (!res.write(buf)) {
            upRes.pause();
            res.once('drain', () => { if (!clientClosed) upRes.resume(); });
          }
        });

        upRes.on('end', () => {
          if (clientClosed || res.writableEnded) return;
          const nextStart = start + chunkBytes;
          if (chunkBytes === 0 || (effectiveEnd !== null && nextStart > effectiveEnd) || (totalSize !== null && nextStart >= totalSize)) {
            res.end();
            return;
          }
          const nextEnd = effectiveEnd !== null
            ? Math.min(nextStart + CHUNK_SIZE - 1, effectiveEnd)
            : (nextStart + CHUNK_SIZE - 1);
          fetchChunk(nextStart, nextEnd, 0);
        });

        upRes.on('error', () => {
          if (!res.writableEnded) res.end();
        });
      });

      activeUpReq = upReq;
      upReq.setTimeout(12000, () => {
        try { upReq.destroy(); } catch (e) {}
      });
      upReq.on('error', () => {
        if (!headersSentToClient) {
          headersSentToClient = true;
          res.writeHead(502, { 'Content-Type': 'text/plain' });
        }
        if (!res.writableEnded) res.end();
      });
      upReq.end();
    };

    const firstEnd = reqEnd !== null ? Math.min(reqStart + CHUNK_SIZE - 1, reqEnd) : (reqStart + CHUNK_SIZE - 1);
    fetchChunk(reqStart, firstEnd, 0);
    return;
  }

  // =========================================================================
  // PLAY URL RESOLVER: Instant Offline/Cache or Fast-Start Low-Quality HLS
  // =========================================================================
  if (pathname === '/api/play-url') {
    const videoId = query.id;
    const requestedQuality = query.quality || query.bitrate || 'low';
    const forceQuality = query.forceQuality === '1' || query.forceQuality === 'true';

    if (!videoId || !/^[a-zA-Z0-9_-]{11}$/.test(videoId)) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'Missing or invalid YouTube video ID' }));
    }

    const downloadPath = path.join(DOWNLOADS_DIR, `${videoId}.mp3`);
    const finalMp3Path = path.join(CACHE_DIR, `${videoId}.mp3`);

    // Priority 1: Offline download on SSD (instant <20ms, full Range)
    if (!forceQuality && fs.existsSync(downloadPath) && fs.statSync(downloadPath).size > 50000) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({
        mode: 'file',
        url: `/api/stream?id=${videoId}`,
        source: 'offline-download',
        quality: 'offline'
      }));
    }

    // Priority 2: Complete MP3 disk cache on SSD (instant <20ms, full Range)
    if (!forceQuality && fs.existsSync(finalMp3Path) && fs.statSync(finalMp3Path).size > 50000) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({
        mode: 'file',
        url: `/api/stream?id=${videoId}`,
        source: 'disk-cache',
        quality: 'cached',
        upgradeTarget: null
      }));
    }

    hlsJobManager.setActiveTrack(videoId);
    const reqLower = String(requestedQuality || 'auto').toLowerCase();
    const targetProfile = getQualityProfile(reqLower);
    const wantsAdaptiveUpgrade = (reqLower !== 'low' && reqLower !== '64k');

    // Priority 3: Already-complete OR actively-preloaded (>= 2s buffered!) HQ HLS — start INSTANTLY in High Quality!
    const hqState = hlsJobManager.hasPlayableCache(videoId, targetProfile.key);
    if (hqState.playable) {
      hlsJobManager.getJob(videoId, targetProfile.key);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({
        mode: 'hls',
        url: `/api/hls/${videoId}/${targetProfile.key}/playlist.m3u8`,
        source: hqState.complete ? 'hq-cached' : 'hq-upgraded',
        quality: targetProfile.key,
        upgradeTarget: null
      }));
    }

    // Priority 4: Already-buffered Low HLS — start instantly & upgrade to HQ in background
    const lowState = hlsJobManager.hasPlayableCache(videoId, 'low');
    if (lowState.playable) {
      hlsJobManager.getJob(videoId, 'low');
      if (wantsAdaptiveUpgrade) {
        try { hlsJobManager.getJob(videoId, targetProfile.key); } catch (e) {}
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({
        mode: 'hls',
        url: `/api/hls/${videoId}/low/playlist.m3u8`,
        source: wantsAdaptiveUpgrade ? 'hls-fast-start' : 'hls-stream',
        quality: 'low',
        upgradeTarget: wantsAdaptiveUpgrade ? targetProfile.key : null
      }));
    }

    // Priority 5: Uncached track — Instant Fast-Start Low (64k) HLS (~1s start!) + Silent Background HQ Upgrade!
    const lowJob = hlsJobManager.getJob(videoId, 'low');
    if (wantsAdaptiveUpgrade) {
      // Launch HQ transcode right after the first 1s low segment is ready so initial startup gets 100% bandwidth
      lowJob.waitUntilReady(6000).then((ok) => {
        if (ok && hlsJobManager.activeVideoId === videoId) {
          try { hlsJobManager.getJob(videoId, targetProfile.key); } catch (e) {}
        }
      });
    }

    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({
      mode: 'hls',
      url: `/api/hls/${videoId}/low/playlist.m3u8`,
      source: wantsAdaptiveUpgrade ? 'hls-fast-start' : 'hls-stream',
      quality: 'low',
      upgradeTarget: wantsAdaptiveUpgrade ? targetProfile.key : null
    }));
  }

  // =========================================================================
  // APPLE-NATIVE HLS STREAMING ENDPOINTS
  //   /api/hls/:videoId/:quality/:file
  //   /api/hls/:videoId/:quality/t:seekSeconds/:file
  // =========================================================================
  if (pathname.startsWith('/api/hls/')) {
    const parts = pathname.split('/').filter(Boolean);
    let videoId, rawQuality, seekTime = 0, fileName;

    if (parts.length === 5) {
      [, , videoId, rawQuality, fileName] = parts;
    } else if (parts.length === 6 && /^t\d+$/.test(parts[4])) {
      [, , videoId, rawQuality, , fileName] = parts;
      seekTime = parseInt(parts[4].slice(1), 10) || 0;
    } else {
      res.writeHead(400, { 'Content-Type': 'text/plain' });
      return res.end('Invalid HLS path');
    }

    if (!/^[a-zA-Z0-9_-]{11}$/.test(videoId)) {
      res.writeHead(400, { 'Content-Type': 'text/plain' });
      return res.end('Invalid video ID');
    }

    const profile = getQualityProfile(rawQuality);
    const job = hlsJobManager.getJob(videoId, profile.key, seekTime);

    if (fileName === 'playlist.m3u8') {
      job.waitUntilReady(18000).then((ready) => {
        if (res.writableEnded || res.destroyed) return;
        if (!ready || !fs.existsSync(job.playlistPath)) {
          res.writeHead(503, { 'Content-Type': 'text/plain' });
          return res.end('Stream unavailable');
        }
        try {
          const content = fs.readFileSync(job.playlistPath, 'utf8');
          const isComplete = content.includes('#EXT-X-ENDLIST') || job.hasCompleteCache();
          res.writeHead(200, {
            'Content-Type': 'application/vnd.apple.mpegurl',
            'Content-Length': Buffer.byteLength(content, 'utf8'),
            'Cache-Control': isComplete ? 'public, max-age=3600' : 'no-cache, no-store, must-revalidate',
            'X-HLS-Quality': profile.key,
            'X-HLS-Complete': isComplete ? '1' : '0'
          });
          if (req.method === 'HEAD') return res.end();
          return res.end(content);
        } catch (e) {
          res.writeHead(500, { 'Content-Type': 'text/plain' });
          return res.end('Failed to read playlist');
        }
      });
      return;
    }

    if (/^seg_\d+\.ts$/.test(fileName)) {
      const segPath = path.join(job.jobDir, fileName);
      if (!fs.existsSync(segPath)) {
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        return res.end('Segment not found');
      }
      return serveFileWithRange(req, res, segPath, 'video/mp2t', {
        'Cache-Control': 'public, max-age=31536000'
      });
    }

    res.writeHead(404, { 'Content-Type': 'text/plain' });
    return res.end('Invalid HLS resource');
  }

  // =========================================================================
  // CORE AUDIO STREAMING ENGINE: FULL RANGE SUPPORT & SAFE FALLBACK
  // =========================================================================
  if (pathname === '/api/stream' || pathname === '/stream') {
    const videoId = query.id;
    if (!videoId || !/^[a-zA-Z0-9_-]{11}$/.test(videoId)) {
      res.writeHead(400, { 'Content-Type': 'text/plain' });
      return res.end('Missing or invalid YouTube video ID');
    }

    const downloadPath = path.join(DOWNLOADS_DIR, `${videoId}.mp3`);
    const finalMp3Path = path.join(CACHE_DIR, `${videoId}.mp3`);

    // Priority 1: Check Downloaded File (100% Offline)
    // Priority 2: Check Cached File
    const readyFile = (fs.existsSync(downloadPath) && fs.statSync(downloadPath).size > 50000)
      ? downloadPath
      : ((fs.existsSync(finalMp3Path) && fs.statSync(finalMp3Path).size > 50000) ? finalMp3Path : null);

    // CASE 1: Completely ready on disk -> full clamped Range + ETag + HEAD support
    if (readyFile) {
      return serveFileWithRange(req, res, readyFile, 'audio/mpeg', {
        'Cache-Control': 'public, max-age=31536000',
        'X-Playback-Source': readyFile === downloadPath ? 'offline-download' : 'disk-cache'
      });
    }

    // CASE 2: Fallback Live Transcode & Stream via StreamJob
    const bitrate = query.bitrate || query.quality || 'low';
    const seekTime = query.t ? parseFloat(query.t) : 0;
    const jobKey = seekTime > 0 ? `${videoId}_${bitrate}_ss${seekTime}` : `${videoId}_${bitrate}`;
    const job = jobManager.getJob(jobKey, videoId, bitrate, seekTime);

    res.writeHead(200, {
      'Content-Type': 'audio/mpeg',
      'Cache-Control': 'no-cache, no-store',
      'Connection': 'keep-alive',
      'X-Stream-Format': 'MP3-Live-Complete'
    });

    if (req.method === 'HEAD') {
      return res.end();
    }

    // Write all chunks accumulated so far
    for (const chunk of job.chunks) {
      if (res.writableEnded || res.destroyed) break;
      res.write(chunk);
    }

    if (job.isDone) {
      return res.end();
    }

    // Listen for future chunks
    const onData = chunk => {
      if (!res.writableEnded && !res.destroyed) {
        res.write(chunk);
      }
    };

    const onDone = () => {
      if (!res.writableEnded && !res.destroyed) {
        res.end();
      }
    };

    job.on('data', onData);
    job.once('done', onDone);

    req.on('close', () => {
      job.removeListener('data', onData);
      job.removeListener('done', onDone);
    });

    return;
  }

  res.writeHead(404, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ error: 'Endpoint not found' }));
});

// Disable Node.js HTTP timeouts so long mixes (60+ min) never get dropped mid-stream
server.requestTimeout = 0;
server.headersTimeout = 0;
server.timeout = 0;
server.keepAliveTimeout = 65000;

server.listen(PORT, '0.0.0.0', () => {
  console.log(`=======================================================`);
  console.log(` QELORA Music Server running on http://${getLocalLanIp()}:${PORT}`);
  console.log(` Remote Connect Pair Code: ${REMOTE_PAIR_CODE}`);
  console.log(` Cache directory: ${CACHE_DIR}`);
  console.log(`=======================================================`);
});

process.on('uncaughtException', (err) => {
  console.error('[Server Uncaught Exception]:', err);
});

process.on('unhandledRejection', (reason, promise) => {
  console.error('[Server Unhandled Rejection]:', reason);
});

process.on('SIGTERM', () => {
  try { server.close(); } catch (e) {}
  process.exit(0);
});

process.on('SIGINT', () => {
  try { server.close(); } catch (e) {}
  process.exit(0);
});
