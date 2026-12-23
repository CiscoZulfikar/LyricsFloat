const { app, BrowserWindow, ipcMain, shell, session, desktopCapturer } = require('electron');

if (process.platform === 'linux') {
  app.commandLine.appendSwitch('enable-transparent-visuals');
}

if (process.platform === 'win32') {
  try {
    require('child_process').execSync('chcp 65001 > nul', { stdio: 'ignore' });
  } catch (error) {
    if (process.stdout.isTTY || process.stderr.isTTY) {
      console.warn('[LyricsFloat] Unable to set terminal code page to UTF-8:', error.message);
    }
  }
}

// Ensure CRLF newlines on Windows to eliminate staircase output in PowerShell and Windows terminals
if (process.platform === 'win32') {
  const normalizeCRLF = (origWrite) => (chunk, encoding, callback) => {
    if (typeof chunk === 'string') {
      chunk = chunk.replace(/(?<!\r)\n/g, '\r\n');
    } else if (Buffer.isBuffer(chunk)) {
      const enc = typeof encoding === 'string' ? encoding : 'utf8';
      const str = chunk.toString(enc);
      if (/(?<!\r)\n/.test(str)) {
        chunk = Buffer.from(str.replace(/(?<!\r)\n/g, '\r\n'), enc);
      }
    }
    return origWrite(chunk, encoding, callback);
  };

  process.stdout.write = normalizeCRLF(process.stdout.write.bind(process.stdout));
  process.stderr.write = normalizeCRLF(process.stderr.write.bind(process.stderr));
}

const path = require('path');
const { execSync } = require('child_process');
const { ConfigStore } = require('./services/config-store');
const { UpdaterService } = require('./services/updater-service');
const { LyricsService } = require('./services/lyrics-service');
const { LyricsEnricher } = require('./services/lyrics-enricher');
const { MediaWatcher } = require('./services/media-watcher');
const { CoverService, extractFeaturedFromTitle, combineArtists } = require('./services/cover-service');

let mainWindow = null;
const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
}


const userDataPath = app.getPath('userData');
const configStore = new ConfigStore(path.join(userDataPath, 'config.json'));
const lyricsService = new LyricsService(path.join(userDataPath, 'cache', 'lyrics'));
const lyricsEnricher = new LyricsEnricher(path.join(userDataPath, 'cache', 'translations'));
const mediaWatcher = new MediaWatcher(800);
const coverService = new CoverService(path.join(userDataPath, 'cache', 'covers'));

let currentRawLyrics = null;
let currentTrackKey = null;
let currentTrack = null;
let lastEnrichedLyrics = null;
let lastPlaybackState = null;
let isCompactMode = false;

const COMPACT_DEFAULT_WIDTH = 460;
const COMPACT_DEFAULT_HEIGHT = 58;

const { exec } = require('child_process');

function applyNativeBlur(window, opacityPercent = 90, disable = false) {
  if (!window || window.isDestroyed()) return;
  try {
    if (process.platform === 'win32') {
      const hwndBuffer = window.getNativeWindowHandle();
      const hwndInt = process.arch === 'x64' ? hwndBuffer.readBigInt64LE(0) : hwndBuffer.readInt32LE(0);
      const scriptPath = path.join(__dirname, 'services', 'set-blur.ps1').replace('app.asar', 'app.asar.unpacked');
      const disableFlag = disable ? ' -Disable' : '';
      const cmd = `powershell -NoProfile -ExecutionPolicy Bypass -File "${scriptPath}" -Hwnd ${hwndInt} -OpacityPercent ${Math.round(opacityPercent)}${disableFlag}`;
      exec(cmd, (err) => {
        if (err) console.warn('Blur application warning:', err.message);
      });
    } else if (process.platform === 'darwin') {
      window.setVibrancy(disable ? null : 'under-window');
    }
    // On Linux, transparent BrowserWindow + CSS backdrop-filter handle translucency directly.
  } catch (e) {
    console.warn('Native blur error:', e.message);
  }
}

