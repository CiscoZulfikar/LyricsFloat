/**
 * LyricsFloat - Media Playback & Timeline Controller
 * Manages media dock buttons, interactive timeline scrubbing, time display, spacebar shortcut, and jump-to-active chip.
 */

class PlaybackController {
  constructor({
    syncEngine,
    trackProgressBar,
    progressContainer,
    timeCurrent,
    timeDuration,
    btnPrev,
    btnPlayPause,
    btnNext,
    iconPlay,
    iconPause,
    btnJumpActive
  } = {}) {
    this.syncEngine = syncEngine;
    this.trackProgressBar = trackProgressBar || document.getElementById('track-progress-bar');
    this.progressContainer = progressContainer || document.querySelector('.track-progress-container');
    this.timeCurrent = timeCurrent || document.getElementById('time-current');
    this.timeDuration = timeDuration || document.getElementById('time-duration');
    this.btnPrev = btnPrev || document.getElementById('btn-prev');
    this.btnPlayPause = btnPlayPause || document.getElementById('btn-play-pause');
    this.btnNext = btnNext || document.getElementById('btn-next');
    this.iconPlay = iconPlay || document.getElementById('icon-play');
    this.iconPause = iconPause || document.getElementById('icon-pause');
    this.btnJumpActive = btnJumpActive || document.getElementById('btn-jump-active');

    this.currentDurationMs = 0;
    this.currentPositionMs = 0;
    this.isScrubbing = false;
    this.lastWaveSeed = '';
    this.bgBars = [];
    this.fillBars = [];
    this.realtimeEnabled = false;
    this.audioContext = null;
    this.analyser = null;
    this.mediaStream = null;
    this.freqData = null;
    this.waveRafId = null;

    this.initSoundwaveBars('default');
    this.bindEvents();
    this.bindJumpToActive();
  }

  getAdaptiveBarCount() {
    const width = (this.progressContainer && this.progressContainer.clientWidth) ? this.progressContainer.clientWidth : 260;
    return Math.max(36, Math.min(240, Math.floor(width / 5)));
  }

  initSoundwaveBars(seedStr = 'default', forceRebuild = false) {
    const bgLayer = document.getElementById('soundwave-bg');
    const fillLayer = document.getElementById('soundwave-fill');
    if (!bgLayer || !fillLayer) return;

    const normalizedSeed = String(seedStr || 'default');
    const barCount = this.getAdaptiveBarCount();
    if (!forceRebuild && this.lastWaveSeed === normalizedSeed && bgLayer.children.length === barCount) return;
    this.lastWaveSeed = normalizedSeed;

    let hash = 2166136261;
    for (let i = 0; i < normalizedSeed.length; i++) {
      hash ^= normalizedSeed.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }

    const heights = [];
    for (let i = 0; i < barCount; i++) {
      hash ^= hash << 13;
      hash ^= hash >>> 17;
      hash ^= hash << 5;
      const rand = ((hash >>> 0) % 1000) / 1000;
      const envelope = 0.55 + 0.45 * Math.sin((i / (barCount - 1)) * Math.PI);
      const heightPct = Math.round(Math.max(22, Math.min(100, (25 + rand * 75) * envelope)));
      heights.push(heightPct);
    }

    const html = heights.map(h => `<span class="wave-bar" style="height: ${h}%"></span>`).join('');
    bgLayer.innerHTML = html;
    fillLayer.innerHTML = html;
    this.bgBars = Array.from(bgLayer.children);
    this.fillBars = Array.from(fillLayer.children);
  }

  setRealtimeEnabled(enabled) {
    const next = Boolean(enabled);
    if (this.realtimeEnabled === next) return;
    this.realtimeEnabled = next;
    if (next) {
      this.startRealtimeAudio();
    } else {
      this.stopRealtimeAudio();
    }
  }

  async startRealtimeAudio() {
    if (this.waveRafId || typeof navigator === 'undefined' || !navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) {
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: true
      });
      stream.getVideoTracks().forEach(t => t.stop());

      const audioTracks = stream.getAudioTracks();
      if (audioTracks.length === 0) {
        stream.getTracks().forEach(t => t.stop());
        return;
      }

