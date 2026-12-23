function isSubtextDuplicate(subtext, original) {
  if (!subtext || !original) return false;
  const norm = (s) => (s || '').toLowerCase().replace(/[\s\p{P}\p{S}]/gu, '');
  const s1 = norm(subtext);
  const s2 = norm(original);
  if (!s1 || !s2) return false;
  if (s1 === s2) return true;
  const clean = (s) => s.replace(/[\u0391\u0392\u0395\u0396\u0397\u0399\u039A\u039C\u039D\u039F\u03A1\u03A4\u03A5\u03A7\u03BF\u03C1\u03BD\u0430\u0410\u0432\u0412\u0441\u0421\u0435\u0415\u0456\u0406\u0458\u0408\u043a\u041a\u043c\u041c\u043d\u041d\u043e\u041e\u0440\u0420\u0442\u0422\u0443\u0423\u0445\u0425]/g, (ch) => {
    const map = {
      '\u0430': 'a', '\u0410': 'A', '\u0432': 'b', '\u0412': 'B', '\u0441': 'c', '\u0421': 'C',
      '\u0435': 'e', '\u0415': 'E', '\u0456': 'i', '\u0406': 'I', '\u0458': 'j', '\u0408': 'J',
      '\u043a': 'k', '\u041a': 'K', '\u043c': 'm', '\u041c': 'M', '\u043d': 'h', '\u041d': 'H',
      '\u043e': 'o', '\u041e': 'O', '\u0440': 'p', '\u0420': 'P', '\u0442': 't', '\u0422': 'T',
      '\u0443': 'y', '\u0423': 'Y', '\u0445': 'x', '\u0425': 'X',
      '\u0391': 'A', '\u0392': 'B', '\u0395': 'E', '\u0396': 'Z', '\u0397': 'H', '\u0399': 'I',
      '\u039A': 'K', '\u039C': 'M', '\u039D': 'N', '\u039F': 'O', '\u03A1': 'P', '\u03A4': 'T',
      '\u03A5': 'Y', '\u03A7': 'X', '\u03BF': 'o', '\u03C1': 'p', '\u03BD': 'v'
    };
    return map[ch] || ch;
  });
  return norm(clean(subtext)) === norm(clean(original));
}

class LyricsSyncEngine {
  constructor(containerElement, onTimeUpdate = null) {
    this.container = containerElement;
    this.onTimeUpdate = onTimeUpdate;
    this.lines = [];
    this.activeIndex = -1;
    this.lastPositionMs = 0;
    this.durationMs = 0;
    this.offsetMs = 0;
    this.lineOffsets = {};
    this.onLineOffsetChange = null;
    this.forceSyncOnce = false;
    this.onActiveLineChange = null;
    this.lastStateTime = Date.now();
    this.isPlaying = false;
    this.animationFrameId = null;

    this.targetScrollTop = 0;
    this.isUserScrolling = false;
    this.isScrubbing = false;
    this.onScrollDrift = null;
    this.scrollTimeout = null;
    this.hasScrolledToCredits = false;
    this.loadingWatchdogTimeout = null;

    if (this.container && this.container.addEventListener) {
      this.container.addEventListener('wheel', () => {
        this.isUserScrolling = true;
        clearTimeout(this.scrollTimeout);
        this.scrollTimeout = setTimeout(() => {
          this.isUserScrolling = false;
          this.notifyScrollDrift();
          // After scrolling stops, return camera back to active singing line
          if (this.activeIndex >= 0) {
            this.scrollToIndex(this.activeIndex, false);
          } else {
            this.targetScrollTop = 0;
          }
        }, 2500);
        setTimeout(() => this.notifyScrollDrift(), 35);
      }, { passive: true });
    }

    this.startInterpolationLoop();
  }

  getElementScrollTop(elem) {
    if (!elem || !this.container) return 0;
    if (typeof elem.getBoundingClientRect === 'function' && typeof this.container.getBoundingClientRect === 'function') {
      const containerRect = this.container.getBoundingClientRect();
      const elemRect = elem.getBoundingClientRect();
      return elemRect.top - containerRect.top + this.container.scrollTop;
    }
    return elem.offsetTop || 0;
  }