function applyWindowMode(compact) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const targetCompact = Boolean(compact);
  if (targetCompact === isCompactMode) return;

  const currentBounds = mainWindow.getBounds();

  if (targetCompact) {
    configStore.set('bounds', currentBounds);
    isCompactMode = true;
    configStore.set('compactMode', true);

    const savedCompact = configStore.get('compactBounds', { x: null, y: null, width: COMPACT_DEFAULT_WIDTH, height: COMPACT_DEFAULT_HEIGHT }) || {};
    const targetWidth = Math.max(300, savedCompact.width || COMPACT_DEFAULT_WIDTH);
    const targetHeight = Math.max(56, Math.min(84, savedCompact.height || COMPACT_DEFAULT_HEIGHT));
    const targetX = (typeof savedCompact.x === 'number')
      ? savedCompact.x
      : Math.round(currentBounds.x + (currentBounds.width - targetWidth) / 2);
    const targetY = (typeof savedCompact.y === 'number')
      ? savedCompact.y
      : currentBounds.y;

    applyNativeBlur(mainWindow, 0, true);
    mainWindow.setHasShadow(false);
    mainWindow.setMinimumSize(300, 56);
    mainWindow.setMaximumSize(960, 84);
    mainWindow.setBounds({ x: targetX, y: targetY, width: targetWidth, height: targetHeight });
  } else {
    configStore.set('compactBounds', currentBounds);
    isCompactMode = false;
    configStore.set('compactMode', false);

    const savedNormal = configStore.get('bounds', { x: null, y: null, width: 480, height: 560 }) || {};
    const targetWidth = Math.max(280, savedNormal.width || 480);
    const targetHeight = Math.max(320, savedNormal.height || 560);
    const targetX = (typeof savedNormal.x === 'number')
      ? savedNormal.x
      : Math.round(currentBounds.x + (currentBounds.width - targetWidth) / 2);
    const targetY = (typeof savedNormal.y === 'number')
      ? savedNormal.y
      : currentBounds.y;

    if (process.platform === 'win32') {
      mainWindow.setMaximumSize(0, 0);
    } else {
      mainWindow.setMaximumSize(10000, 10000);
    }
    mainWindow.setMinimumSize(280, 320);
    mainWindow.setBounds({ x: targetX, y: targetY, width: targetWidth, height: targetHeight });
    mainWindow.setHasShadow(true);
    applyNativeBlur(mainWindow, 90, false);
  }

  if (mainWindow && mainWindow.webContents) {
    mainWindow.webContents.send('compact-mode-changed', isCompactMode);
  }
}

const isFirstTimeFlag = process.argv.includes('--first-time') || process.env.npm_config_first_time === 'true';
const isSmokeTestFlag = process.argv.includes('--smoke-test');

function createWindow() {
  const savedCompact = Boolean(configStore.get('compactMode', false)) && !isFirstTimeFlag && !isSmokeTestFlag;
  isCompactMode = savedCompact;
  const bounds = savedCompact
    ? (configStore.get('compactBounds', { width: COMPACT_DEFAULT_WIDTH, height: COMPACT_DEFAULT_HEIGHT }) || {})
    : configStore.get('bounds', { width: 480, height: 560 });
  const alwaysOnTop = configStore.get('alwaysOnTop', true);
  const iconFile = process.platform === 'win32' ? 'icon.ico' : 'icon.png';

  mainWindow = new BrowserWindow({
    width: isFirstTimeFlag ? 480 : (bounds.width || (savedCompact ? COMPACT_DEFAULT_WIDTH : 480)),
    height: isFirstTimeFlag ? 560 : (bounds.height || (savedCompact ? COMPACT_DEFAULT_HEIGHT : 560)),
    minWidth: savedCompact ? 300 : 280,
    minHeight: savedCompact ? 56 : 320,
    maxWidth: savedCompact ? 960 : undefined,
    maxHeight: savedCompact ? 84 : undefined,
    x: bounds.x || undefined,
    y: bounds.y || undefined,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    vibrancy: process.platform === 'darwin' && !savedCompact ? 'under-window' : undefined,
    visualEffectState: process.platform === 'darwin' ? 'active' : undefined,
    alwaysOnTop: alwaysOnTop,
    skipTaskbar: false,
    resizable: true,
    hasShadow: !savedCompact,
    icon: path.join(__dirname, 'build', iconFile),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true
    }
  });

  if (process.platform === 'darwin' && alwaysOnTop) {
    mainWindow.setAlwaysOnTop(true, 'floating');
    mainWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  }

  mainWindow.loadFile(path.join(__dirname, 'src', 'index.html'));

  mainWindow.once('ready-to-show', () => {
    applyNativeBlur(mainWindow, isCompactMode ? 0 : 90, isCompactMode);
  });

  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (isCompactMode && input.type === 'keyDown' && input.key === 'Escape') {
      event.preventDefault();
      applyWindowMode(false);
    }
  });

  mainWindow.webContents.on('did-finish-load', () => {
    applyNativeBlur(mainWindow, isCompactMode ? 0 : 90, isCompactMode);
    // NOTE: Do NOT replay lastPlaybackState / lastEnrichedLyrics here.
    // The renderer fetches the same data via getCurrentState() in DOMContentLoaded,
    // and re-sending creates duplicate "loading lyrics" / translation pill races.
  });


  mainWindow.on('resize', () => {
    if (!mainWindow) return;
    const currentBounds = mainWindow.getBounds();
    if (isCompactMode) {
      configStore.set('compactBounds', currentBounds);
    } else {
      configStore.set('bounds', currentBounds);
      applyNativeBlur(mainWindow, 90, false);
    }
  });


  mainWindow.on('move', () => {
    if (!mainWindow) return;
    const currentBounds = mainWindow.getBounds();
    if (isCompactMode) {
      configStore.set('compactBounds', currentBounds);
    } else {
      configStore.set('bounds', currentBounds);
    }
  });
}

