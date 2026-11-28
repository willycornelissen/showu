'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

/**
 * Resolve the user's Desktop directory, creating it if missing.
 */
function resolveDesktopDir(electronDesktopPath) {
  const candidates = [];
  if (electronDesktopPath && typeof electronDesktopPath === 'string') {
    candidates.push(electronDesktopPath);
  }
  try {
    const xdgOut = execFileSync('xdg-user-dir', ['DESKTOP'], { encoding: 'utf8' }).trim();
    if (xdgOut) candidates.push(xdgOut);
  } catch {
    // Ignore when xdg-user-dir is unavailable
  }
  candidates.push(path.join(os.homedir(), 'Desktop'));

  for (const dir of candidates) {
    if (dir && fs.existsSync(dir)) {
      return dir;
    }
  }

  const fallback = candidates[0];
  fs.mkdirSync(fallback, { recursive: true });
  return fallback;
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

/**
 * Build a unique ShowU-YYYY-MM-DD_HH-MM-SS.mp4 path inside outputDir.
 */
function buildOutputPath(outputDir, date = new Date()) {
  fs.mkdirSync(outputDir, { recursive: true });

  const yyyy = date.getFullYear();
  const mm = pad2(date.getMonth() + 1);
  const dd = pad2(date.getDate());
  const hh = pad2(date.getHours());
  const min = pad2(date.getMinutes());
  const ss = pad2(date.getSeconds());

  const baseName = `ShowU-${yyyy}-${mm}-${dd}_${hh}-${min}-${ss}`;
  let candidate = path.join(outputDir, `${baseName}.mp4`);
  let counter = 2;

  while (fs.existsSync(candidate)) {
    candidate = path.join(outputDir, `${baseName}-${counter}.mp4`);
    counter += 1;
  }

  return candidate;
}

/**
 * Format byte size into human-readable KB / MB / GB string.
 */
function formatFileSize(bytes) {
  const b = Math.max(0, Number(bytes) || 0);
  if (b < 1024) return `${b} B`;
  const kb = b / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(1)} MB`;
  const gb = mb / 1024;
  return `${gb.toFixed(2)} GB`;
}

module.exports = {
  resolveDesktopDir,
  buildOutputPath,
  formatFileSize,
};
