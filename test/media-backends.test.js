const assert = require('assert');
const { DarwinMediaBackend, selectTargetSession } = require('../services/media-backends/darwin');

async function runDarwinTests() {
  const sampleSessions = [
    {
      AppId: 'com.apple.Music',
      AppName: 'Apple Music',
      Title: 'Blinding Lights',
      Artist: 'The Weeknd',
      Album: 'After Hours',
      TrackNumber: 9,
      IsPlaying: false,
      PositionMs: 12000,
      DurationMs: 200040,
      Source: 'AppleScript'
    },
    {
      AppId: 'com.spotify.client',
      AppName: 'Spotify',
      Title: 'Shinunoga E-Wa',
      Artist: 'Fujii Kaze',
      Album: 'HELP EVER HURT NEVER',
      TrackNumber: 7,
      IsPlaying: true,
      PositionMs: 45123,
      DurationMs: 185000,
      Source: 'AppleScript'
    }
  ];

  // Prefers actively playing session when no preferredAppId is set
  const active = selectTargetSession(sampleSessions, null);
  assert.strictEqual(active.AppId, 'com.spotify.client');
  assert.strictEqual(active.SessionCount, 2);

  // Respects preferredAppId even when paused
  const preferred = selectTargetSession(sampleSessions, 'com.apple.Music');
  assert.strictEqual(preferred.AppId, 'com.apple.Music');
  assert.strictEqual(preferred.Title, 'Blinding Lights');

  // Injectable executor test for poll, listSessions, control, and seek
  const decodedCommands = [];
  const fakeExec = (cmd, _opts, cb) => {
    if (cmd.startsWith('ps -A')) {
      decodedCommands.push(cmd);
      cb(null, '/Applications/Spotify.app/Contents/MacOS/Spotify\n/System/Applications/Music.app/Contents/MacOS/Music\n', '');
      return;
    }
    const b64Match = cmd.match(/initWithBase64EncodedStringOptions\('([^']+)'/);
    const decoded = b64Match ? Buffer.from(b64Match[1], 'base64').toString('utf8') : cmd;
    decodedCommands.push(decoded);
    if (decoded.includes('__MODE__=poll')) {
      cb(null, JSON.stringify(sampleSessions), '');
    } else if (decoded.includes('__MODE__=control') || decoded.includes('__MODE__=seek')) {
      cb(null, 'true\n', '');
    } else {
      cb(null, '[]', '');
    }
  };

  const backend = new DarwinMediaBackend(fakeExec);
  const track = await backend.poll(null);
  assert.strictEqual(track.Title, 'Shinunoga E-Wa');
  assert.strictEqual(track.PositionMs, 45123);

  const list = await backend.listSessions();
  assert.strictEqual(list.length, 2);
  assert.strictEqual(list[0].appId, 'com.apple.Music');

  const ctrlOk = await backend.control('PlayPause', 'com.spotify.client');
  assert.strictEqual(ctrlOk, true);
  assert.ok(decodedCommands.some(c => c.includes('__MODE__=control') && c.includes('com.spotify.client')));

  const seekOk = await backend.seek(60500, 'com.spotify.client');
  assert.strictEqual(seekOk, true);
  assert.ok(decodedCommands.some(c => c.includes('__MODE__=seek') && c.includes('60.5')));

  console.log('DarwinMediaBackend tests passed!');
}

const {
  LinuxMediaBackend,
  parseBusNames,
  parseGVariantProps,
  isAllowedMprisApp,
  getFriendlyLinuxAppName
} = require('../services/media-backends/linux');

