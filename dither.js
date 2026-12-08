// Authentic 8x8 Bayer Ordered Dithering Matrix (values 0..63)
export const BAYER_8X8 = [
  [ 0, 32,  8, 40,  2, 34, 10, 42],
  [48, 16, 56, 24, 50, 18, 58, 26],
  [12, 44,  4, 36, 14, 46,  6, 38],
  [60, 28, 52, 20, 62, 30, 54, 22],
  [ 3, 35, 11, 43,  1, 33,  9, 41],
  [51, 19, 59, 27, 49, 17, 57, 25],
  [15, 47,  7, 39, 13, 45,  5, 37],
  [63, 31, 55, 23, 61, 29, 53, 21],
];

// High-contrast Retro 4-level dither palettes [bg, low, mid, hi] as CSS rgb strings
export const DITHER_PALETTES = {
  phosphor: {
    bg: '#080b10',
    drum: ['#7a2315', '#e84d2a', '#ffaa70'],
    bass: ['#0d5c4c', '#18b896', '#72ffe0'],
    chord: ['#194680', '#3d94ff', '#a8d4ff'],
    lead: ['#6b1c85', '#d946ef', '#f7a6ff'],
    master: ['#7a4d08', '#f59e0b', '#ffe27a'],
  },
  dmg: {
    bg: '#0f1f0c',
    drum: ['#306230', '#8bac0f', '#d7f768'],
    bass: ['#306230', '#8bac0f', '#d7f768'],
    chord: ['#306230', '#8bac0f', '#d7f768'],
    lead: ['#306230', '#8bac0f', '#d7f768'],
    master: ['#306230', '#9bbc0f', '#e5ff80'],
  },
  vapor: {
    bg: '#120b24',
    drum: ['#7d1b63', '#e83bb4', '#ff9ee6'],
    bass: ['#0e5b73', '#12c8e8', '#8cf4ff'],
    chord: ['#412b8a', '#7c5cff', '#cbb8ff'],
    lead: ['#8a1c55', '#ff4fa3', '#ffb3d9'],
    master: ['#692178', '#00e5ff', '#ff66e0'],
  },
  c64: {
    bg: '#161636',
    drum: ['#853726', '#eb6f44', '#ffc099'],
    bass: ['#236a73', '#49c8d6', '#b8fbff'],
    chord: ['#393ea3', '#7078ff', '#c4c8ff'],
    lead: ['#7c358a', '#cc64e0', '#f7baff'],
    master: ['#3b5aa8', '#78a8ff', '#d4ebff'],
  },
  mono: {
    bg: '#0a0a0a',
    drum: ['#525252', '#a8a8a8', '#ffffff'],
    bass: ['#525252', '#a8a8a8', '#ffffff'],
    chord: ['#525252', '#a8a8a8', '#ffffff'],
    lead: ['#525252', '#a8a8a8', '#ffffff'],
    master: ['#555555', '#b5b5b5', '#ffffff'],
  },
};

function pickDitherColor(intensity, bx, by, paletteTuple, bg) {
  const threshold = (BAYER_8X8[by & 7][bx & 7] + 0.5) / 64;
  const clamped = Math.max(0, Math.min(1, intensity));
  if (clamped <= 0.02) return bg;

  const scaled = clamped * 3;
  const baseIdx = Math.floor(scaled);
  const frac = scaled - baseIdx;
  const level = frac > threshold ? Math.min(3, baseIdx + 1) : baseIdx;

  if (level <= 0) return bg;
  return paletteTuple[level - 1];
}

// 12 logarithmic frequency bands matching the header labels (32Hz..AIR)
export const FREQ_BANDS = [
  [20, 48],     // 32Hz
  [48, 92],     // 64Hz
  [92, 180],    // 125Hz
  [180, 350],   // 250Hz
  [350, 700],   // 500Hz
  [700, 1400],  // 1kHz
  [1400, 2800], // 2kHz
  [2800, 5600], // 4kHz
  [5600, 9600], // 8kHz
  [9600, 13500],// 12kHz
  [13500, 17500],// 16kHz
  [17500, 22000],// AIR
];

const bandPeaks = new Float32Array(FREQ_BANDS.length);