  checkActiveInView() {
    if (this.activeIndex < 0 || !this.container || this.lines.length === 0) {
      return { inView: true, direction: 'down' };
    }
    const activeElem = this.container.querySelector(`.lyric-line[data-index="${this.activeIndex}"]`);
    if (!activeElem) return { inView: true, direction: 'down' };

    const containerTop = this.container.scrollTop;
    const containerHeight = this.container.clientHeight;
    const elemTop = this.getElementScrollTop(activeElem);
    const elemHeight = activeElem.clientHeight;

    if (elemTop + elemHeight < containerTop + 24) {
      return { inView: false, direction: 'up' };
    }
    if (elemTop > containerTop + containerHeight - 24) {
      return { inView: false, direction: 'down' };
    }
    return { inView: true, direction: 'down' };
  }

  notifyScrollDrift() {
    if (!this.onScrollDrift) return;
    if (!this.isUserScrolling) {
      this.onScrollDrift(true, 'down');
      return;
    }
    const status = this.checkActiveInView();
    this.onScrollDrift(status.inView, status.direction);
  }

  jumpToActive() {
    clearTimeout(this.scrollTimeout);
    this.scrollTimeout = null;
    this.isUserScrolling = false;
    if (this.onScrollDrift) {
      this.onScrollDrift(true, 'down');
    }
    if (this.activeIndex >= 0) {
      this.scrollToIndex(this.activeIndex, false);
    } else {
      this.targetScrollTop = 0;
    }
  }

  showLoading(title = '', artist = '', timeoutMs = 10000) {
    if (this.loadingWatchdogTimeout) {
      clearTimeout(this.loadingWatchdogTimeout);
      this.loadingWatchdogTimeout = null;
    }
    this.lines = [];
    this.pendingTranslations = null;
    this.activeIndex = -1;
    this.targetScrollTop = 0;
    this.isUserScrolling = false;
    if (this.onScrollDrift) this.onScrollDrift(true, 'down');

    const isAlreadyLoading = this.container &&
      this.container.innerHTML &&
      this.container.innerHTML.includes('lyrics-loading-state');

    if (!isAlreadyLoading && this.container) {
      this.container.scrollTop = 0;
      this.container.innerHTML = `
        <div class="lyrics-idle-message lyrics-loading-state">
          <div class="idle-pulse-ring"></div>
          <span>Loading lyrics...</span>
        </div>`;
      if (this.container.classList) {
        this.container.classList.remove('lyrics-loaded-enter', 'lyrics-track-switching', 'lyrics-loading-enter', 'lyrics-fade-exit');
        void this.container.offsetWidth;
        this.container.classList.add('lyrics-loading-enter');
      }
    }

    if (timeoutMs > 0) {
      this.loadingWatchdogTimeout = setTimeout(() => {
        if (this.lines.length === 0 && this.container) {
          const isAlreadyUnavailable = this.container.innerHTML &&
            this.container.innerHTML.includes('Lyrics unavailable for this track') &&
            !this.container.innerHTML.includes('lyrics-loading-state');
          if (!isAlreadyUnavailable) {
            this.container.innerHTML = `
              <div class="lyrics-idle-message">
                <div class="idle-pulse-ring"></div>
                <span>Lyrics unavailable for this track</span>
              </div>`;
            if (this.container.classList) {
              this.container.classList.remove('lyrics-loaded-enter', 'lyrics-track-switching', 'lyrics-loading-enter', 'lyrics-fade-exit');
              void this.container.offsetWidth;
              this.container.classList.add('lyrics-loading-enter');
            }
          }
        }
        if (this.onLoadingTimeout) {
          this.onLoadingTimeout();
        }
        this.loadingWatchdogTimeout = null;
      }, timeoutMs);
    }
  }

  hasRomaji() {
    return Array.isArray(this.lines) && this.lines.some(l => Boolean(l.romaji && l.romaji.trim()));
  }

  hasTranslation() {
    return Array.isArray(this.lines) && this.lines.some(l => Boolean(l.translation && l.translation.trim()));
  }

