(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.ShowUMath = factory();
  }
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const QUALITY_BOXES = {
    '720p': { maxW: 1280, maxH: 720 },
    '1080p': { maxW: 1920, maxH: 1080 },
    'native': { maxW: Infinity, maxH: Infinity },
  };

  const BUBBLE_SIZE_RATIOS = {
    S: 0.14,
    M: 0.20,
    L: 0.28,
  };

  const CORNER_NORM_MAP = {
    tl: { normX: 0, normY: 0 },
    tr: { normX: 1, normY: 0 },
    bl: { normX: 0, normY: 1 },
    br: { normX: 1, normY: 1 },
  };

  function clamp(value, min, max) {
    if (max < min) return min;
    return Math.min(Math.max(value, min), max);
  }

  function toEvenFloor(value) {
    const floored = Math.floor(value);
    const even = floored - (floored % 2);
    return Math.max(2, even);
  }

  /**
   * Compute even output dimensions preserving source aspect ratio within a quality box.
   */
  function computeOutputDimensions(srcWidth, srcHeight, preset) {
    const safeW = Number.isFinite(srcWidth) && srcWidth > 0 ? srcWidth : 1920;
    const safeH = Number.isFinite(srcHeight) && srcHeight > 0 ? srcHeight : 1080;
    const box = QUALITY_BOXES[preset] || QUALITY_BOXES['1080p'];

    const scale = Math.min(1, box.maxW / safeW, box.maxH / safeH);
    const width = toEvenFloor(safeW * scale);
    const height = toEvenFloor(safeH * scale);
    return { width, height };
  }

  /**
   * Compute clamped circular face bubble geometry in canvas pixel coordinates.
   */
  function computeBubbleGeometry(canvasW, canvasH, options) {
    const opts = options || {};
    const ratio = BUBBLE_SIZE_RATIOS[opts.sizePreset] || BUBBLE_SIZE_RATIOS.M;
    const normX = clamp(Number.isFinite(opts.normX) ? opts.normX : 0, 0, 1);
    const normY = clamp(Number.isFinite(opts.normY) ? opts.normY : 1, 0, 1);

    const minDim = Math.max(2, Math.min(canvasW, canvasH));
    const maxDiameter = Math.max(2, minDim - 8);
    const diameter = Math.min(maxDiameter, Math.max(24, Math.round(canvasH * ratio)));
    const r = Math.max(4, Math.round(diameter / 2));
    const pad = Math.min(Math.round(canvasH * 0.03), Math.max(0, Math.floor((minDim - r * 2) / 2)));

    const minX = r + pad;
    const maxX = Math.max(minX, canvasW - r - pad);
    const minY = r + pad;
    const maxY = Math.max(minY, canvasH - r - pad);

    const cx = clamp(Math.round(minX + normX * (maxX - minX)), minX, maxX);
    const cy = clamp(Math.round(minY + normY * (maxY - minY)), minY, maxY);

    return {
      cx,
      cy,
      r,
      diameter: r * 2,
      pad,
      minX,
      maxX,
      minY,
      maxY,
    };
  }

  /**
   * Return normalized [0..1] coordinates for a preset corner ('tl', 'tr', 'bl', 'br').
   */
  function getCornerNormalizedPosition(corner) {
    const pos = CORNER_NORM_MAP[corner] || CORNER_NORM_MAP.bl;
    return { normX: pos.normX, normY: pos.normY };
  }

  /**
   * Compute centered 1:1 square source crop for webcam frames.
   */
  function computeWebcamCrop(camW, camH) {
    const w = Math.max(1, Math.floor(camW || 0));
    const h = Math.max(1, Math.floor(camH || 0));
    const sSize = Math.min(w, h);
    const sx = Math.floor((w - sSize) / 2);
    const sy = Math.floor((h - sSize) / 2);
    return { sx, sy, sSize };
  }

  /**
   * Format integer or fractional seconds as MM:SS or HH:MM:SS.
   */
  function formatDuration(totalSeconds) {
    const sec = Math.max(0, Math.floor(Number.isFinite(totalSeconds) ? totalSeconds : 0));
    const hours = Math.floor(sec / 3600);
    const minutes = Math.floor((sec % 3600) / 60);
    const seconds = sec % 60;

    const mm = String(minutes).padStart(2, '0');
    const ss = String(seconds).padStart(2, '0');
    if (hours > 0) {
      return String(hours).padStart(2, '0') + ':' + mm + ':' + ss;
    }
    return mm + ':' + ss;
  }

  return {
    QUALITY_BOXES,
    BUBBLE_SIZE_RATIOS,
    clamp,
    computeOutputDimensions,
    computeBubbleGeometry,
    getCornerNormalizedPosition,
    computeWebcamCrop,
    formatDuration,
  };
}));