function normalizeTrackKey(title, artist) {
  if (!artist && typeof title === 'string' && title.includes('___')) {
    const parts = title.split('___');
    return normalizeTrackKey(parts[0], parts.slice(1).join('___'));
  }
  const t = (title || '').trim().normalize('NFC').toLowerCase();
  const a = (artist || '').trim().normalize('NFC').toLowerCase();
  const primaryArtist = a.split(/,|\s+(?:&|feat\.?|ft\.?)\s+/i)[0].trim();
  return `${t}___${primaryArtist}`;
}

let trackChangeCounter = 0;
let retryTimeout = null;
let activeLyricsAbortController = null;

function scheduleLyricsRetry(track, originalRequestId, retryCount = 0) {
  if (retryCount >= 1) return; // Cap at 1 background retry to prevent rate-limit loops
  if (retryTimeout) clearTimeout(retryTimeout);
  retryTimeout = setTimeout(async () => {
    retryTimeout = null;
    const trackKey = normalizeTrackKey(track.title, track.artist);
    if (originalRequestId === trackChangeCounter && currentTrackKey === trackKey) {
      if (!currentRawLyrics || !lastEnrichedLyrics || lastEnrichedLyrics.lines.length === 0) {
        console.log(`[MediaWatcher] Auto-retrying lyrics fetch for: ${track.title} by ${track.artist}`);
        lyricsService.clearCache(track.title, track.artist);
        handleTrackChange(track, retryCount + 1);
      }
    }
  }, 2000);
}

