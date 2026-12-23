# LyricsFloat Developer Guide

Complete reference for working on LyricsFloat — architecture, data/config layout, Git workflow, minute-level dev versioning, testing, gotchas, and releases.

---

## 1. Architecture & Project Map

LyricsFloat is an **Electron 33** desktop app with zero native C++ Node addons (pure JS + OS-bundled tools like PowerShell/WinRT on Windows).

```text
LyricsFloat/
├── main.js                   # Electron main process: window lifecycle, blur, IPC, track orchestration
├── preload.js                # contextBridge exposing window.lyricsFloatAPI
├── services/                 # Backend services (Node.js + OS scripts)
│   ├── config-store.js       # Persistent config.json with auto-migration for new keys
│   ├── media-watcher.js      # Polls active media session, emits track-change & playback-state
│   ├── get-media.ps1         # Windows GSMTC reader (+ -ListSessions & -PreferredAppId)
│   ├── control-media.ps1     # Windows GSMTC PlayPause / Next / Previous / Play / Pause
│   ├── seek-media.ps1        # Windows GSMTC seek (+ -PreferredAppId)
│   ├── set-blur.ps1          # Windows 11 DWM Acrylic blur & rounded corners (+ -Disable for Compact Bar)
│   ├── cover-service.js      # Deezer & iTunes metadata/artwork lookup (duration-aware disambiguation)
│   ├── lyrics-service.js     # LRCLIB client (exact get + search fallback + disk cache + medley stitch)
│   ├── lyrics-enricher.js    # Pipeline adding pronunciation (romaji/pinyin/romanization) & translation
│   ├── transliteration.js    # Japanese (kuroshiro/kuromoji/wanakana), Chinese (pinyin), Korean
│   ├── translation.js        # Multi-language translation + disk cache
│   └── updater-service.js    # GitHub Releases update checker & downloader
├── src/                      # Renderer process (plain HTML/CSS/JS, no bundler)
│   ├── index.html            # Main window, Compact Bar, ⋯ menu, onboarding, settings, modals
│   ├── index.css             # Themes, :root design tokens, windowed & Compact Bar styles
│   ├── app.js                # UI orchestrator wiring IPC events, Compact Bar, menu, offsets
│   ├── lyrics-sync.js        # Sync engine, rAF interpolation, track & per-line offsets, scrubbing
│   ├── playback-controller.js# Timeline scrubber (Line / Squiggly / Visualizer), play/skip controls
│   ├── settings-controller.js# Settings modal tabs, themes, font sizes, languages, scrubber style
│   ├── onboarding-controller.js # First-time tour, What's New spotlight, Updater UI controller
│   ├── marquee.js            # Overflow scrolling for track banner & Compact Bar lines
│   ├── artwork-loader.js     # Safe async cover image loader (prevents stale track swaps)
│   ├── translation-pill.js   # Floating "Translating lyrics..." status pill
│   ├── continuous-suites.js  # Client-side helper for gapless album transitions
│   ├── changelog.js          # In-app changelog modal renderer
│   └── assets/               # Icons and language flag SVGs
├── data/                     # Static data registries (keep logic out of here)
│   ├── changelog-data.js     # In-app release history (keep in sync with CHANGELOG.md)
│   ├── continuous-suites.js  # Verified gapless/continuous album track pairs
│   ├── japanese-lyric-overrides.js # Reading overrides for tricky kanji
│   ├── kanji-fallback.js     # Fallback kanji mappings
│   ├── lyric-expressions.js  # Phrase/expression translation overrides
│   └── themes.js             # Theme definitions
├── build/                    # App icons (create-icon.ps1, icon.ico, icon.png)
├── test/                     # Node assert test scripts (no Jest/Mocha required)
└── docs/                     # Local planning docs (gitignored)
```

### Runtime Flow
1. `MediaWatcher` polls the active player every `800ms` and emits `track-change` / `playback-state`.
2. `main.js` fetches lyrics (`LyricsService`) and metadata/cover (`CoverService`, passing `durationSec`) **in parallel** so lyrics appear ASAP without waiting on Deezer/iTunes.
3. If `CoverService` enriches the artist credit (e.g. `Michael Jackson` → `Michael Jackson, Justin Timberlake`), `main.js` automatically re-queries LRCLIB to replace any mismatched solo-tagged lyrics.
4. `LyricsEnricher` adds pronunciation and translation (streaming translations back asynchronously via `lyrics-translation-updated`).
5. Renderer (`src/app.js`) drives both the windowed view (`LyricsSyncEngine`) and Compact Bar (`#dynamic-island-bar`).

---

## 2. Config & Cache Locations

All runtime state lives under Electron's `userData` directory (`%APPDATA%\lyrics-float\` on Windows):

