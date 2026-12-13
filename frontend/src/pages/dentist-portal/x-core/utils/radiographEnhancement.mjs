export const CLINICAL_2D_PRESETS = {
  normal: {
    id: 'normal',
    label: 'Normal',
    description: 'Original radiograph without local enhancement',
    claheStrength: 0,
    clipLimit: 2.0,
    sharpenAmount: 0,
    contrastBoost: 1.0,
    highlightCompress: 0,
  },
  caries: {
    id: 'caries',
    label: 'Caries',
    description: 'High local contrast for enamel and interproximal caries detection',
    claheStrength: 0.55,
    clipLimit: 2.6,
    sharpenAmount: 0.45,
    contrastBoost: 1.08,
    highlightCompress: 0,
  },
  endo: {
    id: 'endo',
    label: 'Endo',
    description: 'Crisp root canal and periapical edge definition',
    claheStrength: 0.45,
    clipLimit: 2.2,
    sharpenAmount: 0.85,
    contrastBoost: 1.04,
    highlightCompress: 0,
  },
  perio: {
    id: 'perio',
    label: 'Perio',
    description: 'Alveolar crest and PDL clarity with gentle highlight protection',
    claheStrength: 0.65,
    clipLimit: 2.0,
    sharpenAmount: 0.30,
    contrastBoost: 1.0,
    highlightCompress: 0.16,
  },
};

export const CLINICAL_2D_PRESET_LIST = [
  CLINICAL_2D_PRESETS.normal,
  CLINICAL_2D_PRESETS.caries,
  CLINICAL_2D_PRESETS.endo,
  CLINICAL_2D_PRESETS.perio,
];

const clampByte = (v) => (v <= 0 ? 0 : (v >= 255 ? 255 : Math.round(v)));
const clampRange = (v, lo, hi, fallback) => {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(lo, Math.min(hi, n));
};

export function resolveEnhancementConfig(options = {}) {
  const preset = CLINICAL_2D_PRESETS[options.presetId] || CLINICAL_2D_PRESETS.normal;
  return {
    presetId: preset.id,
    claheStrength: clampRange(
      options.claheStrength !== undefined ? options.claheStrength : preset.claheStrength,
      0,
      1,
      preset.claheStrength,
    ),
    clipLimit: clampRange(
      options.clipLimit !== undefined ? options.clipLimit : preset.clipLimit,
      1.0,
      5.0,
      preset.clipLimit,
    ),
    sharpenAmount: clampRange(
      options.sharpenAmount !== undefined ? options.sharpenAmount : preset.sharpenAmount,
      0,
      1.5,
      preset.sharpenAmount,
    ),
    contrastBoost: clampRange(
      options.contrastBoost !== undefined ? options.contrastBoost : preset.contrastBoost,
      0.8,
      1.4,
      preset.contrastBoost,
    ),
    highlightCompress: clampRange(
      options.highlightCompress !== undefined ? options.highlightCompress : preset.highlightCompress,
      0,
      0.5,
      preset.highlightCompress,
    ),
    tilesX: Math.max(2, Math.min(16, Math.round(Number(options.tilesX) || 8))),
    tilesY: Math.max(2, Math.min(16, Math.round(Number(options.tilesY) || 8))),
    sharpenThreshold: clampRange(options.sharpenThreshold, 0, 32, 4),
  };
}

export function isIdentityEnhancement(options = {}) {
  const cfg = resolveEnhancementConfig(options);
  return (
    cfg.claheStrength <= 1e-4
    && cfg.sharpenAmount <= 1e-4
    && Math.abs(cfg.contrastBoost - 1.0) <= 1e-4
    && cfg.highlightCompress <= 1e-4
  );
}

/**
 * Tiled Contrast-Limited Adaptive Histogram Equalization (CLAHE) with bilinear
 * inter-tile interpolation to prevent grid seam artifacts.
 */