  loadLyrics(enrichedData, options = {}) {
    if (this.loadingWatchdogTimeout) {
      clearTimeout(this.loadingWatchdogTimeout);
      this.loadingWatchdogTimeout = null;
    }

    const newLines = (enrichedData && enrichedData.lines) || [];

    // If pending translations arrived before loadLyrics ran, apply them immediately
    if (this.pendingTranslations && Array.isArray(this.pendingTranslations.lines)) {
      this.pendingTranslations.lines.forEach((t, idx) => {
        if (newLines[idx] && t.translation && !newLines[idx].translation) {
          newLines[idx].translation = t.translation;
        }
      });
      this.pendingTranslations = null;
    }

    if (newLines.length === 0) {
      this.lines = [];
      this.activeIndex = -1;
      this.targetScrollTop = 0;
      this.isUserScrolling = false;
      if (this.onScrollDrift) this.onScrollDrift(true, 'down');

      const is503 = enrichedData && enrichedData.errorStatus === 503;
      const expectedText = is503 ? 'Service temporarily unavailable (503)' : 'Lyrics unavailable for this track';

      const isAlreadyMatching = this.container &&
        this.container.innerHTML &&
        this.container.innerHTML.includes(expectedText) &&
        !this.container.innerHTML.includes('lyrics-loading-state');

      if (isAlreadyMatching) {
        return;
      }

      if (this.container) {
        this.container.scrollTop = 0;
        if (is503) {
          this.container.innerHTML = `
            <div class="lyrics-idle-message lyrics-error-503" title="Click to retry">
              <div class="idle-error-icon">
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M1 1l22 22"></path>
                  <path d="M16.72 11.06A10.94 10.94 0 0 1 19 12.55"></path>
                  <path d="M5 12.55a10.94 10.94 0 0 1 5.17-2.39"></path>
                  <path d="M10.71 5.05A16 16 0 0 1 22.58 9"></path>
                  <path d="M1.42 9a15.91 15.91 0 0 1 4.7-2.88"></path>
                  <path d="M8.53 16.11a6 6 0 0 1 6.95 0"></path>
                  <line x1="12" y1="20" x2="12.01" y2="20"></line>
                </svg>
              </div>
              <div class="lyrics-error-title">Service temporarily unavailable (503)</div>
              <div class="lyrics-error-subtitle">Lyrics provider is offline • Click to retry</div>
            </div>`;
        } else {
          this.container.innerHTML = `
            <div class="lyrics-idle-message">
              <div class="idle-pulse-ring"></div>
              <span>Lyrics unavailable for this track</span>
            </div>`;
        }
        if (this.container.classList) {
          this.container.classList.remove('lyrics-loaded-enter', 'lyrics-track-switching', 'lyrics-loading-enter', 'lyrics-fade-exit');
          void this.container.offsetWidth;
          this.container.classList.add('lyrics-loading-enter');
        }
      }
      return;
    }

    this.container.innerHTML = '';
    this.lines = newLines;
    this.activeIndex = -1;
    this.targetScrollTop = 0;
    this.isUserScrolling = false;
    if (this.onScrollDrift) this.onScrollDrift(true, 'down');
    if (this.container) this.container.scrollTop = 0;

    const fragment = document.createDocumentFragment();
    this.lines.forEach((line, idx) => {
      line.baseTimeMs = (typeof line.baseTimeMs === 'number') ? line.baseTimeMs : (line.timeMs || 0);
      const lineOffset = (this.lineOffsets && typeof this.lineOffsets[idx] === 'number') ? this.lineOffsets[idx] : 0;
      line.timeMs = Math.max(0, line.baseTimeMs + lineOffset);

      const lineDiv = document.createElement('div');
      lineDiv.className = 'lyric-line';
      lineDiv.dataset.index = idx;
      lineDiv.dataset.timeMs = line.timeMs;

      // If line is an instrumental break or interlude
      if (line.isBreak) {
        lineDiv.classList.add('lyric-break');
        const dotsDiv = document.createElement('div');
        dotsDiv.className = 'lyric-break-dots';
        dotsDiv.innerHTML = '<span></span><span></span><span></span>';
        if (dotsDiv.setAttribute) {
          dotsDiv.setAttribute('aria-label', 'Instrumental break');
        }
        lineDiv.appendChild(dotsDiv);
        fragment.appendChild(lineDiv);
        return;
      }

      // Per-line timing offset control (visible on hover or when non-zero)
      if (typeof document !== 'undefined' && lineDiv.appendChild) {
        const pill = document.createElement('div');
        pill.className = `line-offset-pill${lineOffset !== 0 ? ' has-offset' : ''}`;
        const minusBtn = document.createElement('button');
        minusBtn.type = 'button';
        minusBtn.className = 'line-offset-btn';
        minusBtn.textContent = '−';
        minusBtn.title = 'Delay this line 0.1s';
        const valSpan = document.createElement('span');
        valSpan.className = 'line-offset-value';
        valSpan.textContent = this.formatOffsetLabel(lineOffset);
        valSpan.title = 'Reset line offset';
        const plusBtn = document.createElement('button');
        plusBtn.type = 'button';
        plusBtn.className = 'line-offset-btn';
        plusBtn.textContent = '+';
        plusBtn.title = 'Advance this line 0.1s';

        const applyDelta = (delta) => {
          // Pause auto-scroll while user is actively nudging this line's offset
          this.isUserScrolling = true;
          clearTimeout(this.scrollTimeout);
          this.scrollTimeout = setTimeout(() => {
            this.isUserScrolling = false;
            this.notifyScrollDrift();
            if (this.activeIndex >= 0) {
              this.scrollToIndex(this.activeIndex, false);
            } else {
              this.targetScrollTop = 0;
            }
          }, 2500);

          const current = (this.lineOffsets && typeof this.lineOffsets[idx] === 'number') ? this.lineOffsets[idx] : 0;
          const updated = this.setLineOffset(idx, current + delta, true);
          this.notifyScrollDrift();
          if (typeof this.onLineOffsetChange === 'function') {
            this.onLineOffsetChange(idx, updated);
          }
        };

        if (minusBtn.addEventListener) {
          minusBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            applyDelta(-100);
          });
        }
        if (plusBtn.addEventListener) {
          plusBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            applyDelta(100);
          });
        }
        if (valSpan.addEventListener) {
          valSpan.addEventListener('click', (e) => {
            e.stopPropagation();
            const current = (this.lineOffsets && typeof this.lineOffsets[idx] === 'number') ? this.lineOffsets[idx] : 0;
            if (current !== 0) {
              applyDelta(-current);
            }
          });
        }

