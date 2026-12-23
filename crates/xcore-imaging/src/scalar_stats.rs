use serde::{Deserialize, Serialize};

const HIST_BINS: usize = 65_536;
const COARSE_BINS: usize = 256;

/// Calibration statistics of a CBCT/CT volume, expressed in the *native* scalar
/// domain of the source (HU for CT, raw intensity for pseudo-HU exports).
/// `norm_low`/`norm_high` map the native domain onto the `[0, 1]` scalars stored
/// in the `.vti`/`.raw` caches: `stored = (native - norm_low) / (norm_high - norm_low)`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct VolumeScalarStats {
    pub scalar_min: f64,
    pub scalar_max: f64,
    pub p05: f64,
    pub p10: f64,
    pub p25: f64,
    pub p50: f64,
    pub p75: f64,
    pub p85: f64,
    pub p90: f64,
    pub p95: f64,
    pub p98: f64,
    pub p99: f64,
    pub p995: f64,
    pub spacing: [f64; 3],
    pub dicom_window_center: Option<f64>,
    pub dicom_window_width: Option<f64>,
    pub is_true_hu: bool,
    pub suggested_bone_threshold: f64,
    pub suggested_enamel_threshold: f64,
    pub norm_low: f64,
    pub norm_high: f64,
    pub suggested_bone_threshold_norm: f64,
    pub suggested_enamel_threshold_norm: f64,
}

impl VolumeScalarStats {
    /// The same statistics for voxels that are spread over another range.
    pub fn spread_over(&self, [low, high]: [f64; 2]) -> Self {
        let span = (high - low).abs().max(f64::EPSILON);
        let to_norm = |v: f64| ((v - low) / span).clamp(0.0, 1.0);
        Self {
            norm_low: low,
            norm_high: high,
            suggested_bone_threshold_norm: to_norm(self.suggested_bone_threshold),
            suggested_enamel_threshold_norm: to_norm(self.suggested_enamel_threshold),
            ..self.clone()
        }
    }
}

#[derive(Debug, Clone, Copy)]
pub struct ScalarStatsContext {
    pub spacing: [f64; 3],
    pub dicom_window_center: Option<f64>,
    pub dicom_window_width: Option<f64>,
    pub norm_low: f64,
    pub norm_high: f64,
}

/// Values below this are never air; an isolated spike down there is FOV padding.
const PADDING_CEILING_HU: f64 = -1150.0;
const PADDING_MIN_FRACTION: f64 = 0.01;

struct Histogram {
    min: f64,
    bin_width: f64,
    total: u64,
    bins: Vec<u64>,
    /// Voxels in the constant-value padding spike at `min` (0 when absent).
    padding: u64,
}

impl Histogram {
    fn build(chunks: &[&[f32]]) -> Option<Self> {
        let mut min = f64::INFINITY;
        let mut max = f64::NEG_INFINITY;
        for chunk in chunks {
            for &v in *chunk {
                if v.is_finite() {
                    let v = v as f64;
                    min = min.min(v);
                    max = max.max(v);
                }
            }
        }
        if !min.is_finite() || !max.is_finite() {
            return None;
        }
        let span = (max - min).max(f64::EPSILON);
        let bin_width = span / (HIST_BINS - 1) as f64;
        let mut bins = vec![0u64; HIST_BINS];
        let mut total = 0u64;
        for chunk in chunks {
            for &v in *chunk {
                if v.is_finite() {
                    let idx = (((v as f64 - min) / bin_width) as usize).min(HIST_BINS - 1);
                    bins[idx] += 1;
                    total += 1;
                }
            }
        }
        let spike = bins[0];
        let padding =
            if min < PADDING_CEILING_HU && spike as f64 / total as f64 >= PADDING_MIN_FRACTION {
                spike
            } else {
                0
            };
        Some(Self {
            min,
            bin_width,
            total,
            bins,
            padding,
        })
    }

    fn max(&self) -> f64 {
        self.min + self.bin_width * (HIST_BINS - 1) as f64
    }

    fn percentile(&self, p: f64) -> f64 {
        self.percentile_at((p / 100.0) * self.total as f64)
    }

    /// Percentile over voxels excluding the FOV padding spike.
    fn foreground_percentile(&self, p: f64) -> f64 {
        let foreground = (self.total - self.padding) as f64;
        self.percentile_at(self.padding as f64 + (p / 100.0) * foreground)
    }