      if (!this.realtimeEnabled) {
        stream.getTracks().forEach(t => t.stop());
        return;
      }

      this.mediaStream = stream;
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      this.audioContext = new AudioCtx();
      const source = this.audioContext.createMediaStreamSource(stream);
      this.analyser = this.audioContext.createAnalyser();
      this.analyser.fftSize = 4096;
      this.analyser.minDecibels = -82;
      this.analyser.maxDecibels = -18;
      this.analyser.smoothingTimeConstant = 0.6;
      source.connect(this.analyser);
      this.freqData = new Uint8Array(this.analyser.frequencyBinCount);

      const renderFrame = () => {
        if (!this.realtimeEnabled || !this.analyser) {
          this.waveRafId = null;
          return;
        }
        this.analyser.getByteFrequencyData(this.freqData);
        const count = this.bgBars.length;
        const minBin = 3; // ~32Hz at 44.1kHz with fftSize 4096
        const maxBin = Math.min(720, this.freqData.length - 1); // ~7.7kHz
        for (let i = 0; i < count; i++) {
          // True bass (left) -> mids (center) -> treble (right) with sub-bin linear interpolation
          const norm = i / Math.max(1, count - 1);
          const exactBin = minBin * Math.pow(maxBin / minBin, norm);
          const lowBin = Math.min(maxBin, Math.floor(exactBin));
          const highBin = Math.min(maxBin, lowBin + 1);
          const frac = exactBin - lowBin;
          const interp = (this.freqData[lowBin] * (1 - frac) + this.freqData[highBin] * frac) / 255;

          const boosted = Math.min(1, interp * (1.15 + Math.pow(norm, 1.5) * 2.0));
          const heightPct = Math.round(10 + Math.pow(boosted, 1.25) * 90);
          const hStr = `${heightPct}%`;
          this.bgBars[i].style.height = hStr;
          if (this.fillBars[i]) {
            this.fillBars[i].style.height = hStr;
          }
        }
        this.waveRafId = requestAnimationFrame(renderFrame);
      };
      this.waveRafId = requestAnimationFrame(renderFrame);
    } catch (_err) {
      // Gracefully fall back to static waveform if loopback is unavailable
    }
  }

  stopRealtimeAudio() {
    if (this.waveRafId) {
      cancelAnimationFrame(this.waveRafId);
      this.waveRafId = null;
    }
    if (this.mediaStream) {
      this.mediaStream.getTracks().forEach(t => t.stop());
      this.mediaStream = null;
    }
    if (this.audioContext) {
      this.audioContext.close().catch(() => {});
      this.audioContext = null;
    }
    this.analyser = null;
    this.freqData = null;
  }

  updateSoundwaveFromLyrics(lines, durationMs, seedStr = 'default') {
    const bgLayer = document.getElementById('soundwave-bg');
    const fillLayer = document.getElementById('soundwave-fill');
    if (!bgLayer || !fillLayer || !Array.isArray(lines) || lines.length === 0 || !durationMs || durationMs <= 0) {
      return;
    }

    const barCount = 52;
    const bucketMs = durationMs / barCount;
    const normalizedSeed = String(seedStr || 'default');

    let hash = 2166136261;
    for (let i = 0; i < normalizedSeed.length; i++) {
      hash ^= normalizedSeed.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }

    const heights = [];
    for (let i = 0; i < barCount; i++) {
      hash ^= hash << 13;
      hash ^= hash >>> 17;
      hash ^= hash << 5;
      const rand = ((hash >>> 0) % 1000) / 1000;

      const bucketStart = i * bucketMs;
      const bucketEnd = (i + 1) * bucketMs;

      // Find lines active or starting in this time slice
      let vocalDensity = 0;
      let isBreakSlice = false;
      for (let j = 0; j < lines.length; j++) {
        const line = lines[j];
        const t = line.timeMs || 0;
        const nextT = (j + 1 < lines.length) ? (lines[j + 1].timeMs || durationMs) : durationMs;
        if (t < bucketEnd && nextT > bucketStart) {
          if (line.isBreak) {
            isBreakSlice = true;
          } else {
            const textLen = (line.original || line.text || '').trim().length;
            vocalDensity += Math.min(1, textLen / 28);
          }
        }
      }

      const sectionEnergy = isBreakSlice && vocalDensity === 0
        ? 0.18 + rand * 0.22
        : 0.22 + Math.min(1, vocalDensity) * 0.38 + rand * 0.38;

      const heightPct = Math.round(Math.max(18, Math.min(98, sectionEnergy * 100)));
      heights.push(heightPct);
    }

    const html = heights.map(h => `<span class="wave-bar" style="height: ${h}%"></span>`).join('');
    bgLayer.innerHTML = html;
    fillLayer.innerHTML = html;
    this.bgBars = Array.from(bgLayer.children);
    this.fillBars = Array.from(fillLayer.children);
  }

  setRealtimeEnabled(enabled) {
    const next = Boolean(enabled);
    if (this.realtimeEnabled === next) return;
    this.realtimeEnabled = next;
    if (next) {
      this.startRealtimeAudio();
    } else {
      this.stopRealtimeAudio();
    }
  }

  async startRealtimeAudio() {
    if (this.waveRafId || typeof navigator === 'undefined' || !navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) {
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: true
      });
      stream.getVideoTracks().forEach(t => t.stop());

      const audioTracks = stream.getAudioTracks();
      if (audioTracks.length === 0) {
        stream.getTracks().forEach(t => t.stop());
        return;
      }

      if (!this.realtimeEnabled) {
        stream.getTracks().forEach(t => t.stop());
        return;
      }

      this.mediaStream = stream;
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      this.audioContext = new AudioCtx();
      const source = this.audioContext.createMediaStreamSource(stream);
      this.analyser = this.audioContext.createAnalyser();
      this.analyser.fftSize = 4096;
      this.analyser.minDecibels = -82;
      this.analyser.maxDecibels = -18;
      this.analyser.smoothingTimeConstant = 0.6;
      source.connect(this.analyser);
      this.freqData = new Uint8Array(this.analyser.frequencyBinCount);

      const renderFrame = () => {
        if (!this.realtimeEnabled || !this.analyser) {
          this.waveRafId = null;
          return;
        }
        this.analyser.getByteFrequencyData(this.freqData);
        const count = this.bgBars.length;
        const minBin = 3; // ~32Hz at 44.1kHz with fftSize 4096
        const maxBin = Math.min(720, this.freqData.length - 1); // ~7.7kHz
        for (let i = 0; i < count; i++) {
          // True bass (left) -> mids (center) -> treble (right) with sub-bin linear interpolation
          const norm = i / Math.max(1, count - 1);
          const exactBin = minBin * Math.pow(maxBin / minBin, norm);
          const lowBin = Math.min(maxBin, Math.floor(exactBin));
          const highBin = Math.min(maxBin, lowBin + 1);
          const frac = exactBin - lowBin;
          const interp = (this.freqData[lowBin] * (1 - frac) + this.freqData[highBin] * frac) / 255;

          const boosted = Math.min(1, interp * (1.15 + Math.pow(norm, 1.5) * 2.0));
          const heightPct = Math.round(10 + Math.pow(boosted, 1.25) * 90);
          const hStr = `${heightPct}%`;
          this.bgBars[i].style.height = hStr;
          if (this.fillBars[i]) {
            this.fillBars[i].style.height = hStr;
          }
        }
        this.waveRafId = requestAnimationFrame(renderFrame);
      };
      this.waveRafId = requestAnimationFrame(renderFrame);
    } catch (_err) {
      // Gracefully fall back to static waveform if loopback is unavailable
    }
  }

  stopRealtimeAudio() {
    if (this.waveRafId) {
      cancelAnimationFrame(this.waveRafId);
      this.waveRafId = null;
    }
    if (this.mediaStream) {
      this.mediaStream.getTracks().forEach(t => t.stop());
      this.mediaStream = null;
    }
    if (this.audioContext) {
      this.audioContext.close().catch(() => {});
      this.audioContext = null;
    }
    this.analyser = null;
    this.freqData = null;
  }

  setProgressPercent(pct) {
    const clamped = Math.min(100, Math.max(0, pct));
    if (this.trackProgressBar) {
      this.trackProgressBar.style.width = `${clamped}%`;
    }
    if (this.progressContainer) {
      this.progressContainer.style.setProperty('--progress', `${clamped}%`);
    }
  }

  formatTime(ms) {
    if (!ms || isNaN(ms) || ms < 0) return '0:00';
    const totalSeconds = Math.floor(ms / 1000);
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    return `${minutes}:${seconds < 10 ? '0' : ''}${seconds}`;
  }

  handleScrub(e) {
    if (!this.progressContainer || this.currentDurationMs <= 0) return;
    const rect = this.progressContainer.getBoundingClientRect();
    const clickX = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
    const ratio = clickX / rect.width;
    const targetMs = Math.round(ratio * this.currentDurationMs);

    this.setProgressPercent(ratio * 100);
    if (this.timeCurrent) {
      this.timeCurrent.textContent = this.formatTime(targetMs);
    }
    if (this.syncEngine) {
      this.syncEngine.scrubTo(targetMs);
    }
    return targetMs;
  }

  bindEvents() {
    if (this.progressContainer && typeof ResizeObserver !== 'undefined') {
      const resizeObserver = new ResizeObserver(() => {
        const targetCount = this.getAdaptiveBarCount();
        if (this.bgBars.length !== targetCount) {
          this.initSoundwaveBars(this.lastWaveSeed || 'default', true);
        }
      });
      resizeObserver.observe(this.progressContainer);
    }

    // Interactive Progress Bar Scrubbing
    if (this.progressContainer) {
      this.progressContainer.addEventListener('mousedown', (e) => {
        if (this.currentDurationMs <= 0) return;
        this.isScrubbing = true;
        if (this.syncEngine) this.syncEngine.isScrubbing = true;
        this.progressContainer.classList.add('is-scrubbing');
        const targetMs = this.handleScrub(e);
        if (window.lyricsFloatAPI && window.lyricsFloatAPI.seekPlayback && targetMs !== undefined) {
          window.lyricsFloatAPI.seekPlayback(targetMs);
        }
      });

      window.addEventListener('mousemove', (e) => {
        if (!this.isScrubbing) return;
        this.handleScrub(e);
      });

      window.addEventListener('mouseup', (e) => {
        if (!this.isScrubbing) return;
        this.isScrubbing = false;
        this.progressContainer.classList.remove('is-scrubbing');
        const targetMs = this.handleScrub(e);
        if (this.syncEngine) {
          this.syncEngine.isScrubbing = false;
          this.syncEngine.updatePlaybackState({
            positionMs: targetMs,
            durationMs: this.currentDurationMs,
            isPlaying: true,
            isSeek: true
          });
        }
        if (window.lyricsFloatAPI && window.lyricsFloatAPI.seekPlayback && targetMs !== undefined) {
          window.lyricsFloatAPI.seekPlayback(targetMs);
        }
      });

      window.addEventListener('blur', () => {
        if (!this.isScrubbing) return;
        this.isScrubbing = false;
        if (this.syncEngine) this.syncEngine.isScrubbing = false;
        this.progressContainer.classList.remove('is-scrubbing');
      });
    }

    // Media Buttons
    if (this.btnPrev) {
      this.btnPrev.addEventListener('click', () => {
        this.btnPrev.blur();
        if (typeof this.onTrackChangeRequested === 'function') {
          this.onTrackChangeRequested('previous');
        }
        if (window.lyricsFloatAPI && window.lyricsFloatAPI.controlPlayback) {
          window.lyricsFloatAPI.controlPlayback('previous');
        }
      });
    }

    if (this.btnNext) {
      this.btnNext.addEventListener('click', () => {
        this.btnNext.blur();
        if (typeof this.onTrackChangeRequested === 'function') {
          this.onTrackChangeRequested('next');
        }
        if (window.lyricsFloatAPI && window.lyricsFloatAPI.controlPlayback) {
          window.lyricsFloatAPI.controlPlayback('next');
        }
      });
    }

    if (this.btnPlayPause) {
      this.btnPlayPause.addEventListener('click', () => {
        this.btnPlayPause.blur();
        const currentlyPlaying = this.iconPause && this.iconPause.style.display !== 'none';
        const nextPlaying = !currentlyPlaying;
        this.optimisticPlayUntil = Date.now() + 1200;
        this.optimisticIsPlaying = nextPlaying;
        if (this.iconPlay && this.iconPause) {
          this.iconPlay.style.display = nextPlaying ? 'none' : '';
          this.iconPause.style.display = nextPlaying ? '' : 'none';
          this.btnPlayPause.title = nextPlaying ? 'Pause (Space)' : 'Play (Space)';
        }
        if (this.progressContainer) {
          this.progressContainer.classList.toggle('is-paused', !nextPlaying);
        }
        if (this.syncEngine) {
          this.syncEngine.isPlaying = nextPlaying;
          this.syncEngine.lastStateTime = Date.now();
        }
        if (window.lyricsFloatAPI && window.lyricsFloatAPI.controlPlayback) {
          window.lyricsFloatAPI.controlPlayback('play-pause');
        }
      });
    }

    // Dismiss focus when mouse leaves track banner so controls can collapse immediately
    const trackBanner = document.querySelector('.track-banner');
    if (trackBanner) {
      trackBanner.addEventListener('mouseleave', () => {
        const controlsRow = document.querySelector('.playback-controls-row');
        if (controlsRow && document.activeElement && controlsRow.contains(document.activeElement)) {
          document.activeElement.blur();
        }
      });
    }

    // Spacebar Play/Pause Shortcut
    window.addEventListener('keydown', (e) => {
      const tag = document.activeElement && document.activeElement.tagName;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;

      if (e.code === 'Space') {
        e.preventDefault();
        if (this.btnPlayPause) this.btnPlayPause.click();
      }
    });
  }

  bindJumpToActive() {
    if (!this.syncEngine) return;

    this.syncEngine.onScrollDrift = (inView, direction) => {
      if (!this.btnJumpActive) return;
      if (inView) {
        this.btnJumpActive.classList.add('hidden');
        document.body.classList.remove('has-jump-active');
      } else {
        this.btnJumpActive.classList.remove('hidden');
        document.body.classList.add('has-jump-active');
        const arrow = this.btnJumpActive.querySelector('.jump-arrow');
        if (arrow) arrow.textContent = direction === 'up' ? '↑' : '↓';
      }
    };

    if (this.btnJumpActive) {
      this.btnJumpActive.addEventListener('click', () => {
        this.syncEngine.jumpToActive();
        document.body.classList.remove('has-jump-active');
      });
    }
  }

  updatePlaybackState(state) {
    if (!state) return;

    if (state.durationMs > 0) {
      this.currentDurationMs = state.durationMs;
      if (this.timeDuration) {
        this.timeDuration.textContent = this.formatTime(state.durationMs);
      }
    }

    if (this.isScrubbing) return;

    if (state.durationMs > 0) {
      const pct = Math.min(100, Math.max(0, (state.positionMs / state.durationMs) * 100));
      this.setProgressPercent(pct);
    }

    if (state.positionMs !== undefined && state.positionMs >= 0) {
      this.currentPositionMs = state.positionMs;
    }

    if (this.timeCurrent && state.positionMs >= 0) {
      this.timeCurrent.textContent = this.formatTime(state.positionMs);
    }

    if (this.iconPlay && this.iconPause) {
      const incomingPlaying = Boolean(state.isPlaying);
      const isPlaying = (this.optimisticPlayUntil && Date.now() < this.optimisticPlayUntil)
        ? this.optimisticIsPlaying
        : incomingPlaying;
      this.iconPlay.style.display = isPlaying ? 'none' : '';
      this.iconPause.style.display = isPlaying ? '' : 'none';
      if (this.btnPlayPause) {
        this.btnPlayPause.title = isPlaying ? 'Pause (Space)' : 'Play (Space)';
      }
      if (this.progressContainer) {
        this.progressContainer.classList.toggle('is-paused', !isPlaying);
      }
    }
  }
}

if (typeof window !== 'undefined') {
  window.PlaybackController = PlaybackController;
}
