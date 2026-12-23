const EventEmitter = require('events');
const { WindowsMediaBackend, fixCP437Mojibake } = require('./media-backends/windows');

function createDefaultBackend(platform = process.platform) {
  if (platform === 'win32') return new WindowsMediaBackend();
  if (platform === 'darwin') {
    const { DarwinMediaBackend } = require('./media-backends/darwin');
    return new DarwinMediaBackend();
  }
  if (platform === 'linux') {
    const { LinuxMediaBackend } = require('./media-backends/linux');
    return new LinuxMediaBackend();
  }
  return {
    listSessions: async () => [],
    control: async () => false,
    seek: async () => false,
    poll: async () => null
  };
}

class MediaWatcher extends EventEmitter {
  constructor(pollIntervalMs = 800, backend = null) {
    super();
    this.pollIntervalMs = pollIntervalMs;
    this.timer = null;
    this.currentTrack = null;
    this.isPolling = false;
    this.lastSeekTime = 0;
    this.lastSeekPosition = 0;
    this.preferredAppId = null;
    this.backend = backend || createDefaultBackend(process.platform);
  }

  setPreferredAppId(appId) {
    const normalized = appId && String(appId).trim() ? String(appId).trim() : null;
    const changed = this.preferredAppId !== normalized;
    this.preferredAppId = normalized;
    if (changed) {
      this.currentTrack = null;
      this.lastSeekTime = 0;
      this.lastSeekPosition = 0;
      this.poll();
    }
  }

  listSessions() {
    return this.backend.listSessions();
  }

  async control(action) {
    const validActions = {
      'play-pause': 'PlayPause',
      'toggle-play': 'PlayPause',
      'next': 'Next',
      'previous': 'Previous',
      'prev': 'Previous',
      'play': 'Play',
      'pause': 'Pause'
    };
    const mapped = validActions[(action || '').toLowerCase()] || 'PlayPause';

    if (mapped === 'PlayPause' && this.currentTrack) {
      this.currentTrack.IsPlaying = !this.currentTrack.IsPlaying;
      this.emit('playback-state', {
        title: this.currentTrack.Title,
        artist: this.currentTrack.Artist,
        album: this.currentTrack.Album || '',
        positionMs: this.currentTrack.PositionMs || 0,
        durationMs: this.currentTrack.DurationMs || 0,
        isPlaying: Boolean(this.currentTrack.IsPlaying)
      });
    }

    return await this.backend.control(mapped, this.preferredAppId);
  }

  async seek(positionMs) {
    const target = Math.max(0, Math.round(Number(positionMs) || 0));
    this.lastSeekTime = Date.now();
    this.lastSeekPosition = target;
    if (this.currentTrack) {
      this.currentTrack.PositionMs = target;
    }

    const ok = await this.backend.seek(target, this.preferredAppId);
    if (ok && this.currentTrack) {
      this.currentTrack.PositionMs = target;
      this.emit('playback-state', {
        title: this.currentTrack.Title,
        artist: this.currentTrack.Artist,
        album: this.currentTrack.Album || '',
        positionMs: target,
        durationMs: this.currentTrack.DurationMs || 0,
        isPlaying: Boolean(this.currentTrack.IsPlaying)
      });
    }
    return Boolean(ok);
  }

  start() {
    if (this.timer) return;
    this.poll();
    this.timer = setInterval(() => this.poll(), this.pollIntervalMs);
  }

  stop() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async poll() {
    if (this.isPolling) return;
    this.isPolling = true;
    try {
      const data = await this.backend.poll(this.preferredAppId);
      if (!data || !data.Title) return;

      const trackChanged = !this.currentTrack ||
        this.currentTrack.Title !== data.Title ||
        this.currentTrack.Artist !== data.Artist;

      if (!trackChanged && this.lastSeekTime && (Date.now() - this.lastSeekTime < 1500)) {
        data.PositionMs = this.lastSeekPosition;
      }

      this.currentTrack = data;

      const payload = {
        title: data.Title,
        artist: data.Artist,
        album: data.Album || '',
        trackNumber: data.TrackNumber || 0,
        durationMs: data.DurationMs || 0,
        positionMs: data.PositionMs || 0,
        isPlaying: Boolean(data.IsPlaying),
        appId: data.AppId || '',
        appName: data.AppName || 'Media Player',
        sessionCount: data.SessionCount || 1
      };

      if (trackChanged) {
        this.emit('track-change', payload);
      }
      this.emit('playback-state', payload);
    } finally {
      this.isPolling = false;
    }
  }
}

module.exports = { MediaWatcher, fixCP437Mojibake };