export function applyTiledClahe(luma, width, height, {
  tilesX = 8,
  tilesY = 8,
  clipLimit = 2.2,
  strength = 0.5,
} = {}) {
  const n = width * height;
  if (n === 0 || strength <= 1e-4) return new Float32Array(luma);

  const txCount = Math.max(1, Math.min(tilesX, width));
  const tyCount = Math.max(1, Math.min(tilesY, height));
  const tileW = width / txCount;
  const tileH = height / tyCount;

  // Build clipped CDF LUT (256 entries) per tile
  const luts = new Array(txCount * tyCount);
  const hist = new Uint32Array(256);

  for (let ty = 0; ty < tyCount; ty += 1) {
    const y0 = Math.floor(ty * tileH);
    const y1 = ty === tyCount - 1 ? height : Math.floor((ty + 1) * tileH);
    for (let tx = 0; tx < txCount; tx += 1) {
      const x0 = Math.floor(tx * tileW);
      const x1 = tx === txCount - 1 ? width : Math.floor((tx + 1) * tileW);
      hist.fill(0);
      let tilePixels = 0;
      for (let y = y0; y < y1; y += 1) {
        const row = y * width;
        for (let x = x0; x < x1; x += 1) {
          const bin = clampByte(luma[row + x]);
          hist[bin] += 1;
          tilePixels += 1;
        }
      }

      const lut = new Float32Array(256);
      if (tilePixels === 0) {
        for (let b = 0; b < 256; b += 1) lut[b] = b;
        luts[ty * txCount + tx] = lut;
        continue;
      }

      const limit = Math.max(1, Math.round((clipLimit * tilePixels) / 256));
      let excess = 0;
      for (let b = 0; b < 256; b += 1) {
        if (hist[b] > limit) {
          excess += hist[b] - limit;
          hist[b] = limit;
        }
      }
      const redist = Math.floor(excess / 256);
      let rem = excess - redist * 256;
      for (let b = 0; b < 256; b += 1) {
        hist[b] += redist;
        if (rem > 0) {
          hist[b] += 1;
          rem -= 1;
        }
      }

      let cdf = 0;
      let cdfMin = -1;
      for (let b = 0; b < 256; b += 1) {
        cdf += hist[b];
        if (cdfMin < 0 && cdf > 0) cdfMin = cdf;
        const denom = Math.max(1, tilePixels - Math.max(0, cdfMin));
        lut[b] = Math.max(0, Math.min(255, ((cdf - Math.max(0, cdfMin)) / denom) * 255));
      }
      luts[ty * txCount + tx] = lut;
    }
  }

  const out = new Float32Array(n);
  const invStrength = 1 - strength;

  for (let y = 0; y < height; y += 1) {
    const gy = (y + 0.5) / tileH - 0.5;
    const ty0 = Math.max(0, Math.min(tyCount - 1, Math.floor(gy)));
    const ty1 = Math.max(0, Math.min(tyCount - 1, ty0 + 1));
    const fy = ty0 === ty1 ? 0 : Math.max(0, Math.min(1, gy - ty0));
    const row = y * width;

    for (let x = 0; x < width; x += 1) {
      const gx = (x + 0.5) / tileW - 0.5;
      const tx0 = Math.max(0, Math.min(txCount - 1, Math.floor(gx)));
      const tx1 = Math.max(0, Math.min(txCount - 1, tx0 + 1));
      const fx = tx0 === tx1 ? 0 : Math.max(0, Math.min(1, gx - tx0));

      const orig = luma[row + x];
      const bin = clampByte(orig);

      const v00 = luts[ty0 * txCount + tx0][bin];
      const v10 = luts[ty0 * txCount + tx1][bin];
      const v01 = luts[ty1 * txCount + tx0][bin];
      const v11 = luts[ty1 * txCount + tx1][bin];

      const top = v00 + (v10 - v00) * fx;
      const bot = v01 + (v11 - v01) * fx;
      const equalized = top + (bot - top) * fy;

      out[row + x] = invStrength * orig + strength * equalized;
    }
  }

  return out;
}

/**
 * Separable 3-tap Gaussian Unsharp Mask with noise-floor threshold.
 */
