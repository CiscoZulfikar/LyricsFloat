const { exec } = require('child_process');

const SUPPORTED_APPS = [
  { bundleId: 'com.spotify.client', procName: 'Spotify', appName: 'Spotify', type: 'spotify' },
  { bundleId: 'com.apple.Music', procName: 'Music', appName: 'Apple Music', type: 'music' }
];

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

class DarwinMediaBackend {
  constructor(execFn = null) {
    this.execFn = execFn || exec;
  }

  runJxa(scriptBody, timeout = 2500) {
    return new Promise((resolve) => {
      const encoded = Buffer.from(scriptBody, 'utf8').toString('base64');
      const fullCmd = `osascript -l JavaScript -e "ObjC.import('Foundation'); eval($.NSString.alloc.initWithDataEncoding($.NSData.alloc.initWithBase64EncodedStringOptions('${encoded}', 0), $.NSUTF8StringEncoding).js)"`;
      this.execFn(fullCmd, { timeout, encoding: 'utf8' }, (err, stdout) => {
        if (err) {
          resolve('');
          return;
        }
        resolve(String(stdout || '').trim());
      });
    });
  }

  getRunningAppNames() {
    return new Promise((resolve) => {
      this.execFn('ps -A -o comm=', { timeout: 1500, encoding: 'utf8' }, (err, stdout) => {
        if (err || !stdout) {
          resolve(new Set());
          return;
        }
        const names = new Set();
        for (const line of String(stdout).split(/\r?\n/)) {
          const base = line.trim().split('/').pop();
          if (base) names.add(base);
        }
        resolve(names);
      });
    });
  }

  async fetchAllSessions() {
    const runningNames = await this.getRunningAppNames();
    const activeApps = SUPPORTED_APPS.filter(cfg => runningNames.has(cfg.procName));
    if (activeApps.length === 0) return [];

    const jxa = `
      // __MODE__=poll
      const apps = ${JSON.stringify(activeApps)};
      const results = [];

      for (const cfg of apps) {
        try {
          const app = Application(cfg.procName);
          if (!app.running()) continue;
          const state = String(app.playerState());
          const isPlaying = state === 'playing';
          const track = app.currentTrack;
          if (!track) continue;
          const title = String(track.name() || '');
          if (!title) continue;

          const artist = String(track.artist() || '');
          const album = String(track.album() || '');
          let trackNumber = 0;
          try { trackNumber = Number(track.trackNumber()) || 0; } catch (e) {}

          // Spotify reports duration in ms; Apple Music reports duration in seconds
          let rawDuration = 0;
          try { rawDuration = Number(track.duration()) || 0; } catch (e) {}
          const durationMs = cfg.type === 'spotify'
            ? Math.round(rawDuration)
            : Math.round(rawDuration * 1000);

          let rawPos = 0;
          try { rawPos = Number(app.playerPosition()) || 0; } catch (e) {}
          const positionMs = Math.round(rawPos * 1000);

          results.push({
            AppId: cfg.bundleId,
            AppName: cfg.appName,
            Title: title,
            Artist: artist,
            Album: album,
            TrackNumber: trackNumber,
            IsPlaying: isPlaying,
            PositionMs: positionMs,
            DurationMs: durationMs,
            Source: 'AppleScript'
          });
        } catch (e) {}
      }
      JSON.stringify(results);
    `;
    const stdout = await this.runJxa(jxa, 2500);
    if (!stdout) return [];
    try {
      const parsed = JSON.parse(stdout);
      return Array.isArray(parsed) ? parsed : [];
    } catch (e) {
      return [];
    }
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
    const targetBundleId = (target && target.AppId) || preferredAppId;
    const cfg = SUPPORTED_APPS.find(a => a.bundleId === targetBundleId);
    if (!cfg) return false;

    const actionMethodMap = {
      PlayPause: 'app.playpause();',
      Play: 'app.play();',
      Pause: 'app.pause();',
      Next: 'app.nextTrack();',
      Previous: 'app.previousTrack();'
    };
    const stmt = actionMethodMap[mappedAction] || 'app.playpause();';

    const jxa = `
      // __MODE__=control target=${cfg.bundleId}
      const app = Application(${JSON.stringify(cfg.procName)});
      if (!app.running()) { 'false'; } else {
        ${stmt}
        'true';
      }
    `;
    const out = await this.runJxa(jxa, 2000);
    return out.toLowerCase().includes('true');
  }

  async seek(positionMs, preferredAppId = null) {
    const sessions = await this.fetchAllSessions();
    const target = selectTargetSession(sessions, preferredAppId);
    const targetBundleId = (target && target.AppId) || preferredAppId;
    const cfg = SUPPORTED_APPS.find(a => a.bundleId === targetBundleId);
    if (!cfg) return false;

    const seconds = Math.max(0, Number(positionMs) || 0) / 1000;
    const jxa = `
      // __MODE__=seek target=${cfg.bundleId} pos=${seconds}
      const app = Application(${JSON.stringify(cfg.procName)});
      if (!app.running()) { 'false'; } else {
        app.playerPosition = ${seconds};
        'true';
      }
    `;
    const out = await this.runJxa(jxa, 2000);
    return out.toLowerCase().includes('true');
  }
}

module.exports = { DarwinMediaBackend, selectTargetSession, SUPPORTED_APPS };