async function runLinuxTests() {
  const namesOut = "(['org.freedesktop.DBus', 'org.mpris.MediaPlayer2.spotify', 'org.mpris.MediaPlayer2.chromium.instance123', 'org.mpris.MediaPlayer2.discord'],)\n";
  const buses = parseBusNames(namesOut);
  assert.deepStrictEqual(buses, [
    'org.mpris.MediaPlayer2.spotify',
    'org.mpris.MediaPlayer2.chromium.instance123',
    'org.mpris.MediaPlayer2.discord'
  ]);

  const gvariantOut = `({'PlaybackStatus': <'Playing'>, 'Metadata': <{'mpris:trackid': <objectpath '/com/spotify/track/123'>, 'mpris:length': <uint64 215000000>, 'xesam:title': <'Pretender'>, 'xesam:artist': <['Official HIGE DANdism']>, 'xesam:album': <'Traveler'>, 'xesam:trackNumber': <2>}>, 'Position': <int64 42500000>},)`;
  const props = parseGVariantProps(gvariantOut);
  assert.strictEqual(props.title, 'Pretender');
  assert.strictEqual(props.artist, 'Official HIGE DANdism');
  assert.strictEqual(props.album, 'Traveler');
  assert.strictEqual(props.trackNumber, 2);
  assert.strictEqual(props.isPlaying, true);
  assert.strictEqual(props.durationMs, 215000);
  assert.strictEqual(props.positionMs, 42500);
  assert.strictEqual(props.trackId, '/com/spotify/track/123');

  assert.strictEqual(isAllowedMprisApp('org.mpris.MediaPlayer2.spotify', props), true);
  assert.strictEqual(isAllowedMprisApp('org.mpris.MediaPlayer2.discord', props), false);
  assert.strictEqual(isAllowedMprisApp('org.mpris.MediaPlayer2.chromium.instance123', { ...props, album: '' }), false);
  assert.strictEqual(isAllowedMprisApp('org.mpris.MediaPlayer2.chromium.instance123', props), true);
  assert.strictEqual(getFriendlyLinuxAppName('org.mpris.MediaPlayer2.spotify'), 'Spotify');
  assert.strictEqual(getFriendlyLinuxAppName('org.mpris.MediaPlayer2.chromium.instance123'), 'Chromium');

  // Double-quoted GVariant strings (gdbus uses double quotes when a value contains an apostrophe)
  const apostropheOut = `({'PlaybackStatus': <'Playing'>, 'Metadata': <{'mpris:trackid': <objectpath '/com/spotify/track/999'>, 'mpris:length': <uint64 186000000>, 'xesam:title': <"Don't Know Why">, 'xesam:artist': <["O'Shea", 'Norah Jones']>, 'xesam:album': <"Come Away With Me">}>, 'Position': <int64 1000000>},)`;
  const apoProps = parseGVariantProps(apostropheOut);
  assert.strictEqual(apoProps.title, "Don't Know Why");
  assert.strictEqual(apoProps.artist, "O'Shea, Norah Jones");
  assert.strictEqual(apoProps.album, 'Come Away With Me');

  const commands = [];
  const fakeExecFile = (bin, args, _opts, cb) => {
    const joined = `${bin} ${args.join(' ')}`;
    commands.push(joined);
    if (joined.includes('ListNames')) {
      cb(null, "(['org.mpris.MediaPlayer2.spotify'],)\n", '');
    } else if (joined.includes('Properties.GetAll')) {
      cb(null, gvariantOut, '');
    } else {
      cb(null, '()\n', '');
    }
  };

  const backend = new LinuxMediaBackend(fakeExecFile);
  const track = await backend.poll(null);
  assert.strictEqual(track.Title, 'Pretender');
  assert.strictEqual(track.Source, 'MPRIS2');

  const seekOk = await backend.seek(60000, 'org.mpris.MediaPlayer2.spotify');
  assert.strictEqual(seekOk, true);
  assert.ok(commands.some(c => c.includes('SetPosition') && c.includes('/com/spotify/track/123') && c.includes('60000000')));

  const ctrlOk = await backend.control('Next', 'org.mpris.MediaPlayer2.spotify');
  assert.strictEqual(ctrlOk, true);
  assert.ok(commands.some(c => c.includes('org.mpris.MediaPlayer2.Player.Next')));

  // Guard /NoTrack in seek
  const noTrackBackend = new LinuxMediaBackend((_bin, args, _opts, cb) => {
    const joined = args.join(' ');
    if (joined.includes('ListNames')) {
      cb(null, "(['org.mpris.MediaPlayer2.spotify'],)\n", '');
    } else {
      cb(null, `({'PlaybackStatus': <'Playing'>, 'Metadata': <{'mpris:trackid': <objectpath '/org/mpris/MediaPlayer2/TrackList/NoTrack'>, 'xesam:title': <'Test'>}>},)`, '');
    }
  });
  assert.strictEqual(await noTrackBackend.seek(5000, 'org.mpris.MediaPlayer2.spotify'), false);

  console.log('LinuxMediaBackend tests passed!');
}

runDarwinTests()
  .then(() => runLinuxTests())
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
