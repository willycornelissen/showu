'use strict';

const assert = require('assert');
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const math = require('../src/compositor-math');
const { buildOutputPath, formatFileSize } = require('../src/output-paths');
const { createStateIconPng } = require('../src/icons');
const { exportWebmToMp4 } = require('../src/exporter');

function runUnitTests() {
  // 1. Output dimension calculations (ultrawide 3440x1440 + odd sizes)
  const q1080 = math.computeOutputDimensions(3440, 1440, '1080p');
  assert.strictEqual(q1080.width % 2, 0, '1080p width must be even');
  assert.strictEqual(q1080.height % 2, 0, '1080p height must be even');
  assert.ok(q1080.width <= 1920 && q1080.height <= 1080, '1080p fits inside 1920x1080');
  assert.strictEqual(q1080.width, 1920);
  assert.strictEqual(q1080.height, 802);

  const q720 = math.computeOutputDimensions(3440, 1440, '720p');
  assert.strictEqual(q720.width, 1280);
  assert.strictEqual(q720.height, 534);

  const qNative = math.computeOutputDimensions(1921, 1081, 'native');
  assert.strictEqual(qNative.width, 1920);
  assert.strictEqual(qNative.height, 1080);

  // 2. Bubble geometry clamping & corner presets
  const bl = math.getCornerNormalizedPosition('bl');
  const gBl = math.computeBubbleGeometry(1920, 1080, {
    normX: bl.normX,
    normY: bl.normY,
    sizePreset: 'M',
  });
  assert.strictEqual(gBl.diameter, 216);
  assert.ok(gBl.cx - gBl.r >= gBl.pad, 'bubble left edge respects padding');
  assert.ok(gBl.cy + gBl.r <= 1080 - gBl.pad, 'bubble bottom edge respects padding');

  const gClamped = math.computeBubbleGeometry(1280, 720, {
    normX: 5,
    normY: -3,
    sizePreset: 'L',
  });
  assert.strictEqual(gClamped.cx, gClamped.maxX);
  assert.strictEqual(gClamped.cy, gClamped.minY);

  // 3. Webcam square crop
  const crop169 = math.computeWebcamCrop(1280, 720);
  assert.deepStrictEqual(crop169, { sx: 280, sy: 0, sSize: 720 });
  const crop43 = math.computeWebcamCrop(640, 480);
  assert.deepStrictEqual(crop43, { sx: 80, sy: 0, sSize: 480 });

  // 4. Duration formatting
  assert.strictEqual(math.formatDuration(0), '00:00');
  assert.strictEqual(math.formatDuration(65), '01:05');
  assert.strictEqual(math.formatDuration(3661), '01:01:01');

  // 5. Output path naming & collision incrementing
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'showu-path-test-'));
  try {
    const fixedDate = new Date(2026, 10, 28, 16, 45, 9);
    const p1 = buildOutputPath(tmpDir, fixedDate);
    assert.strictEqual(path.basename(p1), 'ShowU-2026-11-28_16-45-09.mp4');
    fs.writeFileSync(p1, 'stub');

    const p2 = buildOutputPath(tmpDir, fixedDate);
    assert.strictEqual(path.basename(p2), 'ShowU-2026-11-28_16-45-09-2.mp4');
    fs.writeFileSync(p2, 'stub');

    const p3 = buildOutputPath(tmpDir, fixedDate);
    assert.strictEqual(path.basename(p3), 'ShowU-2026-11-28_16-45-09-3.mp4');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  assert.strictEqual(formatFileSize(500), '500 B');
  assert.strictEqual(formatFileSize(1536), '1.5 KB');
  assert.strictEqual(formatFileSize(2 * 1024 * 1024), '2.0 MB');

  // 6. PNG icon generation
  const pngSig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  for (const state of ['idle', 'recording', 'paused', 'app']) {
    const size = state === 'app' ? 128 : 24;
    const png = createStateIconPng(state, size);
    assert.ok(png.subarray(0, 8).equals(pngSig), `${state} icon must have PNG signature`);
    assert.strictEqual(png.readUInt32BE(16), size, `${state} IHDR width`);
    assert.strictEqual(png.readUInt32BE(20), size, `${state} IHDR height`);
  }

  console.log('PASS: unit tests');
}

function probeFile(filePath) {
  const out = execFileSync(
    'ffprobe',
    ['-v', 'error', '-show_format', '-show_streams', '-of', 'json', filePath],
    { encoding: 'utf8' }
  );
  return JSON.parse(out);
}

async function runExporterIntegrationTests() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'showu-exp-test-'));
  try {
    // Test A: WebM with audio + intentionally odd video dimensions (641x361)
    const webmWithAudio = path.join(tmpDir, 'input-av.webm');
    const mp4WithAudio = path.join(tmpDir, 'output-av.mp4');

    execFileSync('ffmpeg', [
      '-y',
      '-f', 'lavfi', '-i', 'testsrc2=size=641x361:rate=30',
      '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000',
      '-t', '2',
      '-c:v', 'libvpx', '-b:v', '500k',
      '-c:a', 'libopus',
      webmWithAudio,
    ], { stdio: 'ignore' });

    const progressUpdates = [];
    const resA = await exportWebmToMp4({
      inputPath: webmWithAudio,
      outputPath: mp4WithAudio,
      fps: 30,
      hasAudio: true,
      durationSec: 2,
      onProgress: (p) => progressUpdates.push(p),
    });

    assert.ok(resA.sizeBytes > 1000, 'exported A/V MP4 must be non-empty');
    assert.ok(progressUpdates.includes(100), 'progress callback reached 100');

    const probeA = probeFile(mp4WithAudio);
    assert.ok(probeA.format.format_name.includes('mp4'), 'container is mp4');
    const vStreamA = probeA.streams.find((s) => s.codec_type === 'video');
    const aStreamA = probeA.streams.find((s) => s.codec_type === 'audio');
    assert.strictEqual(vStreamA.codec_name, 'h264');
    assert.strictEqual(vStreamA.pix_fmt, 'yuv420p');
    assert.strictEqual(vStreamA.width, 640);
    assert.strictEqual(vStreamA.height, 360);
    assert.strictEqual(aStreamA.codec_name, 'aac');

    // Test B: Video-only WebM (mic disabled)
    const webmVideoOnly = path.join(tmpDir, 'input-v.webm');
    const mp4VideoOnly = path.join(tmpDir, 'output-v.mp4');

    execFileSync('ffmpeg', [
      '-y',
      '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=30',
      '-t', '1',
      '-c:v', 'libvpx', '-b:v', '400k',
      webmVideoOnly,
    ], { stdio: 'ignore' });

    const resB = await exportWebmToMp4({
      inputPath: webmVideoOnly,
      outputPath: mp4VideoOnly,
      fps: 30,
      hasAudio: false,
      durationSec: 1,
    });

    assert.ok(resB.sizeBytes > 500, 'exported video-only MP4 must be non-empty');
    const probeB = probeFile(mp4VideoOnly);
    const vStreamB = probeB.streams.find((s) => s.codec_type === 'video');
    const aStreamB = probeB.streams.find((s) => s.codec_type === 'audio');
    assert.strictEqual(vStreamB.codec_name, 'h264');
    assert.strictEqual(vStreamB.pix_fmt, 'yuv420p');
    assert.strictEqual(aStreamB, undefined, 'video-only MP4 has no audio stream');

    console.log('PASS: FFmpeg MP4 integration tests (A/V + video-only)');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

(async () => {
  runUnitTests();
  await runExporterIntegrationTests();
  console.log('ALL TESTS PASSED');
})().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
