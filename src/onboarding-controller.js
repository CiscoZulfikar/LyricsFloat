/**
 * LyricsFloat - Onboarding, Spotlight Tour & In-App Updater Controllers
 * Extracted from app.js to keep the main orchestrator lean and modular.
 */

class OnboardingController {
  constructor({ settingsController, lyricsContainer, onFinish } = {}) {
    this.settingsController = settingsController;
    this.lyricsContainer = lyricsContainer || document.getElementById('lyrics-stream');
    this.onFinish = onFinish;
    this.isOnboardingActive = false;
  }

  setSpotlight(selectors = []) {
    document.querySelectorAll('.spotlight-focus').forEach(el => el.classList.remove('spotlight-focus'));
    if (!selectors || selectors.length === 0) {
      document.body.classList.remove('spotlight-active');
      return;
    }
    document.body.classList.add('spotlight-active');
    selectors.forEach(sel => {
      const el = document.querySelector(sel);
      if (el) el.classList.add('spotlight-focus');
    });
  }

  init(initialState) {
    const onboardingCard = document.getElementById('onboarding-card');
    const idleDefault = document.getElementById('lyrics-idle-default');
    const appVersion = (initialState && initialState.appVersion) || '1.3.0';
    const versionPill = document.getElementById('onboarding-version-pill');
    if (versionPill) versionPill.textContent = `v${appVersion}`;

    if (onboardingCard && (!initialState || !initialState.config || !initialState.config.hasSeenOnboarding)) {
      this.startFirstTimeTour(onboardingCard, idleDefault, appVersion);
      return true;
    }

    const lastSeen = initialState && initialState.config && initialState.config.lastSeenVersion;
    const whatsNewSpotlight = document.getElementById('whats-new-spotlight');
    if (whatsNewSpotlight && lastSeen !== appVersion) {
      this.showPostUpdateSpotlight(whatsNewSpotlight, appVersion);
    }
    return false;
  }

