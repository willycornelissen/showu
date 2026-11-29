'use strict';

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

/**
 * Resolve the FFmpeg binary path, preferring bundled ffmpeg-static (unpacked from ASAR when packaged)
 * and falling back to the system `ffmpeg` on PATH.
 */
function resolveFfmpegPath() {
  try {
    const staticPath = require('ffmpeg-static');
    if (staticPath) {
      const unpacked = staticPath.replace('app.asar', 'app.asar.unpacked');
      if (fs.existsSync(unpacked)) return unpacked;
      if (fs.existsSync(staticPath)) return staticPath;
    }
  } catch {
    // ffmpeg-static optional; fall back to system ffmpeg
  }
  return 'ffmpeg';
}

/**
 * Convert a recorded WebM file into a universally playable H.264 + AAC MP4 file.
 */
function exportWebmToMp4({
  inputPath,
  outputPath,
  fps = 30,
  hasAudio = true,
  durationSec = 0,
  onProgress,
  ffmpegPath = resolveFfmpegPath(),
}) {
  return new Promise((resolve, reject) => {
    const safeFps = Math.max(15, Math.min(60, Math.round(Number(fps) || 30)));
    const args = [
      '-y',
      '-i',
      inputPath,
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-crf',
      '21',
      '-pix_fmt',
      'yuv420p',
      '-vf',
      'scale=trunc(iw/2)*2:trunc(ih/2)*2',
      '-fps_mode',
      'cfr',
      '-r',
      String(safeFps),
    ];

    if (hasAudio) {
      args.push('-c:a', 'aac', '-b:a', '160k');
    } else {
      args.push('-an');
    }

    args.push(
      '-movflags',
      '+faststart',
      '-progress',
      'pipe:1',
      '-nostats',
      outputPath
    );

    const proc = spawn(ffmpegPath, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdoutBuf = '';
    let stderrTail = '';
    let lastPct = 0;

    if (typeof onProgress === 'function') {
      onProgress(0);
    }

    proc.stdout.on('data', (chunk) => {
      stdoutBuf += chunk.toString('utf8');
      const lines = stdoutBuf.split('\n');
      stdoutBuf = lines.pop() || '';

      for (const line of lines) {
        if (line.startsWith('out_time_us=')) {
          const us = Number(line.slice('out_time_us='.length).trim());
          if (Number.isFinite(us) && us >= 0 && durationSec > 0) {
            const pct = Math.max(lastPct, Math.min(99, Math.round((us / 1_000_000 / durationSec) * 100)));
            if (pct !== lastPct) {
              lastPct = pct;
              if (typeof onProgress === 'function') {
                onProgress(pct);
              }
            }
          }
        }
      }
    });

    proc.stderr.on('data', (chunk) => {
      stderrTail += chunk.toString('utf8');
      if (stderrTail.length > 4000) {
        stderrTail = stderrTail.slice(-4000);
      }
    });

    proc.on('error', (err) => {
      reject(new Error(`Failed to launch FFmpeg (${ffmpegPath}): ${err.message}`));
    });

    proc.on('close', (code) => {
      if (code !== 0) {
        reject(new Error(`FFmpeg exited with code ${code}: ${stderrTail.trim()}`));
        return;
      }

      try {
        const stat = fs.statSync(outputPath);
        if (typeof onProgress === 'function') {
          onProgress(100);
        }
        resolve({
          outputPath,
          fileName: path.basename(outputPath),
          sizeBytes: stat.size,
        });
      } catch (err) {
        reject(new Error(`Exported file missing at ${outputPath}: ${err.message}`));
      }
    });
  });
}

module.exports = {
  exportWebmToMp4,
};