- `config.json` — user settings (auto-migrated when new keys are added to `ConfigStore` defaults).
- `cache\lyrics\` — cached LRCLIB JSON payloads keyed by normalized `title___artist` MD5 hash.
- `cache\translations\` — cached line translations.
- `cache\covers\` — cached cover/metadata responses.

### Key `config.json` Fields
| Key | Default | Notes |
| :--- | :--- | :--- |
| `alwaysOnTop` | `true` | Keeps window floating above other apps |
| `compactMode` | `false` | Remembers Compact Bar mode |
| `bounds` | `{ x: null, y: null, width: 480, height: 560 }` | Normal window bounds (`min 280×320`) |
| `compactBounds` | `{ x: null, y: null, width: 460, height: 58 }` | Compact Bar bounds (`min 300×56`, `max 960×84`) |
| `trackOffsets` | `{}` | Per-track timing offset in ms (`{ [trackKey]: offsetMs }`), deleted when `0` |
| `trackLineOffsets` | `{}` | Per-line offsets in ms (`{ [trackKey]: { [idx]: offsetMs } }`), deleted when `0` |
| `preferredMediaAppId` | `null` | `null` = Auto, or GSMTC `SourceAppUserModelId` |
| `scrubberStyle` | `'line'` | `'line' \| 'squiggly' \| 'visualizer'` |
| `theme` | `'theme-nordic-frost'` | Body theme class |
| `originalFontSize` / `subtextFontSize` | `18` / `11` | Lyric font sizes in px |
| `showRomaji` / `showTranslation` | `true` / `true` | Subtitle display toggles |
| `targetLanguage` | `'en'` | Translation target ISO code |
| `enabledTranslateLanguages` | 14 languages | Languages eligible for translation |
| `hasSeenOnboarding` / `lastSeenVersion` | `false` / `null` | Controls first-time tour and What's New spotlight |

---

## 3. IPC Surface (`preload.js` → `window.lyricsFloatAPI`)

| Method | Direction | Purpose |
| :--- | :--- | :--- |
| `getCurrentState()` | Invoke | Returns `{ playbackState, lyrics, appVersion, config }` on startup |
| `getConfig()` / `saveConfig(key, value)` | Invoke | Reads/writes `config.json` |
| `setTargetLanguage(lang)` / `setEnabledLanguages(list)` | Invoke | Updates translation settings & re-enriches active track |
| `setAlwaysOnTop(flag)` | Invoke | Toggles pin state |
| `setCompactMode(enabled)` | Invoke | Switches normal ↔ Compact Bar window bounds and blur |
| `setTrackOffset(trackKey, offsetMs)` | Invoke | Saves whole-track sync offset (`±5000ms`, `100ms` steps) |
| `setTrackLineOffset(trackKey, idx, offsetMs)` | Invoke | Saves per-line sync offset (`±5000ms`, `100ms` steps) |
| `listMediaSessions()` | Invoke | Returns active allowed GSMTC players |
| `setPreferredMediaApp(appId)` | Invoke | Pins a player (`null` for Auto) & triggers immediate poll |
| `seekPlayback(positionMs)` / `controlPlayback(action)` | Invoke | Controls the active/pinned media player |
| `retryLyrics()` / `clearCache()` | Invoke | Clears track cache (or all caches) and re-fetches |
| `checkForUpdates()` / `downloadAndInstallUpdate(payload)` | Invoke | Checks GitHub Releases & downloads/launches installer |
| `minimizeWindow()` / `closeWindow()` / `openExternal(url)` | Invoke | Window controls & safe external links |
| `onPlaybackState`, `onTrackChanging`, `onLyricsLoaded`, `onLyricsTranslationUpdated`, `onCompactModeChanged`, `onUpdateDownloadProgress` | Event | Main → Renderer push events |

---

## 4. Branching Strategy & Git Workflow

We use a lightweight **Git Flow** model:

| Branch | Purpose | Tagged? |
| :--- | :--- | :--- |
| `main` | Stable, released versions only. Never push WIP directly here. | Yes (`vX.Y.Z`) |
| `develop` | Staging branch where finished features & fixes gather for testing. | Optional (`vX.Y.Z-beta.*`) |
| `release/vX.Y.Z` | Optional temporary QA branch cut from `develop` before merging to `main`. | Deleted after merge |
| `feat/<short-name>` | New feature work branched off `develop`. | No |
| `fix/<short-name>` | Bug fixes branched off `develop`. | No |
| `hotfix/<short-name>` | Urgent fix branched off `main` (merge back into both `main` & `develop`). | Yes (patch tag) |
| `refactor/<short-name>` | Restructuring with no behavior change. | No |
| `chore/<short-name>` | Changelogs, onboarding copy, config, deps, build tooling. | No |
| `test/<short-name>` / `ci/<short-name>` | Test suites or GitHub Actions workflows. | No |

### Day-to-Day Loop
```powershell
git checkout develop
git pull origin develop
git checkout -b feat/my-feature