  startFirstTimeTour(onboardingCard, idleDefault, appVersion) {
    let currentStep = 0;
    const slides = onboardingCard.querySelectorAll('.onboarding-slide');
    const dots = onboardingCard.querySelectorAll('.onboarding-dot');
    const stepLabel = document.getElementById('onboarding-step-label');
    const btnNext = document.getElementById('btn-onboarding-next');
    const btnBack = document.getElementById('btn-onboarding-back');
    const btnSkip = document.getElementById('btn-onboarding-skip');

    const stepSpotlights = {
      0: [],
      1: ['#btn-header-menu', '.playback-controls-row'],
      2: [],
      3: ['.timeline-row'],
      4: [],
      5: ['#btn-header-menu'],
      6: ['#btn-header-menu']
    };

    const setStep = (step) => {
      currentStep = Math.max(0, Math.min(slides.length - 1, step));
      slides.forEach((s, i) => s.classList.toggle('active', i === currentStep));
      dots.forEach((d, i) => d.classList.toggle('active', i === currentStep));
      if (stepLabel) stepLabel.textContent = `${currentStep + 1} / ${slides.length}`;
      if (btnBack) btnBack.classList.toggle('hidden', currentStep === 0);
      if (btnNext) {
        btnNext.textContent = currentStep === slides.length - 1 ? 'Done' : 'Next';
      }
      this.setSpotlight(stepSpotlights[currentStep] || []);
    };

    // Step 0: View Changelog button (opens Settings -> About tab)
    const demoChangelogBtn = document.getElementById('demo-open-changelog');
    if (demoChangelogBtn) {
      demoChangelogBtn.addEventListener('click', () => {
        const btnSettings = document.getElementById('btn-open-settings');
        if (btnSettings) btnSettings.click();
        const aboutTab = document.querySelector('.settings-tab-btn[data-tab="about"]');
        if (aboutTab) aboutTab.click();
        const changelogBody = document.getElementById('changelog-body');
        if (changelogBody && changelogBody.classList.contains('collapsed')) {
          const toggle = document.getElementById('changelog-toggle');
          if (toggle) toggle.click();
        }
      });
    }

    // Step 2: Interactive lyric toggles
    const demoRomajiBtn = document.getElementById('demo-toggle-romaji');
    const demoTransBtn = document.getElementById('demo-toggle-trans');
    const demoRomajiEl = document.getElementById('demo-lyric-romaji');
    const demoTransEl = document.getElementById('demo-lyric-trans');
    if (demoRomajiBtn && demoRomajiEl) {
      demoRomajiBtn.addEventListener('click', () => {
        const active = demoRomajiBtn.classList.toggle('active');
        demoRomajiEl.classList.toggle('hidden', !active);
      });
    }
    if (demoTransBtn && demoTransEl) {
      demoTransBtn.addEventListener('click', () => {
        const active = demoTransBtn.classList.toggle('active');
        demoTransEl.classList.toggle('hidden', !active);
      });
    }

    // Step 3: Live scrubber switcher (defaults to 'line')
    const scrubberHints = {
      line: 'Clean minimal progress bar',
      squiggly: 'Material You animated wave while playing',
      visualizer: 'Live bass-to-treble system audio spectrum'
    };
    const demoScrubberBtns = onboardingCard.querySelectorAll('[data-demo-scrubber]');
    const demoScrubberHint = document.getElementById('demo-scrubber-hint');
    const defaultScrubber = 'line';
    if (this.settingsController) this.settingsController.setScrubberStyle(defaultScrubber);
    demoScrubberBtns.forEach(btn => {
      const style = btn.dataset.demoScrubber;
      btn.classList.toggle('active', style === defaultScrubber);
      btn.addEventListener('click', () => {
        demoScrubberBtns.forEach(b => b.classList.toggle('active', b === btn));
        if (demoScrubberHint) demoScrubberHint.textContent = scrubberHints[style] || '';
        if (this.settingsController) this.settingsController.setScrubberStyle(style);
        if (window.lyricsFloatAPI) window.lyricsFloatAPI.saveConfig('scrubberStyle', style);
      });
    });
    if (demoScrubberHint) demoScrubberHint.textContent = scrubberHints[defaultScrubber];

    // Step 4: Live theme swatches (defaults to 'theme-nordic-frost')
    const demoThemeBtns = onboardingCard.querySelectorAll('[data-demo-theme]');
    const demoThemeName = document.getElementById('demo-theme-name');
    const defaultTheme = 'theme-nordic-frost';
    if (this.settingsController) this.settingsController.applyTheme(defaultTheme);
    demoThemeBtns.forEach(btn => {
      const theme = btn.dataset.demoTheme;
      btn.classList.toggle('active', theme === defaultTheme);
      if (theme === defaultTheme && demoThemeName) demoThemeName.textContent = btn.title;
      btn.addEventListener('click', () => {
        demoThemeBtns.forEach(b => b.classList.toggle('active', b === btn));
        if (demoThemeName) demoThemeName.textContent = btn.title;
        if (this.settingsController) this.settingsController.applyTheme(theme);
        if (window.lyricsFloatAPI) window.lyricsFloatAPI.saveConfig('theme', theme);
      });
    });

    // Step 5: Interactive Settings controls (Lyrics Size, Target Language, Alignment, Album Tint, Open Settings)
    const demoFontRange = document.getElementById('demo-font-range');
    const demoFontVal = document.getElementById('demo-font-val');
    if (demoFontRange) {
      demoFontRange.addEventListener('input', (e) => {
        const size = parseInt(e.target.value, 10) || 18;
        if (demoFontVal) demoFontVal.textContent = `${size}px`;
        if (this.settingsController) this.settingsController.setOriginalFontSize(size);
        if (window.lyricsFloatAPI) window.lyricsFloatAPI.saveConfig('originalFontSize', size);
      });
    }
    const demoSubtextRange = document.getElementById('demo-subtext-range');
    const demoSubtextVal = document.getElementById('demo-subtext-val');
    if (demoSubtextRange) {
      demoSubtextRange.addEventListener('input', (e) => {
        const size = parseInt(e.target.value, 10) || 11;
        if (demoSubtextVal) demoSubtextVal.textContent = `${size}px`;
        if (this.settingsController && typeof this.settingsController.setSubtextFontSize === 'function') {
          this.settingsController.setSubtextFontSize(size);
        }
        if (window.lyricsFloatAPI) window.lyricsFloatAPI.saveConfig('subtextFontSize', size);
      });
    }

    const demoTargetLang = document.getElementById('demo-target-lang');
    if (demoTargetLang) {
      demoTargetLang.addEventListener('change', (e) => {
        const lang = e.target.value;
        if (this.settingsController && this.settingsController.selectTargetLang) {
          this.settingsController.selectTargetLang.value = lang;
        }
        if (window.lyricsFloatAPI) window.lyricsFloatAPI.setTargetLanguage(lang);
      });
    }

    const demoTintBtn = document.getElementById('demo-toggle-tint');
    if (demoTintBtn) {
      demoTintBtn.addEventListener('click', () => {
        const active = demoTintBtn.classList.toggle('active');
        if (this.settingsController) {
          if (this.settingsController.albumAmbientBackdrop) {
            this.settingsController.albumAmbientBackdrop.classList.toggle('disabled', !active);
          }
          if (this.settingsController.checkAlbumTint) {
            this.settingsController.checkAlbumTint.checked = active;
          }
        }
        if (window.lyricsFloatAPI) window.lyricsFloatAPI.saveConfig('albumArtTint', active);
      });
    }

    const demoAlignBtns = onboardingCard.querySelectorAll('[data-demo-align]');
    demoAlignBtns.forEach(btn => {
      btn.addEventListener('click', () => {
        const align = btn.dataset.demoAlign;
        demoAlignBtns.forEach(b => b.classList.toggle('active', b === btn));
        if (this.settingsController) this.settingsController.setLyricsAlignment(align);
        if (window.lyricsFloatAPI) window.lyricsFloatAPI.saveConfig('lyricsAlignment', align);
      });
    });

    const demoOpenSettings = document.getElementById('demo-open-settings');
    if (demoOpenSettings) {
      demoOpenSettings.addEventListener('click', () => {
        const btnSettings = document.getElementById('btn-open-settings');
        if (btnSettings) btnSettings.click();
      });
    }

    const finish = () => {
      this.setSpotlight([]);
      onboardingCard.classList.add('hidden');
      if (window.lyricsFloatAPI) {
        window.lyricsFloatAPI.saveConfig('hasSeenOnboarding', true);
        window.lyricsFloatAPI.saveConfig('lastSeenVersion', appVersion);
      }

      const enjoyScreen = document.getElementById('onboarding-enjoy');
      if (enjoyScreen) {
        enjoyScreen.classList.remove('hidden');
        setTimeout(() => {
          enjoyScreen.classList.add('hidden');
          this.isOnboardingActive = false;
          if (this.lyricsContainer) this.lyricsContainer.classList.remove('hidden');
          if (typeof this.onFinish === 'function') {
            this.onFinish();
          }
        }, 2000);
      } else {
        this.isOnboardingActive = false;
        if (this.lyricsContainer) this.lyricsContainer.classList.remove('hidden');
        if (typeof this.onFinish === 'function') {
          this.onFinish();
        }
      }
    };

    this.isOnboardingActive = true;
    if (this.lyricsContainer) this.lyricsContainer.classList.add('hidden');
    if (idleDefault) idleDefault.classList.add('hidden');
    onboardingCard.classList.remove('hidden');
    setStep(0);

    if (btnNext) {
      btnNext.addEventListener('click', () => {
        if (currentStep < slides.length - 1) setStep(currentStep + 1);
        else finish();
      });
    }
    if (btnBack) {
      btnBack.addEventListener('click', () => setStep(currentStep - 1));
    }
    if (btnSkip) {
      btnSkip.addEventListener('click', finish);
    }
    dots.forEach((d, i) => d.addEventListener('click', () => setStep(i)));
  }