async function handleTrackChange(track, retryCount = 0) {
  const requestId = ++trackChangeCounter;
  if (retryTimeout) {
    clearTimeout(retryTimeout);
    retryTimeout = null;
  }
  if (activeLyricsAbortController) {
    activeLyricsAbortController.abort();
    activeLyricsAbortController = null;
  }
  const abortController = new AbortController();
  activeLyricsAbortController = abortController;
  const signal = abortController.signal;

  const feat = extractFeaturedFromTitle(track.title);
  const initialArtist = feat ? combineArtists(track.artist, feat) : track.artist;
  currentTrack = { 
    title: track.title, 
    artist: initialArtist, 
    album: track.album,
    trackNumber: track.trackNumber || 0,
    durationMs: track.durationMs 
  };
  const trackKey = normalizeTrackKey(track.title, track.artist);
  currentTrackKey = trackKey;
  const targetLang = configStore.get('targetLanguage', 'en');
  console.log(`[MediaWatcher] Track changed to: ${track.title} by ${initialArtist} (req #${requestId})`);

  try {
    const durationSec = track.durationMs ? track.durationMs / 1000 : 0;
    let metadata = null;
    let initialLyricsDelivered = false;
    let deliveredProviderUrl = null;

    const deliverEnrichedLyrics = async (lyricsData, fullArtist, albumName, coverUrl, isExplicit) => {
      const enabledLanguages = configStore.get('enabledTranslateLanguages', [
        'en', 'ja', 'ko', 'zh', 'ru', 'es', 'fr', 'de', 'pt', 'it', 'id', 'el', 'hi', 'ar'
      ]);

      const enriched = await lyricsEnricher.enrichLyrics(
        track.title,
        fullArtist || track.artist,
        lyricsData,
        targetLang,
        (translationUpdate) => {
          if (normalizeTrackKey(currentTrackKey) === normalizeTrackKey(translationUpdate.trackKey)) {
            if (lastEnrichedLyrics) {
              lastEnrichedLyrics.isTranslating = false;
              translationUpdate.lines.forEach((t, i) => {
                if (lastEnrichedLyrics.lines[i]) {
                  lastEnrichedLyrics.lines[i].translation = t.translation;
                }
              });
            }
            if (mainWindow && mainWindow.webContents) {
              mainWindow.webContents.send('lyrics-translation-updated', translationUpdate);
            }
          }
        },
        enabledLanguages
      );

      // Re-check request ID after async enrichment
      if (signal.aborted || requestId !== trackChangeCounter) {
        console.log(`[MediaWatcher] Discarding stale enrichment for req #${requestId}`);
        return;
      }

      enriched.coverUrl = coverUrl;
      enriched.isExplicit = isExplicit;
      enriched.album = albumName || enriched.album || '';
      enriched.artist = fullArtist;
      if (enriched.lines && enriched.lines.some(l => l.translation && l.translation.trim().length > 0)) {
        enriched.isTranslating = false;
      }
      lastEnrichedLyrics = enriched;

      if (mainWindow && mainWindow.webContents && requestId === trackChangeCounter) {
        mainWindow.webContents.send('lyrics-loaded', enriched);
      }
    };

    const metadataPromise = coverService.fetchTrackMetadata(track.title, initialArtist, track.album, durationSec);
    metadataPromise.then(async (meta) => {
      metadata = meta;
      if (signal.aborted || requestId !== trackChangeCounter || !meta) return;
      if (lastPlaybackState && normalizeTrackKey(lastPlaybackState.title, lastPlaybackState.artist) === trackKey) {
        if (meta.coverUrl) lastPlaybackState.coverUrl = meta.coverUrl;
        if (meta.album) lastPlaybackState.album = meta.album;
        if (meta.artist) lastPlaybackState.artist = meta.artist;
        if (meta.isExplicit !== undefined) lastPlaybackState.isExplicit = meta.isExplicit;
      }
      if (lastEnrichedLyrics && normalizeTrackKey(lastEnrichedLyrics.title, lastEnrichedLyrics.artist) === trackKey) {
        if (meta.coverUrl) lastEnrichedLyrics.coverUrl = meta.coverUrl;
        if (meta.album) lastEnrichedLyrics.album = meta.album;
        if (meta.artist) lastEnrichedLyrics.artist = meta.artist;
        if (meta.isExplicit !== undefined) lastEnrichedLyrics.isExplicit = meta.isExplicit;
      }
      if (mainWindow && mainWindow.webContents) {
        mainWindow.webContents.send('playback-state', {
          title: track.title,
          artist: meta.artist || initialArtist,
          album: meta.album || track.album || '',
          coverUrl: meta.coverUrl || null,
          isExplicit: meta.isExplicit,
          trackNumber: track.trackNumber || 0,
          durationMs: track.durationMs || 0
        });
      }

      // If metadata resolved a more complete artist credit (e.g., duet/featured artist) after initial lyrics delivery,
      // re-query LRCLIB with the enriched artist so variant-specific lyrics replace any solo-tagged mismatch.
      if (initialLyricsDelivered && meta.artist && meta.artist.toLowerCase() !== initialArtist.toLowerCase()) {
        const betterLyrics = await lyricsService.fetchLyrics({
          title: track.title,
          artist: meta.artist,
          album: meta.album || track.album,
          durationSec,
          signal
        });
        if (signal.aborted || requestId !== trackChangeCounter) return;
        const betterUrl = (betterLyrics && betterLyrics.provider && betterLyrics.provider.url) || null;
        if (betterLyrics && betterUrl !== deliveredProviderUrl && (betterLyrics.synced || !currentRawLyrics || !currentRawLyrics.synced)) {
          console.log(`[MediaWatcher] Updating lyrics using enriched artist "${meta.artist}" for: ${track.title}`);
          currentRawLyrics = betterLyrics;
          deliveredProviderUrl = betterUrl;
          await deliverEnrichedLyrics(
            betterLyrics,
            meta.artist,
            meta.album || track.album || '',
            meta.coverUrl || null,
            Boolean(meta.isExplicit)
          );
        }
      }
    }).catch(() => {});

    const lyricsPromise = lyricsService.fetchLyrics({
      title: track.title,
      artist: initialArtist,
      album: track.album,
      durationSec,
      signal
    });

    // Fastest delivery path: resolve lyrics as quickly as possible without blocking on external cover APIs
    let rawLyrics = await lyricsPromise;

    // If another track change occurred while fetching, discard this stale result
    if (signal.aborted || requestId !== trackChangeCounter) {
      console.log(`[MediaWatcher] Discarding stale lyrics fetch for req #${requestId}`);
      return;
    }

    // If metadata already resolved an enriched artist (e.g. duet/featured artist), re-fetch with the full artist
    if (metadata && metadata.artist && metadata.artist.toLowerCase() !== initialArtist.toLowerCase()) {
      const betterLyrics = await lyricsService.fetchLyrics({
        title: track.title,
        artist: metadata.artist,
        album: metadata.album || track.album,
        durationSec,
        signal
      });
      if (signal.aborted || requestId !== trackChangeCounter) {
        console.log(`[MediaWatcher] Discarding stale lyrics fetch for req #${requestId}`);
        return;
      }
      if (betterLyrics && (betterLyrics.synced || !rawLyrics || !rawLyrics.synced)) {
        rawLyrics = betterLyrics;
      }
    }

    // If lyrics were not found on initial pass (e.g. track.album was empty on startup / mid-song),
    // wait for metadata to see if Deezer/iTunes resolved a valid album title to retry!
    if (!rawLyrics) {
      if (!metadata) metadata = await metadataPromise;
      if (signal.aborted || requestId !== trackChangeCounter) {
        console.log(`[MediaWatcher] Discarding stale lyrics fetch for req #${requestId}`);
        return;
      }
      const albumName = (metadata && metadata.album) ? metadata.album : '';
      const resolvedArtist = (metadata && metadata.artist) || initialArtist;
      if ((albumName && albumName.toLowerCase() !== (track.album || '').toLowerCase()) ||
          resolvedArtist.toLowerCase() !== initialArtist.toLowerCase()) {
        console.log(`[MediaWatcher] Re-trying lyrics with resolved metadata ("${resolvedArtist}" / "${albumName}") for: ${track.title}`);
        rawLyrics = await lyricsService.fetchLyrics({
          title: track.title,
          artist: resolvedArtist,
          album: albumName,
          durationSec,
          signal
        });
        if (signal.aborted || requestId !== trackChangeCounter) {
          console.log(`[MediaWatcher] Discarding stale lyrics fetch for req #${requestId}`);
          return;
        }
      }
    }

    // Check synchronous cache for instant cover art if already known
    if (!metadata && coverService.memoryCache) {
      const cached = coverService.memoryCache.get(coverService.getCacheKey(track.title, initialArtist, track.album, durationSec));
      if (cached) metadata = typeof cached === 'string' ? { coverUrl: cached } : cached;
    }

    const coverUrl = (metadata && metadata.coverUrl) || null;
    let isExplicit = (metadata && metadata.isExplicit) || false;
    const albumName = (metadata && metadata.album) || track.album || '';
    const fullArtist = (metadata && metadata.artist) || initialArtist;

    // Secondary explicitness detection
    if (!isExplicit) {
      if (/\b(explicit)\b/i.test(`${track.title} ${track.album || ''}`)) {
        isExplicit = true;
      }
    }
    if (!isExplicit && rawLyrics) {
      const explicitWords = /\b(fuck|fucking|fucked|motherfucker|shit|bitch|bitches|pussy|nigga|niggas|asshole|cunt|dick|cock|fode|fodendo|caralho|puta|merda|chupa|buceta|pepequinha|larissinha|arrombado)\b/i;
      const lyricsSample = (rawLyrics.syncedLyrics || rawLyrics.plainLyrics || '');
      if (explicitWords.test(lyricsSample)) {
        isExplicit = true;
      }
    }

    currentRawLyrics = rawLyrics;
    if (lastPlaybackState && normalizeTrackKey(lastPlaybackState.title, lastPlaybackState.artist) === trackKey) {
      lastPlaybackState.coverUrl = coverUrl;
      lastPlaybackState.isExplicit = isExplicit;
      lastPlaybackState.album = albumName;
      lastPlaybackState.artist = fullArtist;
      if (mainWindow && mainWindow.webContents) {
        mainWindow.webContents.send('playback-state', lastPlaybackState);
      }
    }

    if (!rawLyrics) {
      if (retryCount < 1) {
        // Keep the UI in the smooth "Loading lyrics..." state while doing an immediate retry
        // after a short backoff for rate limits / transient API delays
        scheduleLyricsRetry({
          ...track,
          album: albumName || track.album,
          artist: fullArtist || track.artist
        }, requestId, retryCount);
        return;
      }

      lastEnrichedLyrics = {
        title: track.title,
        artist: fullArtist,
        album: albumName,
        coverUrl,
        isExplicit,
        synced: false,
        lines: [],
        isForeign: false,
        errorStatus: lyricsService.lastErrorStatus || null
      };
      if (mainWindow && mainWindow.webContents && requestId === trackChangeCounter) {
        mainWindow.webContents.send('lyrics-loaded', lastEnrichedLyrics);
      }
      return;
    }

    deliveredProviderUrl = (rawLyrics && rawLyrics.provider && rawLyrics.provider.url) || null;
    initialLyricsDelivered = true;
    await deliverEnrichedLyrics(rawLyrics, fullArtist, albumName, coverUrl, isExplicit);
  } catch (err) {
    console.error('Error processing lyrics for track:', err);
    // Never leave the UI indefinitely stuck in "Loading lyrics..." on error
    if (mainWindow && mainWindow.webContents && requestId === trackChangeCounter) {
      lastEnrichedLyrics = {
        title: track.title,
        artist: (currentTrack && currentTrack.artist) || track.artist,
        album: track.album || '',
        coverUrl: null,
        isExplicit: false,
        synced: false,
        lines: [],
        isForeign: false
      };
      mainWindow.webContents.send('lyrics-loaded', lastEnrichedLyrics);
    }
  }
}