# ... make changes, run checks/tests ...

git add -A
git commit -m "feat(scope): short imperative summary"
git push -u origin feat/my-feature
```
Merge back into `develop` via Pull Request (or `git merge --no-ff feat/my-feature`), then delete the task branch.

### Commit Message Prefixes
Use Conventional Commits: `feat`, `fix`, `refactor`, `chore`, `docs`, `test`, `build`, `ci`.  
Release commits on `main` follow the repo convention:
`released vX.Y.Z (yymmdd): short comma-separated highlights`

---

## 5. Versioning Scheme (Minute-Level Dev Builds)

Follow SemVer pre-release ordering so `npm`, `electron-builder`, and GitHub Releases sort every build chronologically:

```text
1.2.4  <  1.3.0-dev.2612231244  <  1.3.0-dev.2612231510  <  1.3.0-beta.1  <  1.3.0-rc.1  <  1.3.0
```

| Stage | Format | Example | Where it lives |
| :--- | :--- | :--- | :--- |
| **Dev (daily work)** | `X.Y.Z-dev.yymmddHHmm+<hash>` | `1.3.0-dev.2612231244+a1b2c3d` | `develop` / `feat/*` |
| **Beta (OS testing)** | `X.Y.Z-beta.N` | `1.3.0-beta.1` | Pre-release tag on GitHub |
| **Release Candidate** | `X.Y.Z-rc.N` | `1.3.0-rc.1` | `release/vX.Y.Z` |
| **Stable Release** | `X.Y.Z` | `1.3.0` | `main` (`v1.3.0` tag) |

### Timestamp Breakdown (`yymmddHHmm`)
- `yy` — 2-digit year (`26`)
- `MM` — 2-digit month (`12`)
- `dd` — 2-digit day (`23`)
- `HH` — 24-hour hour (`12`)
- `mm` — minute (`44`)
- `+<hash>` — short Git commit SHA (`git rev-parse --short HEAD`), ignored by SemVer precedence so it never breaks ordering while pinpointing the exact commit.

### Avoid Version-Bump Commit Noise
Keep `package.json` at `X.Y.Z-dev.0` while working on `develop`, and stamp builds dynamically instead of bumping `package.json` on every PR.

**Package a timestamped dev build (PowerShell):**
```powershell
$stamp = Get-Date -Format "yyMMddHHmm"
$hash = (git rev-parse --short HEAD).Trim()
npx electron-builder --win -c.extraMetadata.version="1.3.0-dev.$stamp+$hash"
```

### Places Where Version Strings Live
Update all of these when cutting a milestone/stable release:
1. `package.json` → `"version"`
2. `services/lyrics-service.js` → `LRCLIB_USER_AGENT`
3. `src/index.html` → `#onboarding-version-pill`, `#whats-new-version-pill`, `.about-badge`
4. `src/onboarding-controller.js` → fallback `appVersion`
5. `CHANGELOG.md` and `data/changelog-data.js` (`yymmdd` format)

---

## 6. Local Development & Debugging

> **PowerShell 5.1 note:** Windows PowerShell 5.1 does not support `&&` or `||`. Chain commands with `;` and inspect `$LASTEXITCODE`.

```powershell
# Install dependencies
npm install

# Launch app normally
npm start

# Launch and force first-time onboarding tour (resets preview without overwriting real theme/scrubber)
npm start -- --first-time

# Check JS syntax across core files
node --check main.js; node --check preload.js; node --check services/config-store.js; node --check services/media-watcher.js; node --check src/lyrics-sync.js; node --check src/onboarding-controller.js; node --check src/app.js; node --check data/changelog-data.js

# Parse-check PowerShell scripts
foreach ($s in 'services/get-media.ps1','services/seek-media.ps1','services/control-media.ps1','services/set-blur.ps1') {
  $e = $null
  [System.Management.Automation.Language.Parser]::ParseFile((Resolve-Path $s), [ref]$null, [ref]$e) | Out-Null
  if ($e.Count -gt 0) { Write-Error "$s : $e" } else { Write-Host "OK $s" }
}
```

### Resetting Local State While Debugging
- **Force reload lyrics for a track:** Use the retry button (or delete the matching MD5 JSON in `%APPDATA%\lyrics-float\cache\lyrics\`).
- **Clear all caches:** Settings → Clear Cache.
- **Inspect/edit config:** `%APPDATA%\lyrics-float\config.json` (close the app first so it isn't overwritten on exit).

---

## 7. Testing Guide

All tests use Node's built-in `assert` module.

| Test | Command | Network? | What it covers |
| :--- | :--- | :--- | :--- |
| Full suite | `npm test` | Mixed | Runs all repo tests sequentially (uses `&&` — run in Git Bash/cmd or individually in PS) |
| Sync & per-line offsets | `node test/lyrics-offset.test.js` | Offline | Track/line offset math, clamping, collision protection, `ConfigStore` migration |
| Sync engine | `node test/lyrics-sync.test.js` | Offline | Active line tracking, breaks, scroll drift, `durationMs`/`remainingMs` |
| Marquee pacing | `node test/marquee.test.js` | Offline | Track banner & Compact Bar scroll timing math |
| Artwork loader | `node test/artwork-loader.test.js` | Offline | Prevents stale cover art overwriting newer tracks |
| Media filter (Win) | `node test/media-source-filter.test.js` | Local GSMTC | Allowed/blocked apps, live PowerShell poll, CP437 mojibake fix |
| Cover & disambiguation | `node test/cover-service.test.js` | Live API | Deezer/iTunes artwork, explicit detection, duration-based duet/solo matching |
| Transliteration / Translation / Multi-lang | `node test/transliteration.test.js`, `test/translation.test.js`, `test/multi-language.test.js` | Live API (translation) | Romaji/Pinyin/Korean + translation accuracy |
| Integration / Mid-song | `node test/integration.test.js`, `test/mid-song-lyrics-fetch.test.js` | Live LRCLIB | End-to-end lyrics fetching, disk cache, 429 resilience |

---

## 8. Common Recipes & Codebase Gotchas

### Recipes
- **Adding a config key:** Add the default to `ConfigStore` constructor in `services/config-store.js`. `load()` automatically migrates existing `config.json` files.
- **Adding a theme:** Add CSS custom properties in `src/index.css` (`.theme-<name>`), register metadata in `data/themes.js`, and keep spacing/radius on `:root` tokens (`--space-*`, `--radius-*`).
- **Adding a continuous album transition:** Update `data/continuous-suites.js` (no engine code changes needed).
- **Updating release notes:** Update **both** `CHANGELOG.md` and `data/changelog-data.js` together (keep copy concise and user-facing, not overly technical).

### Gotchas (Learned the Hard Way)
- **`-webkit-app-region: drag` swallows mouse events:** Never put `drag` on a container that needs `:hover`, `click`, or `dblclick` in Electron. Scope `drag` strictly to non-interactive text regions and set `no-drag` on buttons/artwork/scrubbers.
- **Enriched line text lives in `line.original`:** Always read `line.original || line.text || ''` — raw LRC lines use `.text`, enriched lines use `.original`.
- **`.island-lyric-track` ghost height:** Keep `display: flex; font-size: 0; line-height: 1;` on `.island-lyric-track`, and scope `:has(.hidden)` selectors to specific text classes so hiding `#island-status-ring` doesn't hide lyrics.
- **`transform: scale(0.98)` + `will-change` blurs inactive text:** Keep inactive `.lyric-line` at `scale(1)` so Chromium renders text sharply.
- **Vertical flex collapses `flex: 1` scrubber height:** Inside a `flex-direction: column` row, use `flex: none; width: 100%` on progress containers.
- **Hidden viewport resets scroll:** Compact Bar hides `.lyrics-viewport` (`display: none`), zeroing `scrollHeight`/`clientHeight`. Always re-sync and snap `scrollToIndex(activeIndex, true)` on a `requestAnimationFrame` when returning to windowed mode.
- **Cross-platform `setMaximumSize`:** `setMaximumSize(0, 0)` only means "unlimited" on Windows — on macOS/Linux it locks the window size.
- **Windows `dist/win-unpacked` lock:** Close any running `LyricsFloat.exe` before running `npm run dist:all`.

---

## 9. Release Checklist (When Ready)

1. Confirm all feature/fix PRs are merged into `develop` and `npm test` + syntax checks pass.
2. Bump all 5 version locations listed in Section 5 (remove `-dev.*` / `-beta.*` for stable).
3. Update `CHANGELOG.md` and `data/changelog-data.js` with final `yymmdd` date.
4. Merge `develop` → `main` (via PR or `release/vX.Y.Z`).
5. Tag and push on `main`:
   ```powershell
   git tag v1.3.0
   git push origin main v1.3.0
   ```
6. Build Windows installers and publish GitHub Release:
   ```powershell
   npm run dist:all
   gh release create v1.3.0 "dist\LyricsFloat Setup 1.3.0.exe" "dist\LyricsFloat-1.3.0-Portable.exe" --title "LyricsFloat v1.3.0" --notes-file path\to\notes.md --latest
   ```
7. For **Beta pre-releases** (e.g. macOS/Linux), tag `v1.3.0-beta.1` and use `--prerelease` instead of `--latest`.