  showPostUpdateSpotlight(whatsNewSpotlight, appVersion) {
    const pill = document.getElementById('whats-new-version-pill');
    if (pill) pill.textContent = `Updated to v${appVersion}`;
    whatsNewSpotlight.classList.remove('hidden');
    this.setSpotlight(['#btn-header-menu']);

    const dismiss = (openSettings = false) => {
      this.setSpotlight([]);
      whatsNewSpotlight.classList.add('hidden');
      if (window.lyricsFloatAPI) {
        window.lyricsFloatAPI.saveConfig('lastSeenVersion', appVersion);
      }
      if (openSettings) {
        const btnSettings = document.getElementById('btn-open-settings');
        if (btnSettings) btnSettings.click();
      }
    };

    const btnDismiss = document.getElementById('btn-whats-new-dismiss');
    const btnTry = document.getElementById('btn-whats-new-try');
    if (btnDismiss) btnDismiss.addEventListener('click', () => dismiss(false));
    if (btnTry) btnTry.addEventListener('click', () => dismiss(true));
  }
}

class UpdaterController {
  constructor() {
    this.btnCheck = document.getElementById('btn-check-update');
    this.statusText = document.getElementById('update-status-text');
    this.progressWrap = document.getElementById('update-progress-wrap');
    this.progressBar = document.getElementById('update-progress-bar');
    this.progressPct = document.getElementById('update-progress-pct');
    this.pendingUpdate = null;
    this.isBusy = false;

    this.bindEvents();
  }

