const { execFile } = require('child_process');

const BLOCKED_MPRIS_RE = /whatsapp|telegram|discord|zoom|teams|slack|skype/i;
const ALLOWED_PLAYERS_RE = /spotify|applemusic|cider|youtubemusic|youtube|tidal|deezer|soundcloud|vlc|rhythmbox|strawberry|clementine|audacious|mpv|elisa|lollypop|amberol/i;
const BROWSER_RE = /chrome|chromium|firefox|brave|vivaldi|opera|edge|zen/i;

function selectTargetSession(sessions, preferredAppId = null) {
  if (!Array.isArray(sessions) || sessions.length === 0) return null;
  let chosen = null;
  if (preferredAppId) {
    chosen = sessions.find(s => s.AppId === preferredAppId) || null;
  }
  if (!chosen) {
    chosen = sessions.find(s => s.IsPlaying) || sessions[0];
  }
  if (!chosen) return null;
  return { ...chosen, SessionCount: sessions.length };
}

function parseBusNames(stdout) {
  if (!stdout || typeof stdout !== 'string') return [];
  const matches = stdout.match(/'org\.mpris\.MediaPlayer2\.[^']+'/g) || [];
  return Array.from(new Set(matches.map(m => m.slice(1, -1))));
}

function unescapeGVariantString(str) {
  return String(str || '')
    .replace(/\\'/g, "'")
    .replace(/\\"/g, '"')
    .replace(/\\\\/g, '\\');
}

function parseGVariantQuotedValue(fragment) {
  const s = String(fragment || '').trim();
  const single = s.match(/^(?:string\s+|objectpath\s+)?'((?:\\.|[^'])*)'/);
  if (single) return unescapeGVariantString(single[1]);
  const dbl = s.match(/^(?:string\s+|objectpath\s+)?"((?:\\.|[^"])*)"/);
  if (dbl) return unescapeGVariantString(dbl[1]);
  return '';
}

function extractScalarField(text, key) {
  const re = new RegExp(`'${key}':\\s*<([^>]+)>`);
  const m = text.match(re);
  return m ? parseGVariantQuotedValue(m[1]) : '';
}

function extractNumberField(text, key) {
  const re = new RegExp(`'${key}':\\s*<(?:uint64|int64|uint32|int32|double)?\\s*(-?\\d+(?:\\.\\d+)?)>`);
  const m = text.match(re);
  return m ? Number(m[1]) : 0;
}

function extractArtistList(text) {
  const m = text.match(/'xesam:artist':\s*<\[([^\]]*)\]>/);
  if (!m) {
    return extractScalarField(text, 'xesam:artist');
  }
  const items = [];
  const itemRe = /'((?:\\.|[^'])*)'|"((?:\\.|[^"])*)"/g;
  let match;
  while ((match = itemRe.exec(m[1])) !== null) {
    const raw = match[1] !== undefined ? match[1] : match[2];
    const val = unescapeGVariantString(raw).trim();
    if (val) items.push(val);
  }
  return items.join(', ');
}

function parseGVariantProps(stdout) {
  if (!stdout || typeof stdout !== 'string') return null;
  const playbackMatch = stdout.match(/'PlaybackStatus':\s*<'([^']+)'>/);
  const playbackStatus = playbackMatch ? playbackMatch[1] : '';
  const title = extractScalarField(stdout, 'xesam:title');
  const artist = extractArtistList(stdout);
  const album = extractScalarField(stdout, 'xesam:album');
  const trackId = extractScalarField(stdout, 'mpris:trackid');
  const trackNumber = Math.round(extractNumberField(stdout, 'xesam:trackNumber'));
  const lengthUs = extractNumberField(stdout, 'mpris:length');
  const positionUs = extractNumberField(stdout, 'Position');

  return {
    title,
    artist,
    album,
    trackId,
    trackNumber: Number.isFinite(trackNumber) ? trackNumber : 0,
    isPlaying: playbackStatus === 'Playing',
    durationMs: lengthUs > 0 ? Math.round(lengthUs / 1000) : 0,
    positionMs: positionUs > 0 ? Math.round(positionUs / 1000) : 0
  };
}

function isAllowedMprisApp(busName, props) {
  if (!busName || BLOCKED_MPRIS_RE.test(busName)) return false;
  if (ALLOWED_PLAYERS_RE.test(busName)) return true;
  if (BROWSER_RE.test(busName)) {
    return Boolean(props && props.album && props.album.trim().length > 0);
  }
  return Boolean(props && props.album && props.album.trim().length > 0);
}

function getFriendlyLinuxAppName(busName) {
  if (!busName) return 'Media Player';
  if (/spotify/i.test(busName)) return 'Spotify';
  if (/cider|apple/i.test(busName)) return 'Apple Music';
  if (/youtubemusic/i.test(busName)) return 'YouTube Music';
  if (/chromium/i.test(busName)) return 'Chromium';
  if (/chrome/i.test(busName)) return 'Chrome';
  if (/firefox/i.test(busName)) return 'Firefox';
  if (/brave/i.test(busName)) return 'Brave';
  if (/vlc/i.test(busName)) return 'VLC';
  const short = busName.replace(/^org\.mpris\.MediaPlayer2\./, '').split('.')[0];
  return short ? short.charAt(0).toUpperCase() + short.slice(1) : 'Media Player';
}

