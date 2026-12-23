const assert = require('assert');
const { selectReleaseAsset, compareVersions } = require('../services/updater-service');

// Core semver + prerelease ordering: dev < beta < rc < stable
assert.strictEqual(compareVersions('1.3.0', '1.3.0-beta.1'), 1);
assert.strictEqual(compareVersions('1.3.0-beta.2', '1.3.0-beta.1'), 1);
assert.strictEqual(compareVersions('1.3.0-beta.1', '1.2.4'), 1);
assert.strictEqual(compareVersions('1.3.0-beta.1', '1.3.0-beta.1'), 0);
assert.strictEqual(compareVersions('1.3.0-beta.1', '1.3.0'), -1);

// Channel precedence and build metadata handling
assert.strictEqual(compareVersions('1.3.0-dev.2612231200+abc1234', '1.3.0-beta.1'), -1);
assert.strictEqual(compareVersions('1.3.0-beta.1', '1.3.0-dev.2612231200+abc1234'), 1);
assert.strictEqual(compareVersions('1.3.0-beta.2', '1.3.0-rc.1'), -1);
assert.strictEqual(compareVersions('1.3.0-rc.1', '1.3.0'), -1);
assert.strictEqual(compareVersions('1.3.0-dev.2612231205+def', '1.3.0-dev.2612231200+abc'), 1);
assert.strictEqual(compareVersions('1.3.0-dev.2612231200+abc', '1.3.0-dev.2612231200+xyz'), 0);
assert.strictEqual(compareVersions('v1.3.0', '1.3.0'), 0);

const assets = [
  { name: 'LyricsFloat Setup 1.3.0.exe', browser_download_url: 'https://example.com/setup.exe', size: 100 },
  { name: 'LyricsFloat-1.3.0-Portable.exe', browser_download_url: 'https://example.com/portable.exe', size: 100 },
  { name: 'LyricsFloat-1.3.0-beta.1-arm64.dmg', browser_download_url: 'https://example.com/arm64.dmg', size: 100 },
  { name: 'LyricsFloat-1.3.0-beta.1-x64.dmg', browser_download_url: 'https://example.com/x64.dmg', size: 100 },
  { name: 'LyricsFloat-1.3.0-beta.1-x86_64.AppImage', browser_download_url: 'https://example.com/x64.AppImage', size: 100 },
  { name: 'LyricsFloat-1.3.0-beta.1-arm64.AppImage', browser_download_url: 'https://example.com/arm64.AppImage', size: 100 },
  { name: 'lyricsfloat_1.3.0-beta.1_amd64.deb', browser_download_url: 'https://example.com/amd64.deb', size: 100 }
];

assert.strictEqual(selectReleaseAsset(assets, 'win32', 'x64').name, 'LyricsFloat Setup 1.3.0.exe');
assert.strictEqual(selectReleaseAsset(assets, 'darwin', 'arm64').name, 'LyricsFloat-1.3.0-beta.1-arm64.dmg');
assert.strictEqual(selectReleaseAsset(assets, 'darwin', 'x64').name, 'LyricsFloat-1.3.0-beta.1-x64.dmg');
assert.strictEqual(selectReleaseAsset(assets, 'linux', 'x64').name, 'LyricsFloat-1.3.0-beta.1-x86_64.AppImage');
assert.strictEqual(selectReleaseAsset(assets, 'linux', 'arm64').name, 'LyricsFloat-1.3.0-beta.1-arm64.AppImage');
assert.strictEqual(selectReleaseAsset([{ name: 'lyricsfloat_1.3.0-beta.1_amd64.deb', browser_download_url: 'https://example.com/amd64.deb', size: 100 }], 'linux', 'x64').name, 'lyricsfloat_1.3.0-beta.1_amd64.deb');
assert.strictEqual(selectReleaseAsset([], 'linux', 'x64'), null);
assert.strictEqual(selectReleaseAsset(assets, 'freebsd', 'x64'), null);

console.log('UpdaterService asset selection tests passed!');