        pill.appendChild(minusBtn);
        pill.appendChild(valSpan);
        pill.appendChild(plusBtn);
        lineDiv.appendChild(pill);
      }

      // 1. Dominant Original Lyric
      const origText = line.original || line.text || '';
      const origDiv = document.createElement('div');
      origDiv.className = 'lyric-original';
      origDiv.textContent = origText;
      lineDiv.appendChild(origDiv);

      // 2. Romaji / Pronunciation Sub-text
      if (line.romaji && !isSubtextDuplicate(line.romaji, origText)) {
        const romajiDiv = document.createElement('div');
        romajiDiv.className = 'lyric-sub-romaji';
        romajiDiv.textContent = line.romaji;
        lineDiv.appendChild(romajiDiv);
      }

      // 3. Translation Sub-text
      const transDiv = document.createElement('div');
      transDiv.className = 'lyric-sub-translation';
      const showTrans = Boolean(line.translation && !isSubtextDuplicate(line.translation, origText));
      transDiv.textContent = showTrans ? line.translation : '';
      if (!showTrans) transDiv.style.display = 'none';
      lineDiv.appendChild(transDiv);

      fragment.appendChild(lineDiv);
    });

    // Provider attribution note at the end of lyrics
    const provider = enrichedData && enrichedData.provider;
    const providerName = (provider && provider.name) || 'LRCLIB';
    const providerUrl = (provider && provider.url) || 'https://lrclib.net';

    const displayUrl = providerUrl.replace(/^https?:\/\//, '');
    const footer = document.createElement('div');
    footer.className = 'lyrics-provider-footer';
    footer.innerHTML = `<span>Provided by: ${providerName}<br>[<a class="provider-link" href="#" data-url="${providerUrl}" title="${providerUrl}">${displayUrl}</a>]</span>`;
    
    const link = footer.querySelector('.provider-link');



    if (link) {
      link.addEventListener('click', (e) => {
        e.preventDefault();
        if (window.lyricsFloatAPI && window.lyricsFloatAPI.openExternal) {
          window.lyricsFloatAPI.openExternal(providerUrl);
        }
      });
    }
    fragment.appendChild(footer);

    this.container.appendChild(fragment);

    if (this.container && this.container.classList) {
      this.container.classList.remove('lyrics-loading-enter', 'lyrics-track-switching', 'lyrics-loaded-enter', 'lyrics-fade-exit', 'lyrics-seamless-enter');
      void this.container.offsetWidth;
      if (options.isSeamless || options.isContinuous) {
        this.container.classList.add('lyrics-seamless-enter');
      } else {
        this.container.classList.add('lyrics-loaded-enter');
      }
    }

    // If opening mid-song, immediately jump to current line
    if (this.lines.length > 0 && this.lastPositionMs > 0) {
      let currentMs = this.lastPositionMs;
      if (this.isPlaying) {
        currentMs += (Date.now() - this.lastStateTime);
      }
      this.syncPosition(currentMs);
      if (this.activeIndex >= 0) {
        this.scrollToIndex(this.activeIndex, true);
      }
    } else {
      this.scrollToIndex(0, true);
    }
  }

  updateTranslations(translationPayload) {
    if (!translationPayload || !Array.isArray(translationPayload.lines)) return;

    this.pendingTranslations = translationPayload;

    translationPayload.lines.forEach((t, idx) => {
      const origText = (this.lines[idx] && (this.lines[idx].original || this.lines[idx].text)) || '';
      const isDuplicate = isSubtextDuplicate(t.translation, origText);
      const finalTrans = isDuplicate ? '' : (t.translation || '');

      if (this.lines[idx]) {
        this.lines[idx].translation = finalTrans;
      }
      const lineElem = this.container.querySelector(`.lyric-line[data-index="${idx}"]`);
      if (lineElem) {
        let transDiv = lineElem.querySelector('.lyric-sub-translation');
        if (transDiv) {
          if (finalTrans) {
            transDiv.textContent = finalTrans;
            transDiv.style.display = '';
          } else {
            transDiv.style.display = 'none';
          }
        }
      }
    });

    // Re-align camera to current active line because content heights expanded
    if (this.activeIndex >= 0 && !this.isUserScrolling) {
      this.scrollToIndex(this.activeIndex, false);
    }
  }


  updatePlaybackState(state) {
    if (state && state.durationMs > 0) {
      this.durationMs = state.durationMs;
    }
    const now = Date.now();
    const newPos = state.positionMs || 0;
    const wasPlaying = this.isPlaying;
    this.isPlaying = Boolean(state.isPlaying);

    // Reset credits trigger if scrubbed or jumped backwards away from end
    if (this.durationMs > 0 && newPos < this.durationMs - 2500) {
      this.hasScrolledToCredits = false;
    }

    if (state && state.isSeek) {
      this.lastPositionMs = newPos;
      this.lastStateTime = now;
      this.hasScrolledToCredits = false;
      return;
    }

    if (!wasPlaying && this.isPlaying) {
      // Resumed
      this.lastPositionMs = newPos;
      this.lastStateTime = now;
      return;
    }

    if (wasPlaying && !this.isPlaying) {
      // Paused
      const elapsed = now - this.lastStateTime;
      this.lastPositionMs = this.lastPositionMs + elapsed;
      this.lastStateTime = now;
      return;
    }

    if (this.isPlaying) {
      const estimatedCurrent = this.lastPositionMs + (now - this.lastStateTime);
      const delta = newPos - estimatedCurrent;

      // If user jumped (seeked/scrubbed by more than 1.5 seconds)
      if (Math.abs(delta) >= 1500) {
        this.lastPositionMs = newPos;
        this.lastStateTime = now;
      } else {
        // Minor continuous clock drift correction: apply exponential smoothing
        this.lastPositionMs = estimatedCurrent + delta * 0.2;
        this.lastStateTime = now;
      }
    } else {
      this.lastPositionMs = newPos;
      this.lastStateTime = now;
    }
  }

  startInterpolationLoop() {
    if (typeof requestAnimationFrame === 'undefined') return;
    const loop = () => {
      if (!this.isScrubbing) {
        let currentMs = this.lastPositionMs;
        if (this.isPlaying) {
          currentMs += (Date.now() - this.lastStateTime);
        }
        if (this.onTimeUpdate) {
          this.onTimeUpdate(currentMs);
        }
        if (this.lines.length > 0) {
          this.syncPosition(currentMs + this.offsetMs);
        }
        this.smoothScrollStep();
      }
      this.animationFrameId = requestAnimationFrame(loop);
    };
    this.animationFrameId = requestAnimationFrame(loop);
  }

  smoothScrollStep() {
    if (this.isUserScrolling || this.isScrubbing || !this.container) return;
    const current = this.container.scrollTop;
    const diff = this.targetScrollTop - current;
    if (Math.abs(diff) > 0.4) {
      this.container.scrollTop = current + (diff * 0.09);
    } else if (Math.abs(diff) > 0) {
      this.container.scrollTop = this.targetScrollTop;
    }
  }

  formatOffsetLabel(offsetMs) {
    const sec = (offsetMs || 0) / 1000;
    const sign = sec > 0 ? '+' : '';
    return `${sign}${sec.toFixed(1)}s`;
  }

  setLineOffsets(offsetMap, forceSync = true) {
    this.lineOffsets = (offsetMap && typeof offsetMap === 'object') ? { ...offsetMap } : {};
    if (Array.isArray(this.lines)) {
      this.lines.forEach((line, idx) => {
        if (!line) return;
        const base = (typeof line.baseTimeMs === 'number') ? line.baseTimeMs : (line.timeMs || 0);
        line.baseTimeMs = base;
        const off = (typeof this.lineOffsets[idx] === 'number') ? this.lineOffsets[idx] : 0;
        line.timeMs = Math.max(0, base + off);
        this.updateLineOffsetDom(idx, off, line.timeMs);
      });
    }
    if (forceSync) {
      this.forceSyncOnce = true;
      if (this.lines.length > 0 && !this.isScrubbing) {
        let currentMs = this.lastPositionMs;
        if (this.isPlaying) {
          currentMs += (Date.now() - this.lastStateTime);
        }
        this.syncPosition(currentMs + this.offsetMs);
      }
    }
  }

  setLineOffset(index, offsetMs, forceSync = true) {
    const idx = Number(index);
    if (!Number.isInteger(idx) || idx < 0 || idx >= this.lines.length) return 0;
    const line = this.lines[idx];
    const base = (typeof line.baseTimeMs === 'number') ? line.baseTimeMs : (line.timeMs || 0);
    line.baseTimeMs = base;

    const parsed = Number(offsetMs);
    let targetOffset = Number.isFinite(parsed)
      ? Math.max(-5000, Math.min(5000, Math.round(parsed / 100) * 100))
      : 0;

    // Prevent collisions with neighboring lines (keep at least a 100ms gap)
    const minTimeMs = idx > 0 ? (this.lines[idx - 1].timeMs || 0) + 100 : 0;
    const maxTimeMs = idx < this.lines.length - 1 ? (this.lines[idx + 1].timeMs || 0) - 100 : Infinity;
    let effectiveTimeMs = Math.max(0, base + targetOffset);
    if (minTimeMs <= maxTimeMs) {
      effectiveTimeMs = Math.max(minTimeMs, Math.min(maxTimeMs, effectiveTimeMs));
      targetOffset = Math.round((effectiveTimeMs - base) / 100) * 100;
      effectiveTimeMs = Math.max(0, base + targetOffset);
    }

    if (targetOffset === 0) {
      delete this.lineOffsets[idx];
    } else {
      this.lineOffsets[idx] = targetOffset;
    }

    line.timeMs = effectiveTimeMs;
    this.updateLineOffsetDom(idx, targetOffset, line.timeMs);

    if (forceSync && !this.isScrubbing) {
      this.forceSyncOnce = true;
      let currentMs = this.lastPositionMs;
      if (this.isPlaying) {
        currentMs += (Date.now() - this.lastStateTime);
      }
      this.syncPosition(currentMs + this.offsetMs);
    }
    return targetOffset;
  }

  updateLineOffsetDom(idx, offsetMs, effectiveTimeMs) {
    if (!this.container || !this.container.querySelector) return;
    const lineDiv = this.container.querySelector(`.lyric-line[data-index="${idx}"]`);
    if (!lineDiv) return;
    if (lineDiv.dataset) {
      lineDiv.dataset.timeMs = effectiveTimeMs;
    }
    const pill = lineDiv.querySelector ? lineDiv.querySelector('.line-offset-pill') : null;
    if (pill) {
      if (pill.classList && pill.classList.toggle) {
        pill.classList.toggle('has-offset', offsetMs !== 0);
      }
      const val = pill.querySelector ? pill.querySelector('.line-offset-value') : null;
      if (val) val.textContent = this.formatOffsetLabel(offsetMs);
    }
  }

  setOffsetMs(offsetMs, forceSync = true) {
    const parsed = Number(offsetMs);
    const clamped = Number.isFinite(parsed)
      ? Math.max(-5000, Math.min(5000, Math.round(parsed / 100) * 100))
      : 0;
    this.offsetMs = clamped;
    if (forceSync) {
      this.forceSyncOnce = true;
      if (this.lines.length > 0 && !this.isScrubbing) {
        let currentMs = this.lastPositionMs;
        if (this.isPlaying) {
          currentMs += (Date.now() - this.lastStateTime);
        }
        this.syncPosition(currentMs + this.offsetMs);
      }
    }
    return this.offsetMs;
  }

  getCurrentEstimatedMs() {
    let currentMs = this.lastPositionMs || 0;
    if (this.isPlaying) {
      currentMs += (Date.now() - this.lastStateTime);
    }
    return currentMs;
  }

  getActiveLineData() {
    if (this.activeIndex < 0 || this.activeIndex >= this.lines.length) {
      return null;
    }
    const currentLine = this.lines[this.activeIndex];
    const currentLineTimeMs = typeof currentLine.timeMs === 'number' ? currentLine.timeMs : 0;
    let nextTimeMs = null;
    for (let i = this.activeIndex + 1; i < this.lines.length; i++) {
      const candidate = this.lines[i];
      if (candidate && typeof candidate.timeMs === 'number' && candidate.timeMs > currentLineTimeMs) {
        nextTimeMs = candidate.timeMs;
        break;
      }
    }
    if (nextTimeMs === null && this.durationMs > currentLineTimeMs) {
      nextTimeMs = this.durationMs;
    }

    const currentAdjustedMs = this.getCurrentEstimatedMs() + (this.offsetMs || 0);
    const durationMs = nextTimeMs !== null ? Math.max(0, nextTimeMs - currentLineTimeMs) : null;
    const remainingMs = nextTimeMs !== null ? Math.max(0, nextTimeMs - currentAdjustedMs) : null;

    return {
      index: this.activeIndex,
      line: currentLine,
      durationMs,
      remainingMs
    };
  }

  notifyActiveLineChange() {
    if (typeof this.onActiveLineChange === 'function') {
      this.onActiveLineChange(this.getActiveLineData());
    }
  }

  scrubTo(targetMs) {
    this.isScrubbing = true;
    this.isUserScrolling = false;
    this.hasScrolledToCredits = false;
    this.lastPositionMs = targetMs;
    this.lastStateTime = Date.now();

    if (this.lines.length === 0) return;

    const adjustedTargetMs = targetMs + this.offsetMs;
    let targetIndex = -1;
    let bestTimeMs = -1;
    for (let i = 0; i < this.lines.length; i++) {
      const t = this.lines[i].timeMs;
      if (adjustedTargetMs >= t && t >= bestTimeMs) {
        bestTimeMs = t;
        targetIndex = i;
      }
    }

    if (targetIndex !== this.activeIndex) {
      const prev = this.container.querySelector('.lyric-line.active');
      if (prev) prev.classList.remove('active');
      this.activeIndex = targetIndex;
      if (targetIndex >= 0) {
        const current = this.container.querySelector(`.lyric-line[data-index="${targetIndex}"]`);
        if (current) {
          current.classList.add('active');
          // While scrubbing, scroll immediately and directly to follow mouse with zero lag/jitter
          this.scrollToElement(current, true);
        }
      } else {
        this.targetScrollTop = 0;
        if (this.container) {
          this.container.scrollTop = 0;
        }
      }
      this.notifyActiveLineChange();
      if (this.onScrollDrift) this.onScrollDrift(true, 'down');
    }

    const isSongNearEnd = this.durationMs > 0 && 
      (this.durationMs - targetMs) <= 2000 && 
      (this.durationMs - targetMs) >= 0;
    const isPastLastLine = this.lines.length > 0 && 
      targetMs >= this.lines[this.lines.length - 1].timeMs;

    if (isSongNearEnd && isPastLastLine) {
      this.hasScrolledToCredits = true;
      this.scrollToCredits(true);
    }
  }

  syncPosition(currentMs) {
    if (this.isScrubbing || this.lines.length === 0) return;

    // Find the current active line based on timestamp (scan all lines to support per-line offsets)
    let targetIndex = -1;
    let bestTimeMs = -1;
    for (let i = 0; i < this.lines.length; i++) {
      const t = this.lines[i].timeMs;
      if (currentMs >= t && t >= bestTimeMs) {
        bestTimeMs = t;
        targetIndex = i;
      }
    }

    // Anti-flapping hysteresis:
    // If targetIndex is behind activeIndex, only regress if currentMs is well before the current line's timestamp
    // (bypassed once right after a manual timing offset adjustment).
    const skipHysteresis = this.forceSyncOnce;
    this.forceSyncOnce = false;
    if (!skipHysteresis && this.activeIndex >= 0 && this.activeIndex < this.lines.length && targetIndex < this.activeIndex) {
      const activeLineTime = this.lines[this.activeIndex].timeMs;
      if (currentMs >= activeLineTime - 1200) {
        // Retain current line, do not flap backwards
        return;
      }
    }

    if (targetIndex !== this.activeIndex) {
      if (this.isUserScrolling) {
        this.activeIndex = targetIndex;
        const prev = this.container.querySelector('.lyric-line.active');
        if (prev) prev.classList.remove('active');
        if (targetIndex >= 0) {
          const current = this.container.querySelector(`.lyric-line[data-index="${targetIndex}"]`);
          if (current) current.classList.add('active');
        }
        this.notifyActiveLineChange();
        this.notifyScrollDrift();
        return;
      }
      this.setActiveIndex(targetIndex);
    }

    // End-of-song credits transition:
    // Smoothly glide down to credits ONLY within 1.5 - 2 seconds before the audio ends,
    // and after the final lyric line has already started/passed.
    const isSongNearEnd = this.durationMs > 0 && 
      (this.durationMs - currentMs) <= 2000 && 
      (this.durationMs - currentMs) >= -2000;
    const isPastLastLine = this.lines.length > 0 && 
      currentMs >= this.lines[this.lines.length - 1].timeMs;

    if (isSongNearEnd && isPastLastLine && !this.isUserScrolling && !this.hasScrolledToCredits) {
      this.hasScrolledToCredits = true;
      this.scrollToCredits(false);
    }
  }

  setActiveIndex(index) {
    if (index === this.activeIndex) return;

    const prev = this.container.querySelector('.lyric-line.active');
    if (prev) prev.classList.remove('active');

    this.activeIndex = index;
    if (index >= 0) {
      const current = this.container.querySelector(`.lyric-line[data-index="${index}"]`);
      if (current) {
        current.classList.add('active');
        this.scrollToElement(current);
      }
    } else {
      this.targetScrollTop = 0;
    }
    this.notifyActiveLineChange();
  }

  scrollToIndex(index, immediate = false) {
    const target = this.container.querySelector(`.lyric-line[data-index="${index}"]`);
    if (target) this.scrollToElement(target, immediate);
  }

  scrollToCredits(immediate = false) {
    if (!this.container) return;
    const footer = this.container.querySelector('.lyrics-provider-footer');
    if (!footer) return;
    const containerHeight = this.container.clientHeight;
    const footerTop = this.getElementScrollTop(footer);
    const footerHeight = footer.clientHeight;
    const maxScroll = Math.max(0, this.container.scrollHeight - containerHeight);
    this.targetScrollTop = Math.min(maxScroll, Math.max(0, footerTop + footerHeight - containerHeight + 24));
    if (immediate) {
      this.container.scrollTop = this.targetScrollTop;
    }
  }

  scrollToElement(elem, immediate = false) {
    if (!elem || !this.container) return;
    const containerHeight = this.container.clientHeight;
    const elemTop = this.getElementScrollTop(elem);
    const elemHeight = elem.clientHeight;

    const maxScroll = Math.max(0, this.container.scrollHeight - containerHeight);
    this.targetScrollTop = Math.min(maxScroll, Math.max(0, elemTop - (containerHeight * 0.42) + (elemHeight / 2)));

    if (immediate) {
      this.container.scrollTop = this.targetScrollTop;
    }
  }

  destroy() {
    if (this.loadingWatchdogTimeout) {
      clearTimeout(this.loadingWatchdogTimeout);
      this.loadingWatchdogTimeout = null;
    }
    if (this.scrollTimeout) {
      clearTimeout(this.scrollTimeout);
      this.scrollTimeout = null;
    }
    if (this.animationFrameId) {
      if (typeof cancelAnimationFrame !== 'undefined') {
        cancelAnimationFrame(this.animationFrameId);
      }
      this.animationFrameId = null;
    }
  }
}

if (typeof module !== 'undefined') module.exports = { LyricsSyncEngine, isSubtextDuplicate };
