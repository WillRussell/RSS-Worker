const assert = require('node:assert/strict');
const { before, after, test } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { getVideoInfo } = require('../utilities/getVideoInfo');
const { formatDuration } = require('../utilities/formatDuration');
const { decodeCharCodes } = require('../helpers');

let fixtureDir;
const originalPath = process.env.PATH;
const originalCwd = process.cwd();

before(() => {
  fixtureDir = fs.mkdtempSync(path.join(os.tmpdir(), 'podcastify-test-'));
  // A local executable exercises the real argument passing and JSON parsing.
  fs.writeFileSync(path.join(fixtureDir, 'yt-dlp'), `#!${process.execPath}
const fs = require('node:fs');
const path = require('node:path');
const args = process.argv.slice(2);
fs.writeFileSync(path.join(__dirname, 'args.json'), JSON.stringify(args));
// Audio downloads (-x) only need their arguments recorded.
if (args.includes('-x')) process.exit(0);
if (!args.includes('--dump-single-json')) {
  console.error('Expected native JSON output');
  process.exit(1);
}
process.stdout.write(fs.readFileSync(path.join(__dirname, 'metadata.json')));
`, { mode: 0o755 });
  process.env.PATH = `${fixtureDir}${path.delimiter}${originalPath}`;
  process.chdir(fixtureDir);
});

after(() => {
  process.chdir(originalCwd);
  process.env.PATH = originalPath;
  fs.rmSync(fixtureDir, { recursive: true, force: true });
});

function setMetadata(info) {
  fs.writeFileSync(path.join(fixtureDir, 'metadata.json'), JSON.stringify(info));
}

test('X broadcast metadata without duration remains usable', async () => {
  setMetadata({
    id: '1nKOLQMXEOlGR',
    title: 'ED ZITRON: ANTHROPIC IPO IS A SCAM',
    uploader: 'Mo',
    upload_date: '20261029',
  });
  const info = await getVideoInfo('https://x.com/i/broadcasts/1nKOLQMXEOlGR');
  assert.equal(info.id, '1nKOLQMXEOlGR');
  assert.equal(info.upload_date, '10-29-2026');
  assert.equal(info.duration, 'Unknown');
});

test('YouTube metadata keeps its existing values', async () => {
  setMetadata({
    id: 'youtube-id', title: 'A title | with Unicode 🐺', uploader: 'Channel',
    upload_date: '20260102', duration: 3723, duration_string: '1:02:03',
  });
  const url = 'https://www.youtube.com/watch?v=youtube-id&list=example';
  assert.deepEqual(await getVideoInfo(url), {
    id: 'youtube-id', title: 'A title | with Unicode 🐺', uploader: 'Channel',
    upload_date: '01-02-2026', duration: '1:02:03',
  });
  const args = JSON.parse(fs.readFileSync(path.join(fixtureDir, 'args.json')));
  assert.equal(args.at(-1), url);
  assert.ok(args.includes('--no-playlist'));
});

test('null or absent metadata uses strings safe for S3 encoding', async () => {
  setMetadata({ duration: null, upload_date: null });
  assert.deepEqual(await getVideoInfo('https://example.com/video'), {
    id: 'Unknown', title: 'Untitled episode', uploader: 'Unknown',
    upload_date: 'Unknown', duration: 'Unknown',
  });
  setMetadata({ duration: 65.9 });
  assert.equal((await getVideoInfo('https://example.com/video')).duration, '1:05');
});

test('invalid metadata rejects the promise instead of throwing in a callback', async () => {
  fs.writeFileSync(path.join(fixtureDir, 'metadata.json'), '{"duration":NA}');
  await assert.rejects(getVideoInfo('https://example.com/video'), SyntaxError);
});

test('duration formatting handles hours, zero, and unavailable values', () => {
  assert.equal(formatDuration(3723.9), '1:02:03');
  assert.equal(formatDuration('65.9'), '1:05');
  assert.equal(formatDuration(0), '0:00');
  for (const value of [undefined, null, '', 'NA', -1, Infinity]) {
    assert.equal(formatDuration(value), null);
  }
});

test('missing duration is measured from extracted audio before S3 upload', async (t) => {
  const AWS = require('aws-sdk');
  let uploaded;
  t.mock.method(AWS.S3.prototype, 'upload', (params) => {
    uploaded = params;
    return {
      on() {},
      send(callback) { callback(null, { Key: params.Key }); },
    };
  });
  fs.mkdirSync('downloads');
  execFileSync('ffmpeg', [
    '-v', 'error', '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=mono',
    '-t', '2', '-c:a', 'aac', 'downloads/Broadcast.m4a',
  ]);
  const { uploadPodcast } = require('../utilities/uploadPodcast');
  await uploadPodcast({ id: 'broadcast-id', duration: 'Unknown' });
  assert.equal(decodeCharCodes(uploaded.Metadata.duration), '0:02');
  assert.equal(decodeCharCodes(uploaded.Metadata.video_id), 'broadcast-id');
  assert.equal(decodeCharCodes(uploaded.Metadata.upload_date), 'Unknown');
  assert.equal(uploaded.ContentType, 'audio/mp4');
});