  bindEvents() {
    if (!this.btnCheck || !window.lyricsFloatAPI) return;

    if (window.lyricsFloatAPI.onUpdateDownloadProgress) {
      window.lyricsFloatAPI.onUpdateDownloadProgress(({ percent }) => {
        if (this.progressBar) this.progressBar.style.width = `${percent}%`;
        if (this.progressPct) this.progressPct.textContent = `${percent}%`;
      });
    }

    this.btnCheck.addEventListener('click', async () => {
      if (this.isBusy) return;

      if (this.pendingUpdate && this.pendingUpdate.downloadUrl) {
        this.isBusy = true;
        this.btnCheck.disabled = true;
        this.btnCheck.textContent = 'Downloading...';
        if (this.statusText) this.statusText.textContent = `Downloading ${this.pendingUpdate.releaseName}...`;
        if (this.progressWrap) this.progressWrap.classList.remove('hidden');

        const res = await window.lyricsFloatAPI.downloadAndInstallUpdate({
          downloadUrl: this.pendingUpdate.downloadUrl,
          assetName: this.pendingUpdate.assetName
        });

        if (!res || !res.success) {
          this.isBusy = false;
          this.btnCheck.disabled = false;
          this.btnCheck.textContent = 'Retry';
          if (this.statusText) this.statusText.textContent = (res && res.error) ? `Error: ${res.error}` : 'Download failed';
        }
        return;
      }

      this.isBusy = true;
      this.btnCheck.disabled = true;
      this.btnCheck.textContent = 'Checking...';
      if (this.statusText) this.statusText.textContent = 'Checking GitHub Releases...';

      const result = await window.lyricsFloatAPI.checkForUpdates();
      this.isBusy = false;
      this.btnCheck.disabled = false;

      if (!result || result.error) {
        this.btnCheck.textContent = 'Check';
        if (this.statusText) this.statusText.textContent = `Check failed: ${(result && result.error) || 'Network error'}`;
        return;
      }

      if (result.hasUpdate) {
        this.pendingUpdate = result;
        if (result.downloadUrl) {
          this.btnCheck.textContent = `Install v${result.latestVersion}`;
          if (this.statusText) this.statusText.textContent = `Update available: v${result.latestVersion}`;
        } else {
          this.btnCheck.textContent = 'Open Release';
          this.btnCheck.onclick = () => window.lyricsFloatAPI.openExternal(result.htmlUrl);
          if (this.statusText) this.statusText.textContent = `v${result.latestVersion} available (no .exe asset)`;
        }
      } else {
        this.btnCheck.textContent = 'Check';
        if (this.statusText) this.statusText.textContent = `Up to date (v${result.currentVersion})`;
      }
    });
  }
}

if (typeof window !== 'undefined') {
  window.OnboardingController = OnboardingController;
  window.UpdaterController = UpdaterController;
}