class LinuxMediaBackend {
  constructor(execFileFn = null) {
    this.execFileFn = execFileFn || execFile;
    this.trackIdCache = new Map();
  }

  runGdbus(args, timeout = 2000) {
    return new Promise((resolve) => {
      this.execFileFn('gdbus', args, { timeout, encoding: 'utf8' }, (err, stdout) => {
        if (err) {
          resolve('');
          return;
        }
        resolve(String(stdout || '').trim());
      });
    });
  }

  async listBusNames() {
    const out = await this.runGdbus([
      'call', '--session',
      '--dest', 'org.freedesktop.DBus',
      '--object-path', '/org/freedesktop/DBus',
      '--method', 'org.freedesktop.DBus.ListNames'
    ]);
    return parseBusNames(out);
  }

  async fetchPlayerProps(busName) {
    const safeBus = busName.replace(/[^a-zA-Z0-9._-]/g, '');
    const out = await this.runGdbus([
      'call', '--session',
      '--dest', safeBus,
      '--object-path', '/org/mpris/MediaPlayer2',
      '--method', 'org.freedesktop.DBus.Properties.GetAll',
      'org.mpris.MediaPlayer2.Player'
    ]);
    return parseGVariantProps(out);
  }

  async fetchAllSessions() {
    const buses = await this.listBusNames();
    const sessions = [];
    await Promise.all(buses.map(async (busName) => {
      const props = await this.fetchPlayerProps(busName);
      if (!props || !props.title) return;
      if (!isAllowedMprisApp(busName, props)) return;
      if (props.trackId) {
        this.trackIdCache.set(busName, props.trackId);
      }
      sessions.push({
        AppId: busName,
        AppName: getFriendlyLinuxAppName(busName),
        Title: props.title,
        Artist: props.artist,
        Album: props.album,
        TrackNumber: props.trackNumber,
        IsPlaying: props.isPlaying,
        PositionMs: props.positionMs,
        DurationMs: props.durationMs,
        TrackId: props.trackId || '',
        Source: 'MPRIS2'
      });
    }));
    return sessions;
  }

  async listSessions() {
    const sessions = await this.fetchAllSessions();
    return sessions.map((s) => ({
      appId: s.AppId,
      appName: s.AppName,
      title: s.Title || '',
      artist: s.Artist || '',
      isPlaying: Boolean(s.IsPlaying)
    }));
  }

  async poll(preferredAppId = null) {
    const sessions = await this.fetchAllSessions();
    return selectTargetSession(sessions, preferredAppId);
  }

  async control(mappedAction, preferredAppId = null) {
    const sessions = await this.fetchAllSessions();
    const target = selectTargetSession(sessions, preferredAppId);
    const busName = (target && target.AppId) || preferredAppId;
    if (!busName) return false;
    const safeBus = busName.replace(/[^a-zA-Z0-9._-]/g, '');

    const validMethods = {
      PlayPause: 'PlayPause',
      Play: 'Play',
      Pause: 'Pause',
      Next: 'Next',
      Previous: 'Previous'
    };
    const method = validMethods[mappedAction] || 'PlayPause';
    const out = await this.runGdbus([
      'call', '--session',
      '--dest', safeBus,
      '--object-path', '/org/mpris/MediaPlayer2',
      '--method', `org.mpris.MediaPlayer2.Player.${method}`
    ]);
    return out !== '';
  }

  async seek(positionMs, preferredAppId = null) {
    const sessions = await this.fetchAllSessions();
    const target = selectTargetSession(sessions, preferredAppId);
    const busName = (target && target.AppId) || preferredAppId;
    if (!busName) return false;

    const trackId = (target && target.TrackId) || this.trackIdCache.get(busName);
    if (!trackId || /\/NoTrack$/i.test(trackId)) return false;

    const safeBus = busName.replace(/[^a-zA-Z0-9._-]/g, '');
    const safeTrackId = trackId.replace(/[^a-zA-Z0-9_/-]/g, '');
    const posUs = Math.max(0, Math.round(Number(positionMs) || 0)) * 1000;

    const out = await this.runGdbus([
      'call', '--session',
      '--dest', safeBus,
      '--object-path', '/org/mpris/MediaPlayer2',
      '--method', 'org.mpris.MediaPlayer2.Player.SetPosition',
      safeTrackId,
      String(posUs)
    ]);
    return out !== '';
  }
}

module.exports = {
  LinuxMediaBackend,
  parseBusNames,
  parseGVariantProps,
  isAllowedMprisApp,
  getFriendlyLinuxAppName
};