export function computeFrequencyBands(freqData, sampleRate, fftSize) {
  const bands = new Float32Array(FREQ_BANDS.length);
  if (!freqData || !sampleRate) return bands;

  const binHz = sampleRate / fftSize;
  for (let b = 0; b < FREQ_BANDS.length; b++) {
    const [fMin, fMax] = FREQ_BANDS[b];
    const startBin = Math.max(1, Math.floor(fMin / binHz));
    const endBin = Math.min(freqData.length - 1, Math.ceil(fMax / binHz));
    let sum = 0;
    let peak = 0;
    let count = 0;
    for (let i = startBin; i <= endBin; i++) {
      const v = freqData[i] / 255;
      sum += v;
      if (v > peak) peak = v;
      count++;
    }
    const raw = count > 0 ? (sum / count) * 0.45 + peak * 0.55 : 0;
    const boost = 1 + b * 0.05;
    bands[b] = Math.min(1, Math.pow(raw * boost, 1.05));
    bandPeaks[b] = Math.max(bands[b], bandPeaks[b] * 0.94);
  }
  return bands;
}

/**
 * Renders the Master Spectrum as 12 large, ultra-crisp 8x8 Bayer dither blocks
 * (one 8x8 pixel block per frequency band), drawn as chunky square cells.
 */
export function renderMasterSpectrum(canvas, bands, paletteKey) {
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const cell = 6; // 6x6 px per dither dot -> 8*6 = 48px tall, 12*(8*6 + 4) = 620px wide
  const gap = 4;
  const bandW = 8 * cell;
  const w = FREQ_BANDS.length * bandW + (FREQ_BANDS.length - 1) * gap;
  const h = 8 * cell;

  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }

  const pal = DITHER_PALETTES[paletteKey] || DITHER_PALETTES.phosphor;
  ctx.fillStyle = pal.bg;
  ctx.fillRect(0, 0, w, h);

  for (let b = 0; b < FREQ_BANDS.length; b++) {
    const energy = bands[b] || 0;
    const peak = bandPeaks[b] || 0;
    const xOffset = b * (bandW + gap);
    const peakRow = Math.max(0, Math.min(7, Math.floor((1 - peak) * 7)));

    for (let y = 0; y < 8; y++) {
      const ny = (7 - y) / 7; // 0 bottom -> 1 top
      // Always show a visible retro dither baseline gradient even when silent
      let intensity = Math.max(0, (0.34 - ny * 0.65));
      if (energy > 0.02) {
        const activeFill = Math.max(0, (energy * 1.15 - ny * 0.85) / 0.42);
        intensity = Math.min(1, Math.max(intensity, activeFill));
      }

      for (let x = 0; x < 8; x++) {
        const centerShape = 1 - Math.abs(x - 3.5) * 0.06;
        let col = pickDitherColor(intensity * centerShape, x, y, pal.master, pal.bg);

        if (peak > 0.08 && y === peakRow && x >= 1 && x <= 6) {
          col = pal.master[2];
        }

        if (col !== pal.bg) {
          ctx.fillStyle = col;
          ctx.fillRect(xOffset + x * cell, y * cell, cell - 1, cell - 1);
        }
      }
    }
  }
}

/**
 * Renders a large, high-contrast 8x8 Bayer dithered grid on each pad & in the inspector.
 * gridCols x gridRows can be 8x8 (chunky pure 8x8) or 16x8 / 16x16.
 */