    fn percentile_at(&self, target: f64) -> f64 {
        let mut cumulative = 0.0;
        for (idx, &count) in self.bins.iter().enumerate() {
            let next = cumulative + count as f64;
            if next >= target && count > 0 {
                let frac = ((target - cumulative) / count as f64).clamp(0.0, 1.0);
                return self.min + (idx as f64 + frac) * self.bin_width;
            }
            cumulative = next;
        }
        self.max()
    }

    /// Re-bins `[lo, hi]` into `COARSE_BINS` equal buckets.
    fn coarse(&self, lo: f64, hi: f64) -> Vec<f64> {
        let mut out = vec![0.0; COARSE_BINS];
        if hi <= lo {
            return out;
        }
        let step = (hi - lo) / COARSE_BINS as f64;
        for (idx, &count) in self.bins.iter().enumerate() {
            if count == 0 {
                continue;
            }
            if idx == 0 && self.padding > 0 {
                continue;
            }
            let center = self.min + (idx as f64 + 0.5) * self.bin_width;
            if center < lo || center >= hi {
                continue;
            }
            let slot = (((center - lo) / step) as usize).min(COARSE_BINS - 1);
            out[slot] += count as f64;
        }
        out
    }
}

/// Otsu split restricted to `hist[from..]`; returns the bin index where the upper class starts.
fn otsu_split(hist: &[f64], from: usize) -> usize {
    let slice = &hist[from..];
    let total: f64 = slice.iter().sum();
    if total <= 0.0 {
        return from;
    }
    let sum_all: f64 = slice.iter().enumerate().map(|(i, c)| i as f64 * c).sum();
    let (mut w0, mut sum0, mut best_var, mut best) = (0.0, 0.0, -1.0, 0usize);
    for (i, &c) in slice.iter().enumerate() {
        w0 += c;
        if w0 <= 0.0 {
            continue;
        }
        let w1 = total - w0;
        if w1 <= 0.0 {
            break;
        }
        sum0 += i as f64 * c;
        let m0 = sum0 / w0;
        let m1 = (sum_all - sum0) / w1;
        let between = w0 * w1 * (m0 - m1) * (m0 - m1);
        if between > best_var {
            best_var = between;
            best = i + 1;
        }
    }
    from + best
}

fn clamp_between(value: f64, a: f64, b: f64) -> f64 {
    let (lo, hi) = if a <= b { (a, b) } else { (b, a) };
    value.clamp(lo, hi)
}

/// Hounsfield air sits at about -1000. Volumes whose dominant (non-padding) mode is
/// elsewhere are shifted/pseudo-HU exports.
fn detect_true_hu(hist: &Histogram) -> bool {
    let lo = hist.foreground_percentile(0.0);
    let hi = hist.foreground_percentile(99.5);
    if hi <= lo {
        return false;
    }
    let coarse = hist.coarse(lo, hi + hist.bin_width);
    let step = (hi + hist.bin_width - lo) / COARSE_BINS as f64;
    let mode = coarse
        .iter()
        .enumerate()
        .max_by(|a, b| a.1.total_cmp(b.1))
        .map(|(i, _)| i)
        .unwrap_or(0);
    let mode_value = lo + (mode as f64 + 0.5) * step;
    (-1150.0..=-800.0).contains(&mode_value)
}

fn suggest_pseudo_thresholds(
    hist: &Histogram,
    p: &Percentiles,
    ctx: &ScalarStatsContext,
) -> (f64, f64) {
    let lo_edge = hist.foreground_percentile(0.0);
    let hi_edge = hist.foreground_percentile(99.5);
    let step = (hi_edge + hist.bin_width - lo_edge) / COARSE_BINS as f64;
    let coarse = hist.coarse(lo_edge, hi_edge + hist.bin_width);

    let mode = coarse
        .iter()
        .enumerate()
        .max_by(|a, b| a.1.total_cmp(b.1))
        .map(|(i, _)| i)
        .unwrap_or(0);

    // Level 1: dominant air/soft-tissue mass versus mineralised tissue.
    let soft_end = (mode + 1).min(COARSE_BINS - 2);
    let level1 = otsu_split(&coarse, soft_end);
    // Level 2: lower-density bone versus cortical bone / enamel.
    let level2 = otsu_split(&coarse, level1.min(COARSE_BINS - 2));

    let at = |bin: usize| lo_edge + bin as f64 * step;
    let mut bone = at(level1) + 0.3 * (at(level2) - at(level1));
    if let (Some(wc), Some(ww)) = (ctx.dicom_window_center, ctx.dicom_window_width) {
        if wc.is_finite() && ww.is_finite() && ww > 0.0 {
            let window_low = wc - ww * 0.5;
            if window_low > at(mode) && window_low < hi_edge {
                bone = bone.max(window_low.min(at(level2)));
            }
        }
    }
    let bone = clamp_between(bone, p.p75, p.p95);
    let enamel = clamp_between(
        at(level2).max(bone) + 0.5 * (hi_edge - at(level2).max(bone)),
        p.p98.max(bone),
        hi_edge.max(bone),
    );
    (bone, enamel)
}