app.whenReady().then(async () => {
  // Grant system audio loopback for real-time visualizer scrubber
  if (session && session.defaultSession && session.defaultSession.setDisplayMediaRequestHandler) {
    session.defaultSession.setDisplayMediaRequestHandler((_request, callback) => {
      desktopCapturer.getSources({ types: ['screen'] }).then((sources) => {
        callback({ video: sources[0], audio: 'loopback' });
      }).catch(() => {
        callback({});
      });
    });
  }
  await lyricsEnricher.init();
  createWindow();

  if (isSmokeTestFlag) {
    const prevCompact = configStore.get('compactMode', false);
    const prevBounds = configStore.get('bounds', { x: null, y: null, width: 480, height: 560 });
    const prevCompactBounds = configStore.get('compactBounds', { x: null, y: null, width: COMPACT_DEFAULT_WIDTH, height: COMPACT_DEFAULT_HEIGHT });
    const restoreSmokeConfig = () => {
      configStore.set('compactMode', prevCompact);
      configStore.set('bounds', prevBounds);
      configStore.set('compactBounds', prevCompactBounds);
    };
    const failTimer = setTimeout(() => {
      restoreSmokeConfig();
      console.error('SMOKE_TEST_TIMEOUT');
      app.exit(1);
    }, 15000);

    mainWindow.webContents.once('did-finish-load', () => {
      try {
        applyWindowMode(true);
        applyWindowMode(false);
        const restoredBounds = mainWindow.getBounds();
        if (!restoredBounds || restoredBounds.width < 280 || restoredBounds.height < 320) {
          throw new Error(`Invalid restored bounds: ${JSON.stringify(restoredBounds)}`);
        }
        clearTimeout(failTimer);
        restoreSmokeConfig();
        console.log('SMOKE_TEST_OK');
        app.exit(0);
      } catch (err) {
        clearTimeout(failTimer);
        restoreSmokeConfig();
        console.error('SMOKE_TEST_FAILED:', err);
        app.exit(1);
      }
    });
    return;
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    } else if (mainWindow) {
      mainWindow.show();
      mainWindow.focus();
    }
    mediaWatcher.start();
  });

  let trackChangeDebounceTimer = null;

  mediaWatcher.on('track-change', (track) => {
    const feat = extractFeaturedFromTitle(track.title);
    const initialArtist = feat ? combineArtists(track.artist, feat) : track.artist;
    // Send track-changing immediately for instant visual response (cover blur, title, artist)
    if (mainWindow && mainWindow.webContents) {
      mainWindow.webContents.send('track-changing', {
        title: track.title,
        artist: initialArtist,
        album: track.album || '',
        trackNumber: track.trackNumber || 0,
        positionMs: track.positionMs || 0,
        durationMs: track.durationMs || 0
      });
    }
    if (trackChangeDebounceTimer) {
      clearTimeout(trackChangeDebounceTimer);
    }
    trackChangeDebounceTimer = setTimeout(() => {
      trackChangeDebounceTimer = null;
      handleTrackChange({ ...track, artist: initialArtist });
    }, 120);
  });

  mediaWatcher.on('playback-state', (state) => {
    state.trackNumber = state.trackNumber || (currentTrack && currentTrack.trackNumber) || 0;
    const feat = extractFeaturedFromTitle(state.title);
    if (feat) {
      state.artist = combineArtists(state.artist, feat);
    }
    const stateKey = normalizeTrackKey(state.title, state.artist);

    // Inherit enriched full artist credits if available
    if (currentTrack && normalizeTrackKey(currentTrack.title, currentTrack.artist) === stateKey) {
      if (currentTrack.artist) {
        state.artist = currentTrack.artist;
      }
    } else if (lastPlaybackState && normalizeTrackKey(lastPlaybackState.title, lastPlaybackState.artist) === stateKey) {
      if (lastPlaybackState.artist) {
        state.artist = lastPlaybackState.artist;
      }
    } else if (lastEnrichedLyrics && normalizeTrackKey(lastEnrichedLyrics.title, lastEnrichedLyrics.artist) === stateKey) {
      if (lastEnrichedLyrics.artist) {
        state.artist = lastEnrichedLyrics.artist;
      }
    }

    if (lastPlaybackState && lastPlaybackState.coverUrl && normalizeTrackKey(lastPlaybackState.title, lastPlaybackState.artist) === stateKey) {
      state.coverUrl = lastPlaybackState.coverUrl;
    } else if (lastEnrichedLyrics && lastEnrichedLyrics.coverUrl && normalizeTrackKey(lastEnrichedLyrics.title, lastEnrichedLyrics.artist) === stateKey) {
      state.coverUrl = lastEnrichedLyrics.coverUrl;
    }
    if (lastPlaybackState && lastPlaybackState.isExplicit !== undefined && normalizeTrackKey(lastPlaybackState.title, lastPlaybackState.artist) === stateKey) {
      state.isExplicit = lastPlaybackState.isExplicit;
    } else if (lastEnrichedLyrics && lastEnrichedLyrics.isExplicit !== undefined && normalizeTrackKey(lastEnrichedLyrics.title, lastEnrichedLyrics.artist) === stateKey) {
      state.isExplicit = lastEnrichedLyrics.isExplicit;
    }
    if (!state.album) {
      if (lastPlaybackState && lastPlaybackState.album && normalizeTrackKey(lastPlaybackState.title, lastPlaybackState.artist) === stateKey) {
        state.album = lastPlaybackState.album;
      } else if (lastEnrichedLyrics && lastEnrichedLyrics.album && normalizeTrackKey(lastEnrichedLyrics.title, lastEnrichedLyrics.artist) === stateKey) {
        state.album = lastEnrichedLyrics.album;
      }
    }
    lastPlaybackState = state;
    if (mainWindow && mainWindow.webContents) {
      mainWindow.webContents.send('playback-state', state);
    }
  });

  const savedPreferredAppId = configStore.get('preferredMediaAppId', null);
  if (savedPreferredAppId) {
    mediaWatcher.setPreferredAppId(savedPreferredAppId);
  }
  mediaWatcher.start();
});