export function applyUnsharpMask(luma, width, height, { amount = 0.5, threshold = 4 } = {}) {
  const n = width * height;
  if (n === 0 || amount <= 1e-4 || width < 2 || height < 2) {
    return new Float32Array(luma);
  }

  const tmp = new Float32Array(n);
  const blur = new Float32Array(n);

  // Horizontal pass [0.25, 0.5, 0.25]
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      const xm = x > 0 ? x - 1 : 0;
      const xp = x + 1 < width ? x + 1 : width - 1;
      tmp[row + x] = 0.25 * luma[row + xm] + 0.5 * luma[row + x] + 0.25 * luma[row + xp];
    }
  }

  // Vertical pass [0.25, 0.5, 0.25]
  for (let y = 0; y < height; y += 1) {
    const ym = y > 0 ? y - 1 : 0;
    const yp = y + 1 < height ? y + 1 : height - 1;
    const rowM = ym * width;
    const row = y * width;
    const rowP = yp * width;
    for (let x = 0; x < width; x += 1) {
      blur[row + x] = 0.25 * tmp[rowM + x] + 0.5 * tmp[row + x] + 0.25 * tmp[rowP + x];
    }
  }

  const out = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    const orig = luma[i];
    const diff = orig - blur[i];
    if (Math.abs(diff) > threshold) {
      out[i] = Math.max(0, Math.min(255, orig + amount * diff));
    } else {
      out[i] = orig;
    }
  }
  return out;
}

/**
 * Enhances an RGBA Uint8ClampedArray non-destructively (returns a new Uint8ClampedArray).
 */
export function enhanceRadiographPixels(rgbaData, width, height, options = {}) {
  if (!rgbaData || width <= 0 || height <= 0) {
    return new Uint8ClampedArray(rgbaData || 0);
  }
  const cfg = resolveEnhancementConfig(options);
  if (isIdentityEnhancement(cfg)) {
    return new Uint8ClampedArray(rgbaData);
  }

  const n = width * height;
  let luma = new Float32Array(n);
  let isGrayscale = true;

  for (let i = 0, p = 0; i < n; i += 1, p += 4) {
    const r = rgbaData[p];
    const g = rgbaData[p + 1];
    const b = rgbaData[p + 2];
    if (isGrayscale && (r !== g || g !== b)) {
      isGrayscale = false;
    }
    luma[i] = 0.299 * r + 0.587 * g + 0.114 * b;
  }

  if (cfg.claheStrength > 1e-4) {
    luma = applyTiledClahe(luma, width, height, {
      tilesX: cfg.tilesX,
      tilesY: cfg.tilesY,
      clipLimit: cfg.clipLimit,
      strength: cfg.claheStrength,
    });
  }

  if (cfg.sharpenAmount > 1e-4) {
    luma = applyUnsharpMask(luma, width, height, {
      amount: cfg.sharpenAmount,
      threshold: cfg.sharpenThreshold,
    });
  }

  if (Math.abs(cfg.contrastBoost - 1.0) > 1e-4 || cfg.highlightCompress > 1e-4) {
    for (let i = 0; i < n; i += 1) {
      let v = (luma[i] - 127.5) * cfg.contrastBoost + 127.5;
      if (cfg.highlightCompress > 1e-4 && v > 180) {
        const excess = v - 180;
        v = 180 + excess * (1 - cfg.highlightCompress);
      }
      luma[i] = Math.max(0, Math.min(255, v));
    }
  }

  const out = new Uint8ClampedArray(rgbaData.length);
  if (isGrayscale) {
    for (let i = 0, p = 0; i < n; i += 1, p += 4) {
      const v = clampByte(luma[i]);
      out[p] = v;
      out[p + 1] = v;
      out[p + 2] = v;
      out[p + 3] = rgbaData[p + 3];
    }
  } else {
    for (let i = 0, p = 0; i < n; i += 1, p += 4) {
      const r = rgbaData[p];
      const g = rgbaData[p + 1];
      const b = rgbaData[p + 2];
      const origL = 0.299 * r + 0.587 * g + 0.114 * b;
      const targetL = luma[i];
      if (origL < 1) {
        const v = clampByte(targetL);
        out[p] = v;
        out[p + 1] = v;
        out[p + 2] = v;
      } else {
        const scale = targetL / origL;
        out[p] = clampByte(r * scale);
        out[p + 1] = clampByte(g * scale);
        out[p + 2] = clampByte(b * scale);
      }
      out[p + 3] = rgbaData[p + 3];
    }
  }

  return out;
}