struct Percentiles {
    p05: f64,
    p10: f64,
    p25: f64,
    p50: f64,
    p75: f64,
    p85: f64,
    p90: f64,
    p95: f64,
    p98: f64,
    p99: f64,
    p995: f64,
}

pub fn compute_scalar_stats(values: &[f32], ctx: ScalarStatsContext) -> Option<VolumeScalarStats> {
    compute_scalar_stats_chunks(&[values], ctx)
}

/// Single-pass-histogram statistics (65 536 bins, O(N), no per-voxel allocation).
/// Returns `None` for empty or all-non-finite input.
pub fn compute_scalar_stats_chunks(
    chunks: &[&[f32]],
    ctx: ScalarStatsContext,
) -> Option<VolumeScalarStats> {
    let hist = Histogram::build(chunks)?;
    let p = Percentiles {
        p05: hist.percentile(5.0),
        p10: hist.percentile(10.0),
        p25: hist.percentile(25.0),
        p50: hist.percentile(50.0),
        p75: hist.percentile(75.0),
        p85: hist.percentile(85.0),
        p90: hist.percentile(90.0),
        p95: hist.percentile(95.0),
        p98: hist.percentile(98.0),
        p99: hist.percentile(99.0),
        p995: hist.percentile(99.5),
    };
    let scalar_min = hist.min;
    let scalar_max = hist.max();

    let is_true_hu = detect_true_hu(&hist);
    let (bone, enamel) = if is_true_hu {
        (
            clamp_between(400.0, p.p50, p.p95),
            clamp_between(1600.0, p.p95, p.p995),
        )
    } else {
        suggest_pseudo_thresholds(&hist, &p, &ctx)
    };

    let span = (ctx.norm_high - ctx.norm_low).abs().max(f64::EPSILON);
    let to_norm = |v: f64| ((v - ctx.norm_low) / span).clamp(0.0, 1.0);

    Some(VolumeScalarStats {
        scalar_min,
        scalar_max,
        p05: p.p05,
        p10: p.p10,
        p25: p.p25,
        p50: p.p50,
        p75: p.p75,
        p85: p.p85,
        p90: p.p90,
        p95: p.p95,
        p98: p.p98,
        p99: p.p99,
        p995: p.p995,
        spacing: ctx.spacing,
        dicom_window_center: ctx.dicom_window_center,
        dicom_window_width: ctx.dicom_window_width,
        is_true_hu,
        suggested_bone_threshold: bone,
        suggested_enamel_threshold: enamel,
        norm_low: ctx.norm_low,
        norm_high: ctx.norm_high,
        suggested_bone_threshold_norm: to_norm(bone),
        suggested_enamel_threshold_norm: to_norm(enamel),
    })
}

/// Fast fallback for legacy caches: strided sampling of a stored `[0, 1]` volume,
/// interpreted through the cache's HU mapping (`hu_min..hu_max`).
pub fn compute_scalar_stats_from_normalized_samples(
    samples_norm: &[f32],
    hu_min: f64,
    hu_max: f64,
    spacing: [f64; 3],
) -> Option<VolumeScalarStats> {
    let native: Vec<f32> = samples_norm
        .iter()
        .map(|&v| (hu_min + v as f64 * (hu_max - hu_min)) as f32)
        .collect();
    compute_scalar_stats(
        &native,
        ScalarStatsContext {
            spacing,
            dicom_window_center: None,
            dicom_window_width: None,
            norm_low: hu_min,
            norm_high: hu_max,
        },
    )
}
