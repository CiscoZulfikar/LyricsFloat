const fs = require('fs');
const path = require('path');

const GITHUB_RELEASES_LATEST_URL = 'https://api.github.com/repos/CiscoZulfikar/LyricsFloat/releases/latest';
const GITHUB_RELEASES_LIST_URL = 'https://api.github.com/repos/CiscoZulfikar/LyricsFloat/releases?per_page=15';

const PRERELEASE_CHANNEL_RANK = {
  alpha: 0,
  dev: 1,
  beta: 2,
  rc: 3
};

function parseVersionParts(v) {
  const withoutBuild = String(v || '').replace(/^v/i, '').trim().split('+')[0];
  const dashIndex = withoutBuild.indexOf('-');
  const corePart = dashIndex === -1 ? withoutBuild : withoutBuild.slice(0, dashIndex);
  const prePart = dashIndex === -1 ? '' : withoutBuild.slice(dashIndex + 1).trim();
  const core = corePart.split('.').map(n => parseInt(n, 10) || 0);

  if (!prePart) {
    return { core, isPre: false, channelRank: Infinity, preName: '', preNum: 0 };
  }

  const channelMatch = prePart.match(/^([a-z]+)/i);
  const preName = channelMatch ? channelMatch[1].toLowerCase() : '';
  const channelRank = Object.prototype.hasOwnProperty.call(PRERELEASE_CHANNEL_RANK, preName)
    ? PRERELEASE_CHANNEL_RANK[preName]
    : 1;
  const numMatch = prePart.match(/\d+/);
  const preNum = numMatch ? parseInt(numMatch[0], 10) || 0 : 0;

  return { core, isPre: true, channelRank, preName, preNum };
}

function compareVersions(a, b) {
  const va = parseVersionParts(a);
  const vb = parseVersionParts(b);
  const len = Math.max(va.core.length, vb.core.length);
  for (let i = 0; i < len; i++) {
    const na = va.core[i] || 0;
    const nb = vb.core[i] || 0;
    if (na > nb) return 1;
    if (na < nb) return -1;
  }
  if (!va.isPre && vb.isPre) return 1;
  if (va.isPre && !vb.isPre) return -1;
  if (va.isPre && vb.isPre) {
    if (va.channelRank > vb.channelRank) return 1;
    if (va.channelRank < vb.channelRank) return -1;
    if (va.preNum > vb.preNum) return 1;
    if (va.preNum < vb.preNum) return -1;
  }
  return 0;
}

function selectReleaseAsset(assets, platform = process.platform, arch = process.arch) {
  if (!Array.isArray(assets) || assets.length === 0) return null;

  if (platform === 'win32') {
    const setupExe = assets.find(a => /\.exe$/i.test(a.name) && !/portable/i.test(a.name));
    return setupExe || assets.find(a => /\.exe$/i.test(a.name)) || null;
  }

  if (platform === 'darwin') {
    const dmgs = assets.filter(a => /\.dmg$/i.test(a.name));
    const archRe = arch === 'arm64' ? /arm64|aarch64/i : /x64|x86_64|intel/i;
    return dmgs.find(a => archRe.test(a.name)) ||
      dmgs.find(a => /universal/i.test(a.name)) ||
      dmgs[0] ||
      null;
  }

  if (platform === 'linux') {
    const appImages = assets.filter(a => /\.AppImage$/i.test(a.name));
    const archRe = arch === 'arm64' ? /arm64|aarch64/i : /x86_64|amd64|x64/i;
    const matchedAppImage = appImages.find(a => archRe.test(a.name)) || appImages[0];
    if (matchedAppImage) return matchedAppImage;
    const debs = assets.filter(a => /\.deb$/i.test(a.name));
    return debs.find(a => archRe.test(a.name)) || debs[0] || null;
  }

  return null;
}

class UpdaterService {
  async checkForUpdates(currentVersion, platform = process.platform, arch = process.arch) {
    const includePrereleases = platform !== 'win32' || /-(?:alpha|dev|beta|rc)\b/i.test(String(currentVersion || ''));
    const url = includePrereleases ? GITHUB_RELEASES_LIST_URL : GITHUB_RELEASES_LATEST_URL;
    const res = await fetch(url, {
      headers: {
        'User-Agent': `LyricsFloat/${currentVersion}`,
        'Accept': 'application/vnd.github+json'
      },
      signal: AbortSignal.timeout(8000)
    });

    if (!res.ok) {
      throw new Error(`GitHub API returned ${res.status}`);
    }

    const payload = await res.json();
    const candidates = Array.isArray(payload)
      ? payload.filter(r => r && !r.draft && selectReleaseAsset(r.assets, platform, arch))
      : [payload];

    candidates.sort((a, b) => compareVersions(
      (b.tag_name || '').replace(/^v/i, ''),
      (a.tag_name || '').replace(/^v/i, '')
    ));

    const release = candidates[0] || (Array.isArray(payload) ? payload[0] : payload) || {};
    const latestVersion = (release.tag_name || '').replace(/^v/i, '');
    const hasUpdate = Boolean(latestVersion) && compareVersions(latestVersion, currentVersion) > 0;

    const assets = Array.isArray(release.assets) ? release.assets : [];
    const matched = selectReleaseAsset(assets, platform, arch);

    return {
      hasUpdate,
      currentVersion,
      latestVersion,
      releaseName: release.name || `v${latestVersion}`,
      releaseNotes: release.body || '',
      htmlUrl: release.html_url || '',
      downloadUrl: matched ? matched.browser_download_url : null,
      assetName: matched ? matched.name : null,
      size: matched ? matched.size : 0
    };
  }

  async downloadUpdate(downloadUrl, destPath, onProgress) {
    if (!downloadUrl) {
      throw new Error('No installer asset found for this platform in this release');
    }

    const res = await fetch(downloadUrl, {
      headers: { 'User-Agent': 'LyricsFloat-Updater' }
    });

    if (!res.ok || !res.body) {
      throw new Error(`Download failed (${res.status})`);
    }

    const totalBytes = parseInt(res.headers.get('content-length') || '0', 10);
    let receivedBytes = 0;

    const fileStream = fs.createWriteStream(destPath);
    const reader = res.body.getReader();

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        receivedBytes += value.byteLength;
        fileStream.write(Buffer.from(value));
        if (typeof onProgress === 'function') {
          const percent = totalBytes > 0 ? Math.min(100, Math.round((receivedBytes / totalBytes) * 100)) : 0;
          onProgress({ percent, receivedBytes, totalBytes });
        }
      }
    } finally {
      fileStream.end();
    }

    await new Promise((resolve, reject) => {
      fileStream.on('finish', resolve);
      fileStream.on('error', reject);
    });

    return destPath;
  }
}

module.exports = { UpdaterService, compareVersions, selectReleaseAsset };