function getDisplayVersion() {
  const baseVersion = app.getVersion();
  if (app.isPackaged) {
    return baseVersion;
  }
  const now = new Date();
  const yy = String(now.getFullYear()).slice(-2);
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  const hh = String(now.getHours()).padStart(2, '0');
  const min = String(now.getMinutes()).padStart(2, '0');
  const stamp = `${yy}${mm}${dd}${hh}${min}`;

  let meta = '';
  try {
    const hash = execSync('git rev-parse --short HEAD', { cwd: __dirname, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    if (hash) {
      const isDirty = execSync('git status --porcelain', { cwd: __dirname, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim().length > 0;
      meta = `+${hash}${isDirty ? '.dirty' : ''}`;
    }
  } catch (_err) {
    // Git unavailable or not inside a repository
  }

  return `${baseVersion}-dev.${stamp}${meta}`;
}

const startupDisplayVersion = getDisplayVersion();

// IPC Handlers
ipcMain.handle('get-current-state', () => {
  const appVersion = app.getVersion();
  const displayVersion = startupDisplayVersion;
  const platform = process.platform;
  if (isFirstTimeFlag) {
    return {
      playbackState: lastPlaybackState,
      lyrics: null,
      appVersion,
      displayVersion,
      platform,
      config: { ...configStore.data, hasSeenOnboarding: false, scrubberStyle: 'line', theme: 'theme-nordic-frost' }
    };
  }
  return {
    playbackState: lastPlaybackState,
    lyrics: lastEnrichedLyrics,
    appVersion,
    displayVersion,
    platform,
    config: configStore.data
  };
});

ipcMain.handle('get-config', () => {
  return configStore.data;
});

ipcMain.handle('save-config', (_event, { key, value }) => {
  configStore.set(key, value);
  return true;
});

ipcMain.handle('set-target-language', async (_event, targetLang) => {
  configStore.set('targetLanguage', targetLang);
  if (currentRawLyrics && currentTrack && mainWindow) {
    const title = currentTrack.title;
    const artist = currentTrack.artist;
    const enabledLanguages = configStore.get('enabledTranslateLanguages', [
      'en', 'ja', 'ko', 'zh', 'ru', 'es', 'fr', 'de', 'pt', 'it', 'id', 'el', 'hi', 'ar'
    ]);

    const enriched = await lyricsEnricher.enrichLyrics(
      title,
      artist,
      currentRawLyrics,
      targetLang,
      (translationUpdate) => {
        if (normalizeTrackKey(currentTrackKey) === normalizeTrackKey(translationUpdate.trackKey) && mainWindow) {
          mainWindow.webContents.send('lyrics-translation-updated', translationUpdate);
        }
      },
      enabledLanguages
    );
    lastEnrichedLyrics = enriched;
    mainWindow.webContents.send('lyrics-loaded', enriched);
  }
  return true;
});

ipcMain.handle('set-enabled-languages', async (_event, enabledLangs) => {
  configStore.set('enabledTranslateLanguages', enabledLangs);
  if (currentRawLyrics && currentTrack && mainWindow) {
    const title = currentTrack.title;
    const artist = currentTrack.artist;
    const targetLang = configStore.get('targetLanguage', 'en');
    const enriched = await lyricsEnricher.enrichLyrics(
      title,
      artist,
      currentRawLyrics,
      targetLang,
      (translationUpdate) => {
        if (normalizeTrackKey(currentTrackKey) === normalizeTrackKey(translationUpdate.trackKey) && mainWindow) {
          mainWindow.webContents.send('lyrics-translation-updated', translationUpdate);
        }
      },
      enabledLangs
    );
    lastEnrichedLyrics = enriched;
    mainWindow.webContents.send('lyrics-loaded', enriched);
  }
  return true;
});



ipcMain.handle('minimize-window', () => {
  if (mainWindow) mainWindow.minimize();
});

ipcMain.handle('close-window', () => {
  if (mainWindow) mainWindow.close();
});

ipcMain.handle('set-always-on-top', (_event, flag) => {
  if (mainWindow) {
    if (process.platform === 'darwin') {
      mainWindow.setAlwaysOnTop(flag, 'floating');
      mainWindow.setVisibleOnAllWorkspaces(flag, { visibleOnFullScreen: true });
    } else {
      mainWindow.setAlwaysOnTop(flag);
    }
    configStore.set('alwaysOnTop', flag);
  }
});

ipcMain.handle('set-compact-mode', (_event, enabled) => {
  applyWindowMode(Boolean(enabled));
  return isCompactMode;
});

ipcMain.handle('set-track-offset', (_event, { trackKey, offsetMs }) => {
  const key = trackKey ? normalizeTrackKey(trackKey) : currentTrackKey;
  if (!key) return 0;
  const clamped = Math.max(-5000, Math.min(5000, Math.round((Number(offsetMs) || 0) / 100) * 100));
  const offsets = { ...(configStore.get('trackOffsets', {}) || {}) };
  if (clamped === 0) {
    delete offsets[key];
  } else {
    offsets[key] = clamped;
  }
  configStore.set('trackOffsets', offsets);
  return clamped;
});

ipcMain.handle('set-track-line-offset', (_event, { trackKey, lineIndex, offsetMs }) => {
  const key = trackKey ? normalizeTrackKey(trackKey) : currentTrackKey;
  const idx = Number(lineIndex);
  if (!key || !Number.isInteger(idx) || idx < 0) return 0;
  const clamped = Math.max(-5000, Math.min(5000, Math.round((Number(offsetMs) || 0) / 100) * 100));
  const allLineOffsets = { ...(configStore.get('trackLineOffsets', {}) || {}) };
  const trackMap = { ...(allLineOffsets[key] || {}) };
  if (clamped === 0) {
    delete trackMap[idx];
  } else {
    trackMap[idx] = clamped;
  }
  if (Object.keys(trackMap).length === 0) {
    delete allLineOffsets[key];
  } else {
    allLineOffsets[key] = trackMap;
  }
  configStore.set('trackLineOffsets', allLineOffsets);
  return clamped;
});

ipcMain.handle('list-media-sessions', async () => {
  return await mediaWatcher.listSessions();
});

ipcMain.handle('set-preferred-media-app', (_event, appId) => {
  const normalized = appId && String(appId).trim() ? String(appId).trim() : null;
  configStore.set('preferredMediaAppId', normalized);
  mediaWatcher.setPreferredAppId(normalized);
  return normalized;
});

ipcMain.handle('seek-playback', async (_event, positionMs) => {
  return await mediaWatcher.seek(positionMs);
});

ipcMain.handle('control-playback', async (_event, action) => {
  return await mediaWatcher.control(action);
});

ipcMain.handle('open-external', (_event, url) => {
  if (url && (url.startsWith('https://') || url.startsWith('http://'))) {
    shell.openExternal(url);
  }
});

ipcMain.handle('retry-lyrics', async () => {
  if (currentTrack && currentTrack.title) {
    console.log(`[MediaWatcher] Manual retry triggered for: ${currentTrack.title} by ${currentTrack.artist}`);
    lyricsService.clearCache(currentTrack.title, currentTrack.artist);
    handleTrackChange(currentTrack);
    return true;
  }
  return false;
});

ipcMain.handle('clear-cache', async () => {
  try {
    lyricsService.clearAllCache();
    if (lyricsEnricher && lyricsEnricher.translationService) {
      lyricsEnricher.translationService.clearAllCache();
    }
    coverService.clearAllCache();
    if (currentTrack && currentTrack.title) {
      currentRawLyrics = null;
      lastEnrichedLyrics = null;
      handleTrackChange(currentTrack);
    }
    return { success: true };
  } catch (err) {
    console.error('Failed to clear cache:', err);
    return { success: false, error: err.message };
  }
});




const updaterService = new UpdaterService();

ipcMain.handle('check-for-updates', async () => {
  try {
    return await updaterService.checkForUpdates(app.getVersion());
  } catch (err) {
    return { error: err.message };
  }
});

ipcMain.handle('download-and-install-update', async (_event, { downloadUrl, assetName }) => {
  try {
    const defaultName = process.platform === 'win32'
      ? 'LyricsFloat-Update.exe'
      : process.platform === 'darwin'
        ? 'LyricsFloat-Update.dmg'
        : 'LyricsFloat-Update.AppImage';
    const fileName = assetName || defaultName;
    const destPath = path.join(app.getPath('temp'), fileName);

    await updaterService.downloadUpdate(downloadUrl, destPath, (progress) => {
      if (mainWindow && mainWindow.webContents) {
        mainWindow.webContents.send('update-download-progress', progress);
      }
    });

    if (process.platform === 'linux' && /\.AppImage$/i.test(destPath)) {
      require('fs').chmodSync(destPath, 0o755);
    }

    await shell.openPath(destPath);
    if (process.platform === 'win32') {
      setTimeout(() => app.quit(), 600);
    }
    return { success: true };
  } catch (err) {
    return { success: false, error: err.message };
  }
});

app.on('before-quit', () => {
  mediaWatcher.stop();
});

app.on('window-all-closed', () => {
  mediaWatcher.stop();
  if (process.platform !== 'darwin') app.quit();
});
