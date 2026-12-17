const fs = require('fs');
const path = require('path');

const GITHUB_RELEASES_LATEST_URL = 'https://api.github.com/repos/CiscoZulfikar/LyricsFloat/releases/latest';

function compareVersions(a, b) {
  const pa = String(a || '').replace(/^v/i, '').split('.').map(n => parseInt(n, 10) || 0);
  const pb = String(b || '').replace(/^v/i, '').split('.').map(n => parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const va = pa[i] || 0;
    const vb = pb[i] || 0;
    if (va > vb) return 1;
    if (va < vb) return -1;
  }
  return 0;
}

class UpdaterService {
  async checkForUpdates(currentVersion) {
    const res = await fetch(GITHUB_RELEASES_LATEST_URL, {
      headers: {
        'User-Agent': `LyricsFloat/${currentVersion}`,
        'Accept': 'application/vnd.github+json'
      },
      signal: AbortSignal.timeout(8000)
    });

    if (!res.ok) {
      throw new Error(`GitHub API returned ${res.status}`);
    }

    const release = await res.json();
    const latestVersion = (release.tag_name || '').replace(/^v/i, '');
    const hasUpdate = compareVersions(latestVersion, currentVersion) > 0;

    const assets = Array.isArray(release.assets) ? release.assets : [];
    const setupExe = assets.find(a => /\.exe$/i.test(a.name) && !/portable/i.test(a.name));
    const anyExe = setupExe || assets.find(a => /\.exe$/i.test(a.name));

    return {
      hasUpdate,
      currentVersion,
      latestVersion,
      releaseName: release.name || `v${latestVersion}`,
      releaseNotes: release.body || '',
      htmlUrl: release.html_url || '',
      downloadUrl: anyExe ? anyExe.browser_download_url : null,
      assetName: anyExe ? anyExe.name : null,
      size: anyExe ? anyExe.size : 0
    };
  }

  async downloadUpdate(downloadUrl, destPath, onProgress) {
    if (!downloadUrl) {
      throw new Error('No Windows installer asset found in this release');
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

module.exports = { UpdaterService, compareVersions };