test('measured audio duration wins over the uncut video metadata', async (t) => {
  const AWS = require('aws-sdk');
  let uploaded;
  t.mock.method(AWS.S3.prototype, 'upload', (params) => {
    uploaded = params;
    return {
      on() {},
      send(callback) { callback(null, { Key: params.Key }); },
    };
  });
  const { uploadPodcast } = require('../utilities/uploadPodcast');
  await uploadPodcast({ id: 'youtube-id', duration: '1:00:00' });
  assert.equal(decodeCharCodes(uploaded.Metadata.duration), '0:02');
});

test('audio probing errors stop publication before any S3 upload', async (t) => {
  const AWS = require('aws-sdk');
  const upload = t.mock.method(AWS.S3.prototype, 'upload', () => {
    assert.fail('Audio with an unreadable duration must not be uploaded');
  });
  fs.writeFileSync('downloads/Broadcast.m4a', 'invalid audio');
  const { uploadPodcast } = require('../utilities/uploadPodcast');
  await assert.rejects(uploadPodcast({ id: 'broadcast-id' }), /ffprobe/);
  assert.equal(upload.mock.callCount(), 0);
});

test('audio probing errors fall back to a known metadata duration', async (t) => {
  const AWS = require('aws-sdk');
  let uploaded;
  t.mock.method(AWS.S3.prototype, 'upload', (params) => {
    uploaded = params;
    return {
      on() {},
      send(callback) { callback(null, { Key: params.Key }); },
    };
  });
  fs.writeFileSync('downloads/Broadcast.m4a', 'invalid audio');
  const { uploadPodcast } = require('../utilities/uploadPodcast');
  await uploadPodcast({ id: 'youtube-id', duration: '1:02:03' });
  assert.equal(decodeCharCodes(uploaded.Metadata.duration), '1:02:03');
});

test('SponsorBlock removes ads and filler by default and can be configured', () => {
  const { getSponsorBlockArgs } = require('../utilities/downloadVideo');
  assert.deepEqual(getSponsorBlockArgs({}), [
    '--sponsorblock-remove',
    'sponsor,selfpromo,intro,outro,preview,interaction',
  ]);
  assert.deepEqual(
    getSponsorBlockArgs({ SPONSORBLOCK_REMOVE: ' sponsor,selfpromo ' }),
    ['--sponsorblock-remove', 'sponsor,selfpromo'],
  );
  for (const value of ['', 'none', 'OFF', '  ']) {
    assert.deepEqual(getSponsorBlockArgs({ SPONSORBLOCK_REMOVE: value }), []);
  }
});

test('podcastify reads --full on either side of the URL', () => {
  const { parsePodcastifyArgs } = require('../utilities/parseCliArgs');
  const url = 'https://www.youtube.com/watch?v=youtube-id';
  assert.deepEqual(parsePodcastifyArgs([url]), { url, full: false });
  assert.deepEqual(parsePodcastifyArgs(['--full', url]), { url, full: true });
  assert.deepEqual(parsePodcastifyArgs([url, '--full']), { url, full: true });
});

test('podcastify rejects a missing URL, extra URLs, and unknown flags', () => {
  const { parsePodcastifyArgs } = require('../utilities/parseCliArgs');
  const url = 'https://www.youtube.com/watch?v=youtube-id';
  assert.throws(() => parsePodcastifyArgs([]), /^Error: Usage: node podcastify \[--full\]/);
  assert.throws(() => parsePodcastifyArgs(['--full']), /Usage/);
  assert.throws(() => parsePodcastifyArgs([url, url]), /Usage/);
  assert.throws(
    () => parsePodcastifyArgs(['--ful', url]),
    (error) => error.message === "Unknown option '--ful'.\nUsage: node podcastify [--full] <video-url>",
  );
});

test('downloads pass SponsorBlock removal unless it is skipped with --full', async () => {
  const { downloadVideo } = require('../utilities/downloadVideo');
  const original = process.env.SPONSORBLOCK_REMOVE;
  delete process.env.SPONSORBLOCK_REMOVE;
  const readArgs = () => JSON.parse(fs.readFileSync(path.join(fixtureDir, 'args.json')));
  try {
    await downloadVideo('https://www.youtube.com/watch?v=youtube-id');
    assert.ok(readArgs().includes('--sponsorblock-remove'));

    await downloadVideo('https://www.youtube.com/watch?v=youtube-id', { sponsorBlock: false });
    assert.ok(!readArgs().includes('--sponsorblock-remove'));
    assert.equal(readArgs().at(-1), 'https://www.youtube.com/watch?v=youtube-id');
  } finally {
    if (original === undefined) delete process.env.SPONSORBLOCK_REMOVE;
    else process.env.SPONSORBLOCK_REMOVE = original;
  }
});
