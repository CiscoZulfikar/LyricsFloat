/**
 * LyricsFloat - Main Application Orchestrator
 * Coordinates UI controllers, lyrics sync engine, IPC events, and native Spotify media state.
 */

document.addEventListener('DOMContentLoaded', async () => {
  const lyricsContainer = document.getElementById('lyrics-stream');
  const albumAmbientBackdrop = document.getElementById('album-ambient-backdrop');
  const trackCoverImg = document.getElementById('track-cover-img');
  const trackCoverFallback = document.getElementById('track-cover-fallback');
  const btnRomaji = document.getElementById('btn-toggle-romaji');
  const btnTranslation = document.getElementById('btn-toggle-translation');
  const btnToggleCompact = document.getElementById('btn-toggle-compact');
  const dynamicIslandBar = document.getElementById('dynamic-island-bar');
  const islandCoverWrap = dynamicIslandBar ? dynamicIslandBar.querySelector('.island-cover-wrap') : null;
  const islandCoverImg = document.getElementById('island-cover-img');
  const islandCoverFallback = document.getElementById('island-cover-fallback');
  const islandLyricPrimary = document.getElementById('island-lyric-primary');
  const islandStatusRing = document.getElementById('island-status-ring');
  const islandLyricRomaji = document.getElementById('island-lyric-romaji');
  const islandLyricSub = document.getElementById('island-lyric-sub');
  const btnIslandPlayPause = document.getElementById('btn-island-play-pause');
  const islandIconPlay = document.getElementById('island-icon-play');
  const islandIconPause = document.getElementById('island-icon-pause');
  const btnIslandExpand = document.getElementById('btn-island-expand');
  const btnIslandClose = document.getElementById('btn-island-close');
  const islandProgressWrap = document.getElementById('island-progress-wrap');
  const islandProgFill = document.getElementById('island-prog-fill');
  const islandSquigglyFill = document.getElementById('island-squiggly-fill');
  const islandTimeEl = document.getElementById('island-time');
  const syncOffsetControl = document.getElementById('sync-offset-control');
  const syncOffsetSongEl = document.getElementById('sync-offset-song');
  const btnOffsetMinus = document.getElementById('btn-offset-minus');
  const btnOffsetPlus = document.getElementById('btn-offset-plus');
  const offsetValueEl = document.getElementById('offset-value');
  const btnHeaderMenu = document.getElementById('btn-header-menu');
  const headerMenuPopover = document.getElementById('header-menu-popover');
  const mediaSourceCurrent = document.getElementById('media-source-current');
  const mediaSourceMenu = document.getElementById('media-source-menu');

  let trackOffsetsMap = {};
  let trackLineOffsetsMap = {};
  let currentOffsetMs = 0;
  let preferredMediaAppId = null;
  let isCompactMode = false;
  let isHoveringIslandCover = false;
  let lastIslandLineKey = '';
  let islandSwapTimer = null;
  let islandStatusMode = 'idle'; // 'idle' | 'loading' | 'unavailable' | 'error-503' | 'ready'

  // 1. Initialize Sub-Controllers
  const translationPill = new TranslationPillController();
  const marquee = new MarqueeManager();

  let playbackController = null;
  let isIslandScrubbing = false;
  const syncEngine = new LyricsSyncEngine(lyricsContainer, (currentMs) => {
    if (isIslandScrubbing || (playbackController && playbackController.isScrubbing)) return;
    if (playbackController) {
      if (playbackController.timeCurrent) {
        playbackController.timeCurrent.textContent = playbackController.formatTime(currentMs);
      }
      if (playbackController.currentDurationMs > 0) {
        const pct = Math.min(100, Math.max(0, (currentMs / playbackController.currentDurationMs) * 100));
        playbackController.setProgressPercent(pct);
        if (islandProgFill) islandProgFill.style.width = `${pct}%`;
        if (islandSquigglyFill) islandSquigglyFill.style.width = `${pct}%`;
        if (islandTimeEl) {
          islandTimeEl.textContent = `${playbackController.formatTime(currentMs)}/${playbackController.formatTime(playbackController.currentDurationMs)}`;
        }
      }
    }
  });

  playbackController = new PlaybackController({ syncEngine });

  const settingsController = new SettingsController({
    syncEngine,
    lyricsContainer,
    btnRomaji,
    btnTranslation,
    albumAmbientBackdrop,
    translationPill: translationPill.translationPill
  });

  settingsController.onTargetLangChange = (targetLang) => {
    translationPill.setLoading(true, targetLang);
  };

  settingsController.onScrubberStyleChange = (style) => {
    if (playbackController && typeof playbackController.setRealtimeEnabled === 'function') {
      playbackController.setRealtimeEnabled(style === 'visualizer');
    }
  };

  settingsController.onOpen = () => {
    if (artworkModal && !artworkModal.classList.contains('hidden')) {
      closeArtworkModal();
    }
  };

  const trackCoverWrapper = document.getElementById('track-cover-wrapper');
  const artworkModal = document.getElementById('artwork-modal');
  const artworkModalImg = document.getElementById('artwork-modal-img');
  const artworkModalAlbum = document.getElementById('artwork-modal-album');
  const artworkModalTrack = document.getElementById('artwork-modal-track');
  const artworkModalBadgeExplicit = document.getElementById('artwork-modal-badge-explicit');
  const artworkModalAlbumBadgeExplicit = document.getElementById('artwork-modal-album-badge-explicit');
  const artworkModalTitle = document.getElementById('artwork-modal-title');
  const artworkModalDivider = document.getElementById('artwork-modal-divider');
  const artworkModalArtist = document.getElementById('artwork-modal-artist');
  const artworkModalMeta = document.getElementById('artwork-modal-meta');
  const btnCloseArtwork = document.getElementById('btn-close-artwork');
  let artworkCloseTimeout = null;
  let artworkPeekTimeout = null;

  let currentCoverUrl = null;
  let currentTitle = '';
  let currentArtist = '';
  let currentAlbum = '';
  let loadedAlbum = '';
  let artworkAwaitingTrackKey = '';

  const loadArtworkImage = createArtworkLoader((url) => {
    currentCoverUrl = url;
    if (trackCoverImg) {
      trackCoverImg.onload = () => {
        trackCoverImg.style.display = 'block';
        if (trackCoverFallback) trackCoverFallback.style.display = 'none';
        if (trackCoverWrapper) {
          trackCoverWrapper.classList.add('has-cover');
          trackCoverWrapper.title = 'Click to view artwork';
        }
      };
      trackCoverImg.onerror = () => {
        trackCoverImg.style.display = 'none';
        if (trackCoverFallback) trackCoverFallback.style.display = 'flex';
        if (trackCoverWrapper) {
          trackCoverWrapper.classList.remove('has-cover');
          trackCoverWrapper.title = '';
        }
      };
      trackCoverImg.src = url;
      trackCoverImg.style.display = 'block';
      if (trackCoverFallback) trackCoverFallback.style.display = 'none';
      if (trackCoverWrapper) {
        trackCoverWrapper.classList.add('has-cover');
        trackCoverWrapper.title = 'Click to view artwork';
      }
    }
    if (albumAmbientBackdrop) {
      albumAmbientBackdrop.style.backgroundImage = `url("${url}")`;
    }
    if (islandCoverImg) {
      islandCoverImg.src = url;
      islandCoverImg.style.display = 'block';
      if (islandCoverFallback) islandCoverFallback.style.display = 'none';
    }
    if (artworkModal && !artworkModal.classList.contains('hidden') && artworkModalImg) {
      artworkModalImg.src = url;
      updateArtworkModalInfo();
    }
  });

  function setArtworkLoadingBlur(shouldBlur) {
    if (shouldBlur) {
      if (trackCoverWrapper) trackCoverWrapper.classList.add('artwork-loading-blur');
      if (trackCoverImg) trackCoverImg.classList.add('artwork-loading-blur');
      if (albumAmbientBackdrop) albumAmbientBackdrop.classList.add('artwork-loading-blur');
      if (artworkModalImg) artworkModalImg.classList.add('artwork-loading-blur');
    } else {
      if (trackCoverWrapper) trackCoverWrapper.classList.remove('artwork-loading-blur');
      if (trackCoverImg) trackCoverImg.classList.remove('artwork-loading-blur');
      if (albumAmbientBackdrop) albumAmbientBackdrop.classList.remove('artwork-loading-blur');
      if (artworkModalImg) artworkModalImg.classList.remove('artwork-loading-blur');
    }
  }

  function updateArtworkModalInfo() {
    const alb = (currentAlbum || '').trim();
    const title = (currentTitle || '').trim();
    const artist = (currentArtist || '').trim();

    if (!artworkModalAlbum || !artworkModalTrack) return;

    if (alb) {
      // Line 1: Album name stands out as the prominent headline
      artworkModalAlbum.textContent = alb;
      artworkModalAlbum.title = alb;
      if (artworkModalAlbumBadgeExplicit) {
        artworkModalAlbumBadgeExplicit.classList.add('hidden');
      }

      // Line 2: Explicit badge + Song Title • Artist
      if (artworkModalBadgeExplicit) {
        artworkModalBadgeExplicit.classList.toggle('hidden', !currentIsExplicit);
      }

      if (title && artist) {
        if (artworkModalTitle) {
          artworkModalTitle.textContent = title;
          artworkModalTitle.style.display = 'inline';
        }
        if (artworkModalDivider) artworkModalDivider.style.display = 'inline';
        if (artworkModalArtist) {
          artworkModalArtist.textContent = artist;
          artworkModalArtist.style.display = 'inline';
        }
        artworkModalTrack.title = `${title} • ${artist}`;
      } else {
        const sub = title || artist;
        if (artworkModalTitle) {
          artworkModalTitle.textContent = sub;
          artworkModalTitle.style.display = 'inline';
        }
        if (artworkModalDivider) artworkModalDivider.style.display = 'none';
        if (artworkModalArtist) {
          artworkModalArtist.textContent = '';
          artworkModalArtist.style.display = 'none';
        }
        artworkModalTrack.title = sub;
      }
      artworkModalTrack.style.display = 'inline-flex';
    } else {
      // Fallback when album is unknown: Title stands out on Line 1, Artist on Line 2
      artworkModalAlbum.textContent = title || 'Unknown Title';
      artworkModalAlbum.title = title || '';
      if (artworkModalAlbumBadgeExplicit) {
        artworkModalAlbumBadgeExplicit.classList.toggle('hidden', !currentIsExplicit);
      }
      if (artworkModalBadgeExplicit) {
        artworkModalBadgeExplicit.classList.add('hidden');
      }

      if (artist) {
        if (artworkModalTitle) {
          artworkModalTitle.textContent = artist;
          artworkModalTitle.style.display = 'inline';
        }
        if (artworkModalDivider) artworkModalDivider.style.display = 'none';
        if (artworkModalArtist) {
          artworkModalArtist.textContent = '';
          artworkModalArtist.style.display = 'none';
        }
        artworkModalTrack.title = artist;
        artworkModalTrack.style.display = 'inline-flex';
      } else {
        artworkModalTrack.style.display = 'none';
      }
    }

    if (marquee && marquee.refreshArtwork) {
      requestAnimationFrame(() => {
        marquee.refreshArtwork();
      });
    }
  }

  function openArtworkModal() {
    if (!currentCoverUrl || !artworkModal || !artworkModalImg) return;
    if (settingsController) {
      settingsController.closeSettings();
    }
    if (artworkCloseTimeout) {
      clearTimeout(artworkCloseTimeout);
      artworkCloseTimeout = null;
    }
    artworkModalImg.src = currentCoverUrl;
    updateArtworkModalInfo();
    artworkModal.classList.remove('hidden', 'closing');

    if (artworkPeekTimeout) {
      clearTimeout(artworkPeekTimeout);
      artworkPeekTimeout = null;
    }
    if (artworkModalMeta) {
      artworkModalMeta.classList.add('peek-hint');
      artworkPeekTimeout = setTimeout(() => {
        artworkModalMeta.classList.remove('peek-hint');
        artworkPeekTimeout = null;
      }, 1800);
    }

    requestAnimationFrame(() => {
      if (marquee && marquee.refreshArtwork) {
        marquee.refreshArtwork();
      }
    });
    setTimeout(() => {
      if (marquee && marquee.refreshArtwork) {
        marquee.refreshArtwork();
      }
    }, 100);
    setTimeout(() => {
      if (marquee && marquee.refreshArtwork) {
        marquee.refreshArtwork();
      }
    }, 280);
  }

  function closeArtworkModal() {
    if (!artworkModal || artworkModal.classList.contains('hidden') || artworkModal.classList.contains('closing')) return;
    artworkModal.classList.add('closing');

    if (artworkPeekTimeout) {
      clearTimeout(artworkPeekTimeout);
      artworkPeekTimeout = null;
    }
    if (artworkModalMeta) {
      artworkModalMeta.classList.remove('peek-hint');
    }

    if (marquee && marquee.resetArtwork) {
      marquee.resetArtwork();
    }

    if (artworkCloseTimeout) clearTimeout(artworkCloseTimeout);
    artworkCloseTimeout = setTimeout(() => {
      artworkModal.classList.add('hidden');
      artworkModal.classList.remove('closing');
      artworkCloseTimeout = null;
    }, 220);
  }

  // 2. Cover Art & Visual Ambient Tint
  function setCoverArt(url, trackKey = normalizeTrackKey(currentTitle, currentArtist)) {
    if (url) {
      if (trackKey && currentTrackKey && trackKey !== currentTrackKey) return Promise.resolve(false);
      return loadArtworkImage(url).then((loaded) => {
        if (loaded && artworkAwaitingTrackKey && artworkAwaitingTrackKey === trackKey) {
          requestAnimationFrame(() => {
            if (artworkAwaitingTrackKey === trackKey) {
              artworkAwaitingTrackKey = '';
              setArtworkLoadingBlur(false);
            }
          });
        }
        return loaded;
      });
    }

    loadArtworkImage.cancel();
    currentCoverUrl = null;
    if (!url) {
      if (trackCoverImg) trackCoverImg.style.display = 'none';
      if (trackCoverFallback) trackCoverFallback.style.display = 'flex';
      if (trackCoverWrapper) {
        trackCoverWrapper.classList.remove('has-cover');
        trackCoverWrapper.title = '';
      }
      if (albumAmbientBackdrop) {
        albumAmbientBackdrop.style.backgroundImage = 'none';
      }
      if (artworkModal && !artworkModal.classList.contains('hidden')) {
        closeArtworkModal();
      }
    }
    return Promise.resolve(false);
  }

  // Full-Size Artwork Modal Handlers (Dismissed by clicking backdrop, close button, or Escape key)
  if (trackCoverWrapper && artworkModal && artworkModalImg) {
    trackCoverWrapper.addEventListener('click', () => {
      if (trackCoverWrapper.classList.contains('artwork-loading-blur')) return;
      openArtworkModal();
    });

    artworkModal.addEventListener('click', (e) => {
      if (e.target === artworkModal) {
        closeArtworkModal();
      }
    });

    if (btnCloseArtwork) {
      btnCloseArtwork.addEventListener('click', (e) => {
        e.stopPropagation();
        closeArtworkModal();
      });
    }

    if (artworkModalMeta) {
      artworkModalMeta.addEventListener('mouseenter', () => {
        if (artworkPeekTimeout) {
          clearTimeout(artworkPeekTimeout);
          artworkPeekTimeout = null;
          artworkModalMeta.classList.remove('peek-hint');
        }
      });
    }

    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && artworkModal && !artworkModal.classList.contains('hidden')) {
        closeArtworkModal();
      }
    });

    const btnSettings = document.getElementById('btn-open-settings');
    if (btnSettings) {
      btnSettings.addEventListener('click', () => {
        if (artworkModal && !artworkModal.classList.contains('hidden')) {
          closeArtworkModal();
        }
      });
    }
  }

  function normalizeTrackKey(title, artist) {
    const t = (title || '').trim().normalize('NFC').toLowerCase();
    const a = (artist || '').trim().normalize('NFC').toLowerCase();
    const primaryArtist = a.split(/,|\s+(?:&|feat\.?|ft\.?)\s+/i)[0].trim();
    return `${t}___${primaryArtist}`;
  }

  let currentTrackKey = '';
  let loadedTrackKey = '';
  let pendingTrackKey = '';  // Track key we've already started loading (guards against double handleTrackSwitch)
  let lastEnrichedData = null;
  let isOnboardingActive = false;

  // State Transition Orchestration
  let isTransitioningOut = false;
  let pendingContentUpdate = null;
  let transitionOutTimer = null;
  let enterAnimationTimer = null;
  const EXIT_DURATION_MS = 180;
  const ENTER_DURATION_MS = 280;

  function triggerEntrance(enterClass) {
    if (!lyricsContainer || !lyricsContainer.classList) return;
    lyricsContainer.classList.remove('lyrics-loaded-enter', 'lyrics-loading-enter', 'lyrics-idle-enter', 'lyrics-fade-exit', 'lyrics-track-switching');
    void lyricsContainer.offsetWidth; // force reflow
    lyricsContainer.classList.add(enterClass);

    if (enterAnimationTimer) clearTimeout(enterAnimationTimer);
    enterAnimationTimer = setTimeout(() => {
      if (lyricsContainer && lyricsContainer.classList) {
        lyricsContainer.classList.remove(enterClass);
      }
      enterAnimationTimer = null;
    }, ENTER_DURATION_MS);
  }

  function executeContentTransition(updateFn, enterClass = 'lyrics-loaded-enter') {
    if (!lyricsContainer) {
      if (updateFn) updateFn();
      return;
    }

    const hasVisibleContent = Boolean(
      lyricsContainer.querySelector('.lyric-line') ||
      lyricsContainer.querySelector('.lyrics-idle-message') ||
      lyricsContainer.querySelector('.lyrics-loading-state')
    );

    // If an exit animation is already in flight, queue the newest content update
    if (isTransitioningOut) {
      pendingContentUpdate = { updateFn, enterClass };
      return;
    }

    if (!hasVisibleContent) {
      if (updateFn) updateFn();
      triggerEntrance(enterClass);
      return;
    }

    // Play smooth fade-out exit animation
    isTransitioningOut = true;
    pendingContentUpdate = { updateFn, enterClass };

    lyricsContainer.classList.remove('lyrics-loaded-enter', 'lyrics-loading-enter', 'lyrics-idle-enter');
    lyricsContainer.classList.add('lyrics-fade-exit');

    if (transitionOutTimer) clearTimeout(transitionOutTimer);
    transitionOutTimer = setTimeout(() => {
      isTransitioningOut = false;
      transitionOutTimer = null;

      lyricsContainer.classList.remove('lyrics-fade-exit', 'lyrics-track-switching');

      const target = pendingContentUpdate;
      pendingContentUpdate = null;

      if (target && target.updateFn) {
        target.updateFn();
        triggerEntrance(target.enterClass);
        updateToolbarCapabilities();
      }
    }, EXIT_DURATION_MS);
  }

  let lastKnownPlayback = {
    title: '',
    artist: '',
    album: '',
    trackNumber: 0,
    positionMs: 0,
    durationMs: 0,
    isPlaying: false
  };

  let deferredLoadingTimer = null;
  let pendingContinuousTransition = null;

  function handleTrackSwitch(newTitle, newArtist, nextTrackMeta = null) {
    const newTrackKey = normalizeTrackKey(newTitle, newArtist);
    if (newTrackKey && (newTrackKey === loadedTrackKey || newTrackKey === pendingTrackKey)) return;

    if (deferredLoadingTimer) {
      clearTimeout(deferredLoadingTimer);
      deferredLoadingTimer = null;
    }

    pendingTrackKey = newTrackKey;

    // Check if new track is from the same album as previous track
    const prevAlbum = (loadedAlbum || '').toLowerCase().trim();
    const nextAlbum = ((nextTrackMeta && nextTrackMeta.album) || '').toLowerCase().trim();
    const isSameAlbum = Boolean(prevAlbum && nextAlbum && prevAlbum === nextAlbum);

    if (newTitle) currentTitle = newTitle;
    if (newArtist) currentArtist = newArtist;
    if (nextTrackMeta && nextTrackMeta.album) currentAlbum = nextTrackMeta.album;

    if (!isSameAlbum) {
      artworkAwaitingTrackKey = newTrackKey;
      setArtworkLoadingBlur(true);
    } else {
      artworkAwaitingTrackKey = '';
      setArtworkLoadingBlur(false);
    }

    // Check if ContinuousSuites applies
    const nextTrackInfo = {
      title: newTitle,
      artist: newArtist,
      album: (nextTrackMeta && nextTrackMeta.album) || currentAlbum || '',
      trackNumber: (nextTrackMeta && nextTrackMeta.trackNumber) || 0,
      positionMs: (nextTrackMeta && nextTrackMeta.positionMs) || 0,
      durationMs: (nextTrackMeta && nextTrackMeta.durationMs) || 0
    };

    const suiteEngine = (typeof window !== 'undefined' && window.ContinuousSuites) || (typeof ContinuousSuites !== 'undefined' ? ContinuousSuites : null);

    const hasActiveLyrics = syncEngine && Array.isArray(syncEngine.lines) && syncEngine.lines.length > 0;
    const isContinuous = Boolean(hasActiveLyrics && suiteEngine && suiteEngine.isVerifiedContinuousSuite(lastKnownPlayback, nextTrackInfo));
    const isNaturalHandoff = Boolean(hasActiveLyrics && suiteEngine && suiteEngine.isNaturalAlbumHandoff(lastKnownPlayback, nextTrackInfo));
    const isSeamlessCandidate = isContinuous || isNaturalHandoff;

    if (isSeamlessCandidate) {
      // Seamless deferred loading: do NOT blank screen immediately.
      // Hold Track A's final line / break in place.
      pendingContinuousTransition = {
        isContinuous,
        isNaturalHandoff,
        prevTitle: lastKnownPlayback.title
      };

      // Set grace timer for 800ms
      deferredLoadingTimer = setTimeout(() => {
        const curKey = normalizeTrackKey(newTitle, newArtist);
        if (loadedTrackKey === curKey && syncEngine && Array.isArray(syncEngine.lines) && syncEngine.lines.length > 0) {
          pendingContinuousTransition = null;
          deferredLoadingTimer = null;
          return;
        }
        executeContentTransition(() => {
          if (!isOnboardingActive) {
          syncEngine.showLoading(newTitle, newArtist);
        }
        }, 'lyrics-loading-enter');
        pendingContinuousTransition = null;
        deferredLoadingTimer = null;
      }, 800);
    } else {
      // Manual skip / unrelated track / cold load: show loading immediately
      pendingContinuousTransition = null;
      executeContentTransition(() => {
        if (!isOnboardingActive) {
          syncEngine.showLoading(newTitle, newArtist);
        }
      }, 'lyrics-loading-enter');
    }

    translationPill.setLoading(false, '', true);
    setExplicitBadge(false);
  }

  if (playbackController) {
    playbackController.onTrackChangeRequested = (action) => {
      if (deferredLoadingTimer) {
        clearTimeout(deferredLoadingTimer);
        deferredLoadingTimer = null;
      }

      if (isOnboardingActive) {
        return;
      }
      pendingContinuousTransition = null;

      if (action === 'previous') {
        // Rewinding or restarting track: keep current lyrics intact and reset sync position to beginning.
        // If an actual track change occurs, MediaWatcher will detect it and transition cleanly.
        if (syncEngine && syncEngine.syncPosition) {
          syncEngine.syncPosition(0);
        }
        return;
      }
      // For other actions (e.g. next), MediaWatcher transitions cleanly upon detecting the new track
    };
  }

  function updateToolbarCapabilities() {
    if (!syncEngine) return;
    const hasRomaji = syncEngine.hasRomaji();
    const hasTrans = syncEngine.hasTranslation();
    const isTranslating = Boolean(lastEnrichedData && lastEnrichedData.isTranslating);

    if (btnRomaji) {
      btnRomaji.classList.toggle('disabled', !hasRomaji);
      btnRomaji.title = hasRomaji ? 'Pronunciation / Romaji (あ→a)' : 'Romaji unavailable for this track';
    }

    if (btnTranslation) {
      btnTranslation.classList.toggle('disabled', !hasTrans && !isTranslating);
      btnTranslation.title = (hasTrans || isTranslating)
        ? 'Translation (Meaning)'
        : 'Translation unavailable for this track';
    }
  }

  const badgeExplicit = document.getElementById('badge-explicit');
  let currentIsExplicit = false;

  function setExplicitBadge(isExplicit) {
    const explicit = Boolean(isExplicit);
    if (currentIsExplicit === explicit) return;
    currentIsExplicit = explicit;
    if (badgeExplicit) {
      badgeExplicit.classList.toggle('hidden', !explicit);
    }
    if (artworkModalBadgeExplicit) {
      artworkModalBadgeExplicit.classList.toggle('hidden', !explicit);
    }
    if (artworkModalAlbumBadgeExplicit) {
      artworkModalAlbumBadgeExplicit.classList.toggle('hidden', !explicit);
    }
    if (artworkModal && !artworkModal.classList.contains('hidden')) {
      updateArtworkModalInfo();
    }
    if (marquee) {
      marquee.refresh();
      if (marquee.refreshArtwork) marquee.refreshArtwork();
    }
  }

  // v1.3.0 Helpers: Timing Offset, Dynamic Island Compact Mode, Media Session Switcher
  function formatOffsetSec(offsetMs) {
    const sec = (offsetMs || 0) / 1000;
    const sign = sec > 0 ? '+' : '';
    return `${sign}${sec.toFixed(1)}s`;
  }

  function renderOffsetUi(offsetMs) {
    currentOffsetMs = offsetMs || 0;
    if (offsetValueEl) {
      offsetValueEl.textContent = formatOffsetSec(currentOffsetMs);
    }
    if (syncOffsetControl) {
      syncOffsetControl.classList.toggle('has-offset', currentOffsetMs !== 0);
    }
  }

  function applyTrackOffsetForKey(trackKey) {
    const key = trackKey || currentTrackKey;
    const saved = (key && trackOffsetsMap && typeof trackOffsetsMap[key] === 'number')
      ? trackOffsetsMap[key]
      : 0;
    const applied = syncEngine.setOffsetMs(saved, true);
    renderOffsetUi(applied);
    if (syncEngine.setLineOffsets) {
      const savedLineMap = (key && trackLineOffsetsMap && trackLineOffsetsMap[key]) ? trackLineOffsetsMap[key] : {};
      syncEngine.setLineOffsets(savedLineMap, true);
    }
  }

  syncEngine.onLineOffsetChange = async (lineIndex, offsetMs) => {
    if (!currentTrackKey) return;
    if (!trackLineOffsetsMap[currentTrackKey]) {
      trackLineOffsetsMap[currentTrackKey] = {};
    }
    if (offsetMs === 0) {
      delete trackLineOffsetsMap[currentTrackKey][lineIndex];
      if (Object.keys(trackLineOffsetsMap[currentTrackKey]).length === 0) {
        delete trackLineOffsetsMap[currentTrackKey];
      }
    } else {
      trackLineOffsetsMap[currentTrackKey][lineIndex] = offsetMs;
    }
    if (window.lyricsFloatAPI.setTrackLineOffset) {
      await window.lyricsFloatAPI.setTrackLineOffset(currentTrackKey, lineIndex, offsetMs);
    }
  };

  async function nudgeTrackOffset(deltaMs) {
    const next = Math.max(-5000, Math.min(5000, Math.round((currentOffsetMs + deltaMs) / 100) * 100));
    const applied = syncEngine.setOffsetMs(next, true);
    renderOffsetUi(applied);
    if (currentTrackKey) {
      if (applied === 0) {
        delete trackOffsetsMap[currentTrackKey];
      } else {
        trackOffsetsMap[currentTrackKey] = applied;
      }
      if (window.lyricsFloatAPI.setTrackOffset) {
        await window.lyricsFloatAPI.setTrackOffset(currentTrackKey, applied);
      }
    }
  }

  if (btnOffsetMinus) {
    btnOffsetMinus.addEventListener('click', (e) => {
      e.stopPropagation();
      nudgeTrackOffset(-100);
    });
  }
  if (btnOffsetPlus) {
    btnOffsetPlus.addEventListener('click', (e) => {
      e.stopPropagation();
      nudgeTrackOffset(100);
    });
  }
  if (offsetValueEl) {
    offsetValueEl.addEventListener('click', (e) => {
      e.stopPropagation();
      if (currentOffsetMs !== 0) {
        nudgeTrackOffset(-currentOffsetMs);
      }
    });
  }

  function setCompactUiState(enabled) {
    isCompactMode = Boolean(enabled);
    document.body.classList.toggle('compact-mode', isCompactMode);
    if (btnToggleCompact) {
      btnToggleCompact.classList.toggle('active', isCompactMode);
    }
    if (isCompactMode) {
      updateIslandFromLine(syncEngine.getActiveLineData ? syncEngine.getActiveLineData() : null);
    } else if (syncEngine) {
      requestAnimationFrame(() => {
        syncEngine.isUserScrolling = false;
        syncEngine.isScrubbing = false;
        syncEngine.forceSyncOnce = true;
        if (syncEngine.lines && syncEngine.lines.length > 0) {
          let currentMs = syncEngine.lastPositionMs || 0;
          if (syncEngine.isPlaying) {
            currentMs += (Date.now() - syncEngine.lastStateTime);
          }
          syncEngine.syncPosition(currentMs + (syncEngine.offsetMs || 0));
          if (syncEngine.activeIndex >= 0) {
            syncEngine.scrollToIndex(syncEngine.activeIndex, true);
          }
        }
      });
    }
  }

  let currentIslandIsLyric = false;

  function syncIslandAnimationPlayState(isPlaying) {
    if (!currentIslandIsLyric) return;
    [islandLyricPrimary, islandLyricRomaji, islandLyricSub].forEach((el) => {
      if (el && el._islandAnim) {
        try {
          if (isPlaying && el._islandAnim.playState === 'paused') {
            el._islandAnim.play();
          } else if (!isPlaying && el._islandAnim.playState === 'running') {
            el._islandAnim.pause();
          }
        } catch (_) {}
      }
    });
  }

  function updateIslandPlayState(isPlaying) {
    if (islandIconPlay && islandIconPause) {
      islandIconPlay.style.display = isPlaying ? 'none' : 'block';
      islandIconPause.style.display = isPlaying ? 'block' : 'none';
    }
    if (islandProgressWrap) {
      islandProgressWrap.classList.toggle('paused', !isPlaying);
    }
    syncIslandAnimationPlayState(Boolean(isPlaying));
  }

  function applyIslandScrubberStyle(style) {
    if (!islandProgressWrap) return;
    const valid = (style === 'squiggly' || style === 'visualizer') ? style : 'line';
    islandProgressWrap.classList.remove('style-line', 'style-squiggly', 'style-visualizer');
    islandProgressWrap.classList.add(`style-${valid}`);
  }

  if (settingsController) {
    const prevStyleCb = settingsController.onScrubberStyleChange;
    settingsController.onScrubberStyleChange = (style) => {
      applyIslandScrubberStyle(style);
      if (typeof prevStyleCb === 'function') prevStyleCb(style);
    };
  }

  if (islandProgressWrap) {
    const findLineAtMs = (targetMs) => {
      if (!syncEngine || !Array.isArray(syncEngine.lines) || syncEngine.lines.length === 0) {
        return null;
      }
      const adjusted = targetMs + (syncEngine.offsetMs || 0);
      let bestIdx = -1;
      let bestTime = -1;
      for (let i = 0; i < syncEngine.lines.length; i++) {
        const line = syncEngine.lines[i];
        if (!line) continue;
        const t = typeof line.timeMs === 'number' ? line.timeMs : 0;
        if (adjusted >= t && t >= bestTime) {
          bestTime = t;
          bestIdx = i;
        }
      }
      if (bestIdx < 0) return null;
      return { index: bestIdx, line: syncEngine.lines[bestIdx] };
    };

    const seekFromClientX = (clientX, commit = false) => {
      if (!playbackController || !playbackController.currentDurationMs) return;
      const rect = islandProgressWrap.getBoundingClientRect();
      if (!rect.width) return;
      const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
      const pct = ratio * 100;
      const targetMs = Math.round(ratio * playbackController.currentDurationMs);
      if (islandProgFill) islandProgFill.style.width = `${pct}%`;
      if (islandSquigglyFill) islandSquigglyFill.style.width = `${pct}%`;
      if (islandTimeEl && playbackController.formatTime) {
        islandTimeEl.textContent = `${playbackController.formatTime(targetMs)}/${playbackController.formatTime(playbackController.currentDurationMs)}`;
      }

      const previewData = findLineAtMs(targetMs);
      if (previewData && previewData.line && !previewData.line.isBreak) {
        updateIslandFromLine(previewData, true);
      } else {
        setIslandText('• • •', '', '', 'scrub_break', true, 'none');
      }

      if (syncEngine && typeof syncEngine.scrubTo === 'function') {
        syncEngine.scrubTo(targetMs);
      }
      if (commit) {
        if (syncEngine) {
          syncEngine.isScrubbing = false;
          syncEngine.lastPositionMs = targetMs;
          syncEngine.lastStateTime = Date.now();
        }
        if (window.lyricsFloatAPI && window.lyricsFloatAPI.seekPlayback) {
          window.lyricsFloatAPI.seekPlayback(targetMs);
        }
      }
    };

    islandProgressWrap.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      isIslandScrubbing = true;
      isHoveringIslandCover = false;
      if (playbackController) playbackController.isScrubbing = true;
      islandProgressWrap.classList.add('scrubbing');
      if (islandProgressWrap.setPointerCapture) {
        try { islandProgressWrap.setPointerCapture(e.pointerId); } catch (_) {}
      }
      seekFromClientX(e.clientX, false);
    });
    islandProgressWrap.addEventListener('pointermove', (e) => {
      if (!isIslandScrubbing) return;
      e.stopPropagation();
      seekFromClientX(e.clientX, false);
    });
    const finishIslandScrub = (e) => {
      if (!isIslandScrubbing) return;
      isIslandScrubbing = false;
      if (playbackController) playbackController.isScrubbing = false;
      islandProgressWrap.classList.remove('scrubbing');
      seekFromClientX(e.clientX, true);
    };
    islandProgressWrap.addEventListener('pointerup', finishIslandScrub);
    islandProgressWrap.addEventListener('pointercancel', finishIslandScrub);
  }

  if (dynamicIslandBar) {
    let overflowRecalcTimer = null;
    const triggerIslandOverflowCheck = () => {
      if (overflowRecalcTimer) clearTimeout(overflowRecalcTimer);
      overflowRecalcTimer = setTimeout(() => {
        const activeData = (currentIslandIsLyric && syncEngine && syncEngine.getActiveLineData)
          ? syncEngine.getActiveLineData()
          : null;
        const budgetMs = activeData && typeof activeData.remainingMs === 'number'
          ? activeData.remainingMs
          : null;
        updateIslandLineOverflow(islandLyricPrimary, budgetMs, true);
        updateIslandLineOverflow(islandLyricRomaji, budgetMs, true);
        updateIslandLineOverflow(islandLyricSub, budgetMs, true);
      }, 210);
    };
    dynamicIslandBar.addEventListener('mouseenter', triggerIslandOverflowCheck);
    dynamicIslandBar.addEventListener('mouseleave', triggerIslandOverflowCheck);
    if (typeof ResizeObserver !== 'undefined') {
      const islandResizeObserver = new ResizeObserver(() => {
        if (!isCompactMode) return;
        const activeData = (currentIslandIsLyric && syncEngine && syncEngine.getActiveLineData)
          ? syncEngine.getActiveLineData()
          : null;
        const budgetMs = activeData && typeof activeData.remainingMs === 'number'
          ? activeData.remainingMs
          : null;
        updateIslandLineOverflow(islandLyricPrimary, budgetMs, true);
        updateIslandLineOverflow(islandLyricRomaji, budgetMs, true);
        updateIslandLineOverflow(islandLyricSub, budgetMs, true);
      });
      islandResizeObserver.observe(dynamicIslandBar);
    }
  }

  function updateIslandCoverTooltip() {
    if (!islandCoverWrap) return;
    islandCoverWrap.removeAttribute('title');
  }

  function cancelIslandAnimation(el) {
    if (!el) return;
    if (el._islandAnim) {
      try { el._islandAnim.cancel(); } catch (_) {}
      el._islandAnim = null;
    }
    el.style.transform = '';
  }

  function updateIslandLineOverflow(el, availableMs = null, preserveProgress = false) {
    if (!el || !el.parentElement) return;
    const track = el.parentElement;
    const currentOffsetPx = preserveProgress ? Math.max(0, -marquee.getTranslateX(el)) : 0;

    cancelIslandAnimation(el);
    el.classList.remove('is-scrolling');
    track.classList.remove('is-overflowing');
    if (el.classList.contains('hidden') || !el.textContent) return;

    const overflowPx = Math.ceil(el.scrollWidth - track.clientWidth);
    const plan = typeof computeIslandScrollPlan === 'function'
      ? computeIslandScrollPlan(overflowPx, availableMs, currentOffsetPx)
      : { shouldScroll: false };

    if (overflowPx > 6) {
      track.classList.add('is-overflowing');
    }

    if (plan.shouldScroll && typeof el.animate === 'function') {
      el.classList.add('is-scrolling');
      const anim = el.animate([
        { transform: `translateX(-${plan.startOffsetPx}px)`, offset: 0 },
        { transform: `translateX(-${plan.startOffsetPx}px)`, offset: plan.startRatio },
        { transform: `translateX(-${plan.distance}px)`, offset: plan.endRatio },
        { transform: `translateX(-${plan.distance}px)`, offset: 1 }
      ], {
        duration: plan.totalMs,
        easing: 'linear',
        fill: 'forwards'
      });
      el._islandAnim = anim;
      if (currentIslandIsLyric && lastKnownPlayback && lastKnownPlayback.isPlaying === false) {
        try { anim.pause(); } catch (_) {}
      }
    } else if (overflowPx > 6 && currentOffsetPx >= plan.distance - 2) {
      el.style.transform = `translateX(-${plan.distance}px)`;
    }
  }

  function setIslandStatusRing(mode) {
    if (!islandStatusRing) return;
    islandStatusRing.classList.remove('hidden', 'static', 'error');
    if (mode === 'loading') {
      // spinning accent ring
    } else if (mode === 'unavailable' || mode === 'idle') {
      islandStatusRing.classList.add('static');
    } else if (mode === 'error-503') {
      islandStatusRing.classList.add('error');
    } else {
      islandStatusRing.classList.add('hidden');
    }
  }

  function setIslandText(primaryText, romajiText, subText, key, immediate = false, ringMode = 'none', scrollBudgetMs = null, isLyricLine = false) {
    if (!islandLyricPrimary || !islandLyricSub) return;
    if (key === lastIslandLineKey) return;
    lastIslandLineKey = key;

    const applyDom = () => {
      currentIslandIsLyric = Boolean(isLyricLine);
      setIslandStatusRing(ringMode);
      cancelIslandAnimation(islandLyricPrimary);
      cancelIslandAnimation(islandLyricRomaji);
      cancelIslandAnimation(islandLyricSub);
      islandLyricPrimary.textContent = primaryText;
      if (islandLyricRomaji) {
        if (romajiText) {
          islandLyricRomaji.textContent = romajiText;
          islandLyricRomaji.classList.remove('hidden');
        } else {
          islandLyricRomaji.textContent = '';
          islandLyricRomaji.classList.add('hidden');
        }
      }
      if (subText) {
        islandLyricSub.textContent = subText;
        islandLyricSub.classList.remove('hidden');
      } else {
        islandLyricSub.textContent = '';
        islandLyricSub.classList.add('hidden');
      }
      if (islandLyricPrimary.parentElement && islandLyricPrimary.parentElement.parentElement) {
        islandLyricPrimary.parentElement.parentElement.classList.toggle('has-three-lines', Boolean(primaryText && romajiText && subText));
      }
      islandLyricPrimary.classList.remove('island-lyric-swap');
      requestAnimationFrame(() => {
        const freshBudgetMs = (currentIslandIsLyric && syncEngine && syncEngine.getActiveLineData)
          ? (() => {
              const latest = syncEngine.getActiveLineData();
              return (latest && typeof latest.remainingMs === 'number') ? latest.remainingMs : scrollBudgetMs;
            })()
          : scrollBudgetMs;
        updateIslandLineOverflow(islandLyricPrimary, freshBudgetMs, false);
        updateIslandLineOverflow(islandLyricRomaji, freshBudgetMs, false);
        updateIslandLineOverflow(islandLyricSub, freshBudgetMs, false);
      });
    };

    if (islandSwapTimer) {
      clearTimeout(islandSwapTimer);
      islandSwapTimer = null;
    }

    if (immediate || isIslandScrubbing) {
      applyDom();
      return;
    }

    islandLyricPrimary.classList.add('island-lyric-swap');
    islandSwapTimer = setTimeout(() => {
      islandSwapTimer = null;
      applyDom();
    }, 80);
  }

  function updateIslandFromLine(activeData, immediate = false) {
    if (!islandLyricPrimary || !islandLyricSub) return;
    updateIslandCoverTooltip();

    if (isHoveringIslandCover && !isIslandScrubbing) {
      const titleText = currentTitle || 'No track playing';
      const artistText = currentArtist || '';
      const albumClean = (currentAlbum || '').trim();
      const showAlbum = Boolean(
        albumClean &&
        albumClean.toLowerCase() !== artistText.toLowerCase() &&
        albumClean.toLowerCase() !== titleText.toLowerCase()
      );
      const metaSub = showAlbum
        ? (artistText ? `${artistText} • ${albumClean}` : albumClean)
        : artistText;
      setIslandText(titleText, '', metaSub, `meta__${titleText}__${metaSub}`, false, 'none', null, false);
      return;
    }

    let primaryText = '';
    let romajiText = '';
    let subText = '';

    if (activeData && activeData.line) {
      const line = activeData.line;
      if (line.isBreak) {
        primaryText = '• • •';
        romajiText = '';
        subText = '';
      } else {
        primaryText = line.original || line.text || '';
        const romajiEnabled = btnRomaji
          ? btnRomaji.classList.contains('active')
          : Boolean(settingsController && settingsController.showRomaji !== false);
        const translationEnabled = btnTranslation
          ? btnTranslation.classList.contains('active')
          : Boolean(settingsController && settingsController.showTranslation !== false);

        if (romajiEnabled && line.romaji && !isSubtextDuplicate(line.romaji, primaryText)) {
          romajiText = line.romaji;
        }
        if (translationEnabled && line.translation && !isSubtextDuplicate(line.translation, primaryText)) {
          subText = line.translation;
        }
      }
      const scrollBudgetMs = !line.isBreak
        ? (typeof activeData.remainingMs === 'number'
            ? activeData.remainingMs
            : (typeof activeData.durationMs === 'number' ? activeData.durationMs : null))
        : null;
      setIslandText(primaryText, romajiText, subText, `line__${primaryText}__${romajiText}__${subText}`, immediate, 'none', scrollBudgetMs, !line.isBreak);
      return;
    } else if (isIslandScrubbing || (syncEngine && syncEngine.lines && syncEngine.lines.length > 0)) {
      primaryText = '• • •';
      romajiText = '';
      subText = '';
      setIslandText(primaryText, romajiText, subText, `line__${primaryText}`, false, 'none', null, false);
      return;
    } else if (islandStatusMode === 'loading') {
      primaryText = 'Loading lyrics...';
      subText = currentTitle ? `${currentTitle}${currentArtist ? ` — ${currentArtist}` : ''}` : '';
      setIslandText(primaryText, '', subText, `status__loading__${subText}`, false, 'loading', null, false);
      return;
    } else if (islandStatusMode === 'error-503') {
      primaryText = 'Service unavailable (503)';
      subText = currentTitle ? `${currentTitle}${currentArtist ? ` — ${currentArtist}` : ''}` : '';
      setIslandText(primaryText, '', subText, `status__503__${subText}`, false, 'error-503', null, false);
      return;
    } else if (islandStatusMode === 'unavailable' && currentTitle) {
      primaryText = 'Lyrics unavailable for this track';
      subText = `${currentTitle}${currentArtist ? ` — ${currentArtist}` : ''}`;
      setIslandText(primaryText, '', subText, `status__unavail__${subText}`, false, 'unavailable', null, false);
      return;
    } else if (currentTitle) {
      primaryText = currentTitle;
      subText = currentArtist || '';
      setIslandText(primaryText, '', subText, `status__title__${primaryText}__${subText}`, false, 'idle', null, false);
      return;
    } else {
      primaryText = 'Waiting for media...';
      subText = '';
      setIslandText(primaryText, '', subText, 'status__waiting', false, 'idle', null, false);
      return;
    }
  }

  if (islandCoverWrap) {
    islandCoverWrap.addEventListener('mouseenter', () => {
      isHoveringIslandCover = true;
      updateIslandFromLine(syncEngine.getActiveLineData ? syncEngine.getActiveLineData() : null);
    });
    islandCoverWrap.addEventListener('mouseleave', () => {
      isHoveringIslandCover = false;
      updateIslandFromLine(syncEngine.getActiveLineData ? syncEngine.getActiveLineData() : null);
    });
  }

  syncEngine.onActiveLineChange = (activeData) => {
    if (isIslandScrubbing) return;
    updateIslandFromLine(activeData);
  };

  if (btnToggleCompact && window.lyricsFloatAPI.setCompactMode) {
    btnToggleCompact.addEventListener('click', () => {
      closeHeaderMenu();
      window.lyricsFloatAPI.setCompactMode(!isCompactMode);
    });
  }
  if (btnIslandExpand && window.lyricsFloatAPI.setCompactMode) {
    btnIslandExpand.addEventListener('click', (e) => {
      e.stopPropagation();
      if (e.detail > 0) btnIslandExpand.blur();
      window.lyricsFloatAPI.setCompactMode(false);
    });
  }
  if (dynamicIslandBar && window.lyricsFloatAPI.setCompactMode) {
    dynamicIslandBar.addEventListener('dblclick', (e) => {
      if (e.target && e.target.closest && e.target.closest('.island-controls')) return;
      window.lyricsFloatAPI.setCompactMode(false);
    });
  }
  if (btnIslandPlayPause) {
    btnIslandPlayPause.addEventListener('click', (e) => {
      e.stopPropagation();
      if (e.detail > 0) btnIslandPlayPause.blur();
      window.lyricsFloatAPI.controlPlayback('play-pause');
    });
  }
  if (btnIslandClose) {
    btnIslandClose.addEventListener('click', (e) => {
      e.stopPropagation();
      window.lyricsFloatAPI.closeWindow();
    });
  }
  if (window.lyricsFloatAPI.onCompactModeChanged) {
    window.lyricsFloatAPI.onCompactModeChanged((enabled) => {
      setCompactUiState(enabled);
    });
  }

  function updateMediaSourcePill(state) {
    if (!mediaSourceCurrent) return;
    if (!state || !state.appName) {
      mediaSourceCurrent.textContent = '';
      return;
    }
    mediaSourceCurrent.textContent = state.appName;
    mediaSourceCurrent.classList.toggle('paused', !state.isPlaying);
  }

  function closeHeaderMenu() {
    if (headerMenuPopover) headerMenuPopover.classList.add('hidden');
    if (btnHeaderMenu) btnHeaderMenu.classList.remove('active');
  }

  async function refreshMediaSourceMenu() {
    if (!mediaSourceMenu || !window.lyricsFloatAPI.listMediaSessions) return;
    mediaSourceMenu.innerHTML = '<div class="media-source-item-track" style="padding:4px 8px;">Scanning players...</div>';

    const sessions = await window.lyricsFloatAPI.listMediaSessions();
    mediaSourceMenu.innerHTML = '';

    const createItem = ({ label, trackText, isActive, onClick }) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `media-source-item${isActive ? ' active' : ''}`;
      const indicator = document.createElement('span');
      indicator.className = 'media-source-item-indicator';
      const body = document.createElement('span');
      body.className = 'media-source-item-body';
      const nameEl = document.createElement('span');
      nameEl.className = 'media-source-item-name';
      nameEl.textContent = label;
      body.appendChild(nameEl);
      if (trackText) {
        const trackEl = document.createElement('span');
        trackEl.className = 'media-source-item-track';
        trackEl.textContent = trackText;
        body.appendChild(trackEl);
      }
      btn.appendChild(indicator);
      btn.appendChild(body);
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        onClick();
      });
      return btn;
    };

    mediaSourceMenu.appendChild(createItem({
      label: 'Auto',
      trackText: '',
      isActive: !preferredMediaAppId,
      onClick: async () => {
        preferredMediaAppId = null;
        await window.lyricsFloatAPI.setPreferredMediaApp(null);
        closeHeaderMenu();
      }
    }));

    if (sessions.length > 0) {
      sessions.forEach((s) => {
        const trackSummary = s.title
          ? `${s.title}${s.artist ? ` · ${s.artist}` : ''}`
          : (s.isPlaying ? 'Playing' : 'Paused');
        mediaSourceMenu.appendChild(createItem({
          label: s.appName,
          trackText: trackSummary,
          isActive: preferredMediaAppId === s.appId,
          onClick: async () => {
            preferredMediaAppId = s.appId;
            await window.lyricsFloatAPI.setPreferredMediaApp(s.appId);
            closeHeaderMenu();
          }
        }));
      });
    }
  }

  if (btnHeaderMenu) {
    btnHeaderMenu.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!headerMenuPopover) return;
      const opening = headerMenuPopover.classList.contains('hidden');
      headerMenuPopover.classList.toggle('hidden', !opening);
      btnHeaderMenu.classList.toggle('active', opening);
      if (opening) {
        if (syncOffsetSongEl) {
          syncOffsetSongEl.textContent = currentTitle || 'No song playing';
          syncOffsetSongEl.title = currentTitle || '';
        }
        refreshMediaSourceMenu();
      }
    });
  }
  const btnOpenSettingsFromMenu = document.getElementById('btn-open-settings');
  if (btnOpenSettingsFromMenu) {
    btnOpenSettingsFromMenu.addEventListener('click', () => {
      closeHeaderMenu();
    });
  }
  document.addEventListener('click', (e) => {
    if (headerMenuPopover && !headerMenuPopover.classList.contains('hidden')) {
      if (!e.target.closest || !e.target.closest('.header-menu-wrapper')) {
        closeHeaderMenu();
      }
    }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && headerMenuPopover && !headerMenuPopover.classList.contains('hidden')) {
      closeHeaderMenu();
    }
  });

  function applyPlaybackState(state) {
    if (!state) return;

    if (state.title) {
      lastKnownPlayback.title = state.title;
      if (syncOffsetSongEl) {
        syncOffsetSongEl.textContent = state.title;
        syncOffsetSongEl.title = state.title;
      }
    }
    if (state.artist) lastKnownPlayback.artist = state.artist;
    if (state.album) lastKnownPlayback.album = state.album;
    if (state.trackNumber !== undefined) lastKnownPlayback.trackNumber = state.trackNumber;
    if (state.positionMs !== undefined) lastKnownPlayback.positionMs = state.positionMs;
    if (state.durationMs !== undefined) lastKnownPlayback.durationMs = state.durationMs;
    if (state.isPlaying !== undefined) {
      lastKnownPlayback.isPlaying = state.isPlaying;
      updateIslandPlayState(state.isPlaying);
    }
    updateMediaSourcePill(state);

    const newTrackKey = normalizeTrackKey(state.title, state.artist);
    const isNewTrack = Boolean(newTrackKey && (!currentTrackKey || newTrackKey !== currentTrackKey));

    if (isNewTrack) {
      currentTrackKey = newTrackKey;
      // handleTrackSwitch itself checks pendingTrackKey to prevent double-fire
      if (loadedTrackKey !== newTrackKey) {
        handleTrackSwitch(state.title, state.artist, state);
      }
    } else {
      // If same track is playing but lyrics were wiped or lost (e.g. after rewind/transition),
      // restore from cached lastEnrichedData immediately instead of getting stuck in loading!
      if (newTrackKey && lastEnrichedData && normalizeTrackKey(lastEnrichedData.title, lastEnrichedData.artist) === newTrackKey) {
        if (Array.isArray(lastEnrichedData.lines) && lastEnrichedData.lines.length > 0) {
          if (!syncEngine.lines || syncEngine.lines.length === 0) {
            syncEngine.loadLyrics(lastEnrichedData);
            updateToolbarCapabilities();
            const hasTrans = syncEngine.hasTranslation();
            translationPill.setLoading(!hasTrans && Boolean(lastEnrichedData.isTranslating), lastEnrichedData.targetLang);
          }
        }
      }
    }

    if (state.isExplicit !== undefined) {
      setExplicitBadge(state.isExplicit);
    }

    if (state.title) currentTitle = state.title;
    if (state.artist) currentArtist = state.artist;
    if (state.album) currentAlbum = state.album;
    if (artworkModal && !artworkModal.classList.contains('hidden')) {
      updateArtworkModalInfo();
    }

    if (state.title) marquee.updateTitle(state.title);
    if (state.artist) marquee.updateArtist(state.artist);
    if (state.coverUrl) setCoverArt(state.coverUrl, newTrackKey);

    if (state.title) {
      playbackController.initSoundwaveBars(`${state.title}___${state.artist || ''}`);
    }
    playbackController.updatePlaybackState(state);
    syncEngine.updatePlaybackState(state);
  }

  // Click-to-retry when lyrics are unavailable
  if (lyricsContainer) {
    lyricsContainer.addEventListener('click', (e) => {
      const idleMsg = lyricsContainer.querySelector('.lyrics-idle-message:not(.lyrics-loading-state)');
      if (idleMsg && idleMsg.contains(e.target)) {
        if (window.lyricsFloatAPI && window.lyricsFloatAPI.retryLyrics) {
          syncEngine.showLoading(currentTitle, currentArtist, 10000);
          artworkAwaitingTrackKey = currentTrackKey;
          setArtworkLoadingBlur(true);
          window.lyricsFloatAPI.retryLyrics();
        }
      }
    });
  }

  // 3. Register IPC Event Subscriptions FIRST before any await to avoid race conditions
  if (window.lyricsFloatAPI) {
    if (window.lyricsFloatAPI.onTrackChanging) {
      window.lyricsFloatAPI.onTrackChanging((track) => {
        if (track?.title) {
          currentTitle = track.title;
          marquee.updateTitle(track.title);
        }
        if (track?.artist) {
          currentArtist = track.artist;
          marquee.updateArtist(track.artist);
        }
        const key = normalizeTrackKey(track?.title, track?.artist);
        if (key && key !== currentTrackKey) {
          currentTrackKey = key;
          islandStatusMode = 'loading';
          handleTrackSwitch(track.title, track.artist, track);
          if (isCompactMode) updateIslandFromLine(null);
        }
        if (track?.album) currentAlbum = track.album;
        if (artworkModal && !artworkModal.classList.contains('hidden')) {
          updateArtworkModalInfo();
        }
      });
    }

    window.lyricsFloatAPI.onPlaybackState((state) => {
      applyPlaybackState(state);
    });

    window.lyricsFloatAPI.onLyricsLoaded((enrichedData) => {
      lastEnrichedData = enrichedData;
      if (enrichedData?.title) currentTitle = enrichedData.title;
      if (enrichedData?.artist) {
        currentArtist = enrichedData.artist;
        marquee.updateArtist(enrichedData.artist);
      }
      if (enrichedData?.album) {
        currentAlbum = enrichedData.album;
        loadedAlbum = enrichedData.album;
      }
      if (artworkModal && !artworkModal.classList.contains('hidden')) {
        updateArtworkModalInfo();
      }
      const enrichedKey = normalizeTrackKey(enrichedData?.title, enrichedData?.artist);
      if (enrichedKey) {
        if (artworkAwaitingTrackKey === currentTrackKey) {
          artworkAwaitingTrackKey = enrichedKey;
        }
        loadedTrackKey = enrichedKey;
        currentTrackKey = enrichedKey;
        pendingTrackKey = '';  // Loading complete; clear the guard
        applyTrackOffsetForKey(enrichedKey);
      }
      if (Array.isArray(enrichedData?.lines) && enrichedData.lines.length > 0) {
        islandStatusMode = 'ready';
      } else if (enrichedData?.errorStatus === 503) {
        islandStatusMode = 'error-503';
      } else {
        islandStatusMode = 'unavailable';
      }
      if (isCompactMode) {
        updateIslandFromLine(syncEngine.getActiveLineData ? syncEngine.getActiveLineData() : null);
      }
      if (enrichedData && enrichedData.coverUrl) {
        setCoverArt(enrichedData.coverUrl, enrichedKey);
      }
      if (enrichedData && enrichedData.isExplicit !== undefined) {
        setExplicitBadge(enrichedData.isExplicit);
      }

      if (deferredLoadingTimer) {
        clearTimeout(deferredLoadingTimer);
        deferredLoadingTimer = null;
      }

      if (isOnboardingActive) {
        return;
      }

      const transitionMeta = pendingContinuousTransition;
      pendingContinuousTransition = null;

      if (transitionMeta) {
        // Direct seamless crossfade: skip blanking/exit animation!
        syncEngine.loadLyrics(enrichedData, {
          isContinuous: transitionMeta.isContinuous,
          isSeamless: true
        });
        updateToolbarCapabilities();
      } else {
        executeContentTransition(() => {
          syncEngine.loadLyrics(enrichedData);
          if (syncEngine.hasTranslation()) {
            translationPill.setLoading(false, '', true);
          }
        }, 'lyrics-loaded-enter');
      }

      updateToolbarCapabilities();

      const hasTranslations = syncEngine.hasTranslation() || (Array.isArray(enrichedData?.lines) &&
        enrichedData.lines.some(l => l.translation && l.translation.trim().length > 0));

      if (hasTranslations || !enrichedData?.isTranslating) {
        translationPill.setLoading(false, '', true);
      } else {
        translationPill.setLoading(true, enrichedData.targetLang);
      }
    });

    window.lyricsFloatAPI.onLyricsTranslationUpdated((translationUpdate) => {
      if (lastEnrichedData) {
        lastEnrichedData.isTranslating = false;
        if (Array.isArray(lastEnrichedData.lines) && Array.isArray(translationUpdate.lines)) {
          translationUpdate.lines.forEach((t, i) => {
            if (lastEnrichedData.lines[i]) {
              lastEnrichedData.lines[i].translation = t.translation;
            }
          });
        }
      }
      syncEngine.updateTranslations(translationUpdate);
      updateToolbarCapabilities();
      if (isCompactMode) {
        updateIslandFromLine(syncEngine.getActiveLineData ? syncEngine.getActiveLineData() : null);
      }

      const hasAny = Array.isArray(translationUpdate.lines) &&
        translationUpdate.lines.some(l => l.translation && l.translation.trim().length > 0);

      if (hasAny) {
        translationPill.setLoading(false);
      } else {
        translationPill.setLoading(false, '', true);
      }
    });

    // 4. Load Initial Configuration & Playback State
    const initialState = await window.lyricsFloatAPI.getCurrentState();
    if (initialState) {
      const aboutBadge = document.getElementById('about-version-badge') || document.querySelector('.about-badge');
      const aboutBuildMeta = document.getElementById('about-build-meta');
      if (aboutBadge) {
        const rawDisplay = initialState.displayVersion || initialState.appVersion || '';
        const devSplit = rawDisplay.match(/^([^-]+)(-(.+))?$/);
        const isDevBuild = Boolean(devSplit && devSplit[3] && /^dev\./i.test(devSplit[3]));

        let badgeText = isDevBuild ? `v${devSplit[1]}` : (rawDisplay ? `v${rawDisplay}` : aboutBadge.textContent.trim());
        if (initialState.platform === 'darwin' || initialState.platform === 'linux') {
          const osTag = initialState.platform === 'darwin' ? 'macOS (Beta)' : 'Linux (Beta)';
          badgeText = `${badgeText} • ${osTag}`;
        }
        aboutBadge.textContent = badgeText;
        aboutBadge.title = rawDisplay ? `v${rawDisplay}` : badgeText;

        if (aboutBuildMeta) {
          if (isDevBuild) {
            aboutBuildMeta.textContent = devSplit[3];
            aboutBuildMeta.classList.remove('hidden');
          } else {
            aboutBuildMeta.textContent = '';
            aboutBuildMeta.classList.add('hidden');
          }
        }
      }

      if (initialState.config) {
        settingsController.initFromConfig(initialState.config);
        trackOffsetsMap = initialState.config.trackOffsets && typeof initialState.config.trackOffsets === 'object'
          ? { ...initialState.config.trackOffsets }
          : {};
        trackLineOffsetsMap = initialState.config.trackLineOffsets && typeof initialState.config.trackLineOffsets === 'object'
          ? { ...initialState.config.trackLineOffsets }
          : {};
        preferredMediaAppId = initialState.config.preferredMediaAppId || null;
        if (initialState.config.compactMode && initialState.config.hasSeenOnboarding !== false) {
          setCompactUiState(true);
        }
      }

      const idleDefault = document.getElementById('lyrics-idle-default');
      new UpdaterController();
      const onboardingController = new OnboardingController({
        settingsController,
        lyricsContainer,
        onFinish: () => {
          isOnboardingActive = false;
          if (lastEnrichedData && Array.isArray(lastEnrichedData.lines) && lastEnrichedData.lines.length > 0) {
            executeContentTransition(() => {
              syncEngine.loadLyrics(lastEnrichedData);
              updateToolbarCapabilities();
              if (syncEngine.hasTranslation()) {
                translationPill.setLoading(false, '', true);
              }
              if (syncEngine.activeIndex >= 0) {
                syncEngine.scrollToIndex(syncEngine.activeIndex, false);
              }
            }, 'lyrics-loaded-enter');
          } else if (syncEngine.lines && syncEngine.lines.length > 0) {
            if (syncEngine.activeIndex >= 0) {
              syncEngine.scrollToIndex(syncEngine.activeIndex, false);
            }
          } else if (idleDefault) {
            idleDefault.classList.remove('hidden');
          }
        }
      });
      isOnboardingActive = onboardingController.init(initialState);
      if (initialState.lyrics && Array.isArray(initialState.lyrics.lines) && initialState.lyrics.lines.length > 0) {
        lastEnrichedData = initialState.lyrics;
        currentTitle = initialState.lyrics.title || '';
        currentArtist = initialState.lyrics.artist || '';
        currentAlbum = initialState.lyrics.album || '';
        loadedAlbum = initialState.lyrics.album || '';
        const initialLyricsKey = normalizeTrackKey(initialState.lyrics.title, initialState.lyrics.artist);
        if (initialLyricsKey) {
          loadedTrackKey = initialLyricsKey;
          currentTrackKey = initialLyricsKey;
          applyTrackOffsetForKey(initialLyricsKey);
        }
        if (initialState.lyrics.coverUrl) {
          setCoverArt(initialState.lyrics.coverUrl);
        }
        if (initialState.lyrics.isExplicit !== undefined) {
          setExplicitBadge(initialState.lyrics.isExplicit);
        }
        if (!isOnboardingActive) {
          executeContentTransition(() => {
            syncEngine.loadLyrics(initialState.lyrics);
          }, 'lyrics-loaded-enter');
          updateToolbarCapabilities();
          const hasInitTrans = Array.isArray(initialState.lyrics.lines) &&
            initialState.lyrics.lines.some(l => l.translation && l.translation.trim().length > 0);
          translationPill.setLoading(!hasInitTrans && Boolean(initialState.lyrics.isTranslating), initialState.lyrics.targetLang);
        }
      } else if (initialState.playbackState && initialState.playbackState.title) {
        applyPlaybackState(initialState.playbackState);
      } else if (!isOnboardingActive && idleDefault) {
        idleDefault.classList.remove('hidden');
      }
      if (initialState.playbackState) {
        playbackController.updatePlaybackState(initialState.playbackState);
        syncEngine.updatePlaybackState(initialState.playbackState);
      }
    }
  }
});
