const { exec } = require('child_process');
const path = require('path');

const CP437_CHARS = 'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■\u00a0';
const CP437_BYTE_MAP = {};
for (let i = 0; i < CP437_CHARS.length; i++) {
  CP437_BYTE_MAP[CP437_CHARS[i]] = 0x80 + i;
}

function fixCP437Mojibake(str) {
  if (!str || typeof str !== 'string') return str;
  if (!/[│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌░▒▓σµτΦΘΩδ∞φε]/.test(str)) {
    return str;
  }
  try {
    const bytes = [];
    for (const ch of str) {
      if (CP437_BYTE_MAP[ch] !== undefined) {
        bytes.push(CP437_BYTE_MAP[ch]);
      } else {
        const code = ch.charCodeAt(0);
        if (code < 128) bytes.push(code);
        else return str;
      }
    }
    const decoded = Buffer.from(bytes).toString('utf8');
    if (!decoded.includes('\ufffd') && /[^\x00-\x7f]/.test(decoded)) {
      return decoded;
    }
  } catch (e) {}
  return str;
}

class WindowsMediaBackend {
  constructor() {
    const servicesDir = path.join(__dirname, '..');
    this.scriptPath = path.join(servicesDir, 'get-media.ps1').replace('app.asar', 'app.asar.unpacked');
    this.seekScriptPath = path.join(servicesDir, 'seek-media.ps1').replace('app.asar', 'app.asar.unpacked');
    this.controlScriptPath = path.join(servicesDir, 'control-media.ps1').replace('app.asar', 'app.asar.unpacked');
  }

  escapePsArg(val) {
    return String(val || '').replace(/'/g, "''");
  }

  listSessions() {
    return new Promise((resolve) => {
      const cmd = `powershell -NoProfile -ExecutionPolicy Bypass -Command "[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; & '${this.scriptPath}' -ListSessions"`;
      exec(cmd, { timeout: 3000, encoding: 'utf8' }, (err, stdout) => {
        if (err || !stdout || !stdout.trim()) {
          resolve([]);
          return;
        }
        try {
          const parsed = JSON.parse(stdout.trim());
          const list = Array.isArray(parsed) ? parsed : (parsed && parsed.AppId ? [parsed] : []);
          const sessions = list.map((s) => ({
            appId: s.AppId || '',
            appName: s.AppName || 'Media Player',
            title: fixCP437Mojibake(s.Title || ''),
            artist: fixCP437Mojibake(s.Artist || ''),
            isPlaying: Boolean(s.IsPlaying)
          })).filter((s) => s.appId);
          resolve(sessions);
        } catch (e) {
          resolve([]);
        }
      });
    });
  }

  control(mappedAction, preferredAppId = null) {
    return new Promise((resolve) => {
      const prefArg = preferredAppId ? ` -PreferredAppId '${this.escapePsArg(preferredAppId)}'` : '';
      const cmd = `powershell -NoProfile -ExecutionPolicy Bypass -Command "[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; & '${this.controlScriptPath}' -Action '${mappedAction}'${prefArg}"`;
      exec(cmd, { timeout: 2000, encoding: 'utf8' }, (err, stdout) => {
        if (err) {
          resolve(false);
          return;
        }
        const ok = stdout && stdout.toLowerCase().includes('true');
        resolve(Boolean(ok));
      });
    });
  }

  seek(positionMs, preferredAppId = null) {
    const target = Math.max(0, Math.round(Number(positionMs) || 0));
    return new Promise((resolve) => {
      const prefArg = preferredAppId ? ` -PreferredAppId '${this.escapePsArg(preferredAppId)}'` : '';
      const cmd = `powershell -NoProfile -ExecutionPolicy Bypass -Command "[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; & '${this.seekScriptPath}' -PositionMs ${target}${prefArg}"`;
      exec(cmd, { timeout: 2000, encoding: 'utf8' }, (err, stdout) => {
        if (err) {
          resolve(false);
          return;
        }
        const ok = stdout && stdout.toLowerCase().includes('true');
        resolve(Boolean(ok));
      });
    });
  }

  poll(preferredAppId = null) {
    return new Promise((resolve) => {
      const prefArg = preferredAppId ? ` -PreferredAppId '${this.escapePsArg(preferredAppId)}'` : '';
      const cmd = `powershell -NoProfile -ExecutionPolicy Bypass -Command "[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; & '${this.scriptPath}'${prefArg}"`;
      exec(cmd, { timeout: 2500, encoding: 'utf8' }, (err, stdout) => {
        if (err || !stdout || !stdout.trim()) {
          resolve(null);
          return;
        }
        try {
          const data = JSON.parse(stdout.trim());
          if (data && data.Title) {
            data.Title = fixCP437Mojibake(data.Title);
            data.Artist = fixCP437Mojibake(data.Artist);
            data.Album = fixCP437Mojibake(data.Album || '');
            resolve(data);
            return;
          }
        } catch (e) {}
        resolve(null);
      });
    });
  }
}

module.exports = { WindowsMediaBackend, fixCP437Mojibake };
