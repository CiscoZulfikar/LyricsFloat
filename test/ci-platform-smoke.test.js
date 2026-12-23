const assert = require('assert');
const { spawn, execSync } = require('child_process');

async function runDarwinSmoke() {
  const { DarwinMediaBackend } = require('../services/media-backends/darwin');
  const backend = new DarwinMediaBackend();

  // Executes real `osascript -l JavaScript` only for running players
  const sessions = await backend.fetchAllSessions();
  assert.ok(Array.isArray(sessions), 'Darwin fetchAllSessions must return an array');

  // Verify process-list check prevented auto-launching Spotify or Music on clean CI
  const runningProcs = execSync('pgrep -x "Spotify|Music" || true', { encoding: 'utf8' }).trim();
  assert.strictEqual(runningProcs, '', 'Polling must not auto-launch closed Spotify or Music');
  console.log('Real macOS osascript smoke test passed!');
}

async function runLinuxSmoke() {
  const { LinuxMediaBackend } = require('../services/media-backends/linux');

  // Spawn a real MPRIS2 D-Bus service on the current session bus using Python Gio (preinstalled on Ubuntu)
  const pyMock = `
import sys, signal
from gi.repository import Gio, GLib

XML = '''
<node>
  <interface name="org.mpris.MediaPlayer2.Player">
    <method name="Next"/>
    <method name="SetPosition">
      <arg type="o" name="TrackId" direction="in"/>
      <arg type="x" name="Position" direction="in"/>
    </method>
    <property name="PlaybackStatus" type="s" access="read"/>
    <property name="Metadata" type="a{sv}" access="read"/>
    <property name="Position" type="x" access="read"/>
  </interface>
</node>
'''
node_info = Gio.DBusNodeInfo.new_for_xml(XML)
loop = GLib.MainLoop()
state = {'pos': 12000000, 'next_called': False}

def on_method(conn, sender, path, iface, method, params, inv):
    if method == 'Next':
        state['next_called'] = True
        inv.return_value(None)
    elif method == 'SetPosition':
        state['pos'] = params.unpack()[1]
        inv.return_value(None)

def on_get_prop(conn, sender, path, iface, prop):
    if prop == 'PlaybackStatus':
        return GLib.Variant('s', 'Playing')
    if prop == 'Position':
        return GLib.Variant('x', state['pos'])
    if prop == 'Metadata':
        return GLib.Variant('a{sv}', {
            'mpris:trackid': GLib.Variant('o', '/org/mpris/track/42'),
            'mpris:length': GLib.Variant('t', 180000000),
            'xesam:title': GLib.Variant('s', 'Idol'),
            'xesam:artist': GLib.Variant('as', ['YOASOBI']),
            'xesam:album': GLib.Variant('s', 'THE BOOK 3'),
            'xesam:trackNumber': GLib.Variant('i', 1),
        })

def on_bus_acquired(conn, name):
    conn.register_object('/org/mpris/MediaPlayer2', node_info.interfaces[0], on_method, on_get_prop, None)

def on_name_acquired(conn, name):
    print('READY', flush=True)

Gio.bus_own_name(Gio.BusType.SESSION, 'org.mpris.MediaPlayer2.spotify', Gio.BusNameOwnerFlags.NONE, on_bus_acquired, on_name_acquired, None)
signal.signal(signal.SIGTERM, lambda *_: loop.quit())
loop.run()
`;

  const child = spawn('python3', ['-c', pyMock], { stdio: ['ignore', 'pipe', 'pipe'] });

  try {
    await new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('MPRIS mock D-Bus service did not become ready')), 5000);
      child.stdout.on('data', (chunk) => {
        if (chunk.toString().includes('READY')) {
          clearTimeout(t);
          resolve();
        }
      });
      child.stderr.on('data', (d) => process.stderr.write(d));
    });

    const backend = new LinuxMediaBackend();
    const sessions = await backend.listSessions();
    assert.strictEqual(sessions.length, 1);
    assert.strictEqual(sessions[0].appId, 'org.mpris.MediaPlayer2.spotify');
    assert.strictEqual(sessions[0].title, 'Idol');

    const track = await backend.poll(null);
    assert.strictEqual(track.Title, 'Idol');
    assert.strictEqual(track.Artist, 'YOASOBI');
    assert.strictEqual(track.PositionMs, 12000);
    assert.strictEqual(track.DurationMs, 180000);

    const seekOk = await backend.seek(45000, 'org.mpris.MediaPlayer2.spotify');
    assert.strictEqual(seekOk, true);

    const updated = await backend.poll('org.mpris.MediaPlayer2.spotify');
    assert.strictEqual(updated.PositionMs, 45000);

    const ctrlOk = await backend.control('Next', 'org.mpris.MediaPlayer2.spotify');
    assert.strictEqual(ctrlOk, true);

    console.log('Real Linux gdbus + MPRIS2 smoke test passed!');
  } finally {
    child.kill('SIGTERM');
  }
}

async function main() {
  if (process.platform === 'darwin') {
    await runDarwinSmoke();
  } else if (process.platform === 'linux') {
    await runLinuxSmoke();
  } else {
    console.log(`Skipping cross-OS smoke test on ${process.platform}.`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