export function renderPadDither(canvas, {
  category,
  energy,
  active,
  bandIndex,
  bands,
  style = 'spectrum',
  paletteKey = 'phosphor',
  time = 0,
  cols = 16,
  rows = 8,
  cellSize = 10,
}) {
  if (!canvas) return;
  const w = cols * cellSize;
  const h = rows * cellSize;
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }

  const ctx = canvas.getContext('2d');
  const pal = DITHER_PALETTES[paletteKey] || DITHER_PALETTES.phosphor;
  const tuple = pal[category] || pal.drum;

  ctx.fillStyle = pal.bg;
  ctx.fillRect(0, 0, w, h);

  const bLo = Math.max(0, bandIndex - 1);
  const bHi = Math.min(FREQ_BANDS.length - 1, bandIndex + 1);
  const specLocal = (bands[bandIndex] || 0) * 0.65 + (bands[bLo] || 0) * 0.2 + (bands[bHi] || 0) * 0.15;
  const power = active
    ? Math.min(1, Math.max(energy, specLocal * 0.78 + 0.35))
    : Math.min(0.65, energy * 0.85);

  const halfX = (cols - 1) / 2;
  const halfY = (rows - 1) / 2;

  for (let y = 0; y < rows; y++) {
    const ny = (rows - 1 - y) / Math.max(1, rows - 1); // 0 bottom -> 1 top
    for (let x = 0; x < cols; x++) {
      const nx = x / Math.max(1, cols - 1);
      let field = 0;

      if (style === 'radial') {
        const dx = (x - halfX) / Math.max(1, halfX);
        const dy = (y - halfY) / Math.max(1, halfY);
        const dist = Math.sqrt(dx * dx + dy * dy);
        const ripple = active ? Math.sin(dist * 5.0 - time * 8) * 0.22 : 0;
        const base = active ? 0.55 + power * 0.65 : 0.42;
        field = Math.max(0, (1.1 - dist * 0.85) * base + ripple);
      } else if (style === 'wave') {
        const freqScale = 1.6 + (bandIndex % 5) * 0.7;
        const amp = active ? 0.28 + power * 0.18 : 0.22;
        const speed = active ? 7 : 1.2;
        const waveY = 0.5 + Math.sin(nx * Math.PI * freqScale + time * speed + bandIndex) * amp;
        const distY = Math.abs((y / Math.max(1, rows - 1)) - waveY);
        const thickness = active ? 1.8 : 2.3;
        field = Math.max(0, (1 - distY * thickness) * (active ? 0.65 + power * 0.55 : 0.52));
      } else {
        // 'spectrum': 8 frequency columns per 8x8 Bayer matrix
        const colBucket = Math.floor((x / cols) * 8);
        const targetBand = Math.min(FREQ_BANDS.length - 1, Math.max(0, bandIndex - 3 + colBucket));
        const bell = 1 - Math.abs(colBucket - 3.5) * 0.12;
        const idleCurve = (0.35 + 0.32 * Math.sin(colBucket * 0.8 + bandIndex)) * bell;
        const activeVal = Math.min(1, ((bands[targetBand] || 0) * 0.75 + energy * 0.65 + 0.38) * bell);
        const level = active ? Math.max(idleCurve, activeVal) : Math.max(idleCurve, energy * 0.8);
        field = Math.max(0, (level * 1.18 - ny * 0.78) / 0.45);
      }

      const col = pickDitherColor(field, x, y, tuple, pal.bg);
      if (col !== pal.bg) {
        ctx.fillStyle = col;
        // 1px crisp pixel gap highlights every individual cell of the 8x8 dither matrix
        ctx.fillRect(x * cellSize, y * cellSize, cellSize - 1, cellSize - 1);
      }
    }
  }
}

export function renderBrandLogo(canvas, paletteKey, tick) {
  if (!canvas) return;
  const cells = 8;
  const cellSize = 5;
  const size = cells * cellSize;
  if (canvas.width !== size || canvas.height !== size) {
    canvas.width = size;
    canvas.height = size;
  }
  const ctx = canvas.getContext('2d');
  const pal = DITHER_PALETTES[paletteKey] || DITHER_PALETTES.phosphor;
  ctx.fillStyle = pal.bg;
  ctx.fillRect(0, 0, size, size);

  const half = (cells - 1) / 2;
  for (let y = 0; y < cells; y++) {
    for (let x = 0; x < cells; x++) {
      const dx = (x - half) / half;
      const dy = (y - half) / half;
      const d = Math.sqrt(dx * dx + dy * dy);
      const pulse = 0.65 + 0.35 * Math.sin(tick * 2.5 - d * 3.5);
      const field = Math.max(0, (1.2 - d * 0.75) * pulse);
      const col = pickDitherColor(field, x, y, pal.master, pal.bg);
      if (col !== pal.bg) {
        ctx.fillStyle = col;
        ctx.fillRect(x * cellSize, y * cellSize, cellSize - 1, cellSize - 1);
      }
    }
  }
}
