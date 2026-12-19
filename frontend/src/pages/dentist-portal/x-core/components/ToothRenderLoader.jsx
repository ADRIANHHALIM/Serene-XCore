import React, { useId } from 'react';
import AppIcon from '../../../../components/AppIcon';

// Minimalist anatomical molar silhouette (dual-cusp crown + tapered dual roots)
// framed inside a 100x116 viewBox for calm CBCT-slice style progressive rendering.
const MOLAR_PATH =
  'M19 42 C16 26 24 12 36 14 C42 15 46 21 50 21 C54 21 58 15 64 14 C76 12 84 26 81 42 '
  + 'C79 50 74 54 75 62 C76 74 79 92 71 103 C67 108 61 105 59 96 C57 86 55 74 50 74 '
  + 'C45 74 43 86 41 96 C39 105 33 108 29 103 C21 92 24 74 25 62 C26 54 21 50 19 42 Z';

const SLICE_LINES_Y = [28, 38, 48, 58, 68, 78, 88, 98];

const ToothRenderLoader = ({
  progress = 0,
  mode = 'uploading', // 'validating' | 'uploading' | 'scanning' | 'ready'
  size = 'md', // 'sm' | 'md'
}) => {
  const uid = useId();
  const clipId = `tooth-clip-${uid.replace(/:/g, '')}`;

  const isReady = mode === 'ready';
  const isScanning = mode === 'scanning';
  const isValidating = mode === 'validating';

  const clampedPct = isReady
    ? 100
    : isValidating
      ? 14
      : isScanning
        ? 92
        : Math.max(4, Math.min(100, Number(progress) || 0));

  // Molar occupies y ≈ 14..106 (height 92 units).
  const molarTop = 14;
  const molarBottom = 106;
  const molarHeight = molarBottom - molarTop;
  const fillHeight = (clampedPct / 100) * molarHeight;
  const fillY = molarBottom - fillHeight;

  const dimensionsClass = size === 'sm' ? 'h-20 w-[72px]' : 'h-28 w-[96px]';

  return (
    <div
      className={`relative flex shrink-0 items-center justify-center rounded-2xl border bg-slate-50/90 dark:bg-slate-900/90 ${
        isReady
          ? 'border-emerald-500/35'
          : 'border-slate-200 dark:border-slate-700/80'
      } ${dimensionsClass}`}
      aria-hidden="true"
    >
      <svg
        viewBox="0 0 100 116"
        className="h-[88%] w-[88%] overflow-visible"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        <defs>
          <clipPath id={clipId}>
            <path d={MOLAR_PATH} />
          </clipPath>
        </defs>

        {/* Unfilled recessed tooth silhouette */}
        <path
          d={MOLAR_PATH}
          className="fill-slate-200/70 dark:fill-slate-800/85"
        />

        {/* Subtle axial slice grid inside tooth (evokes CT reconstruction planes) */}
        <g clipPath={`url(#${clipId})`}>
          {SLICE_LINES_Y.map((y) => (
            <line
              key={y}
              x1="12"
              y1={y}
              x2="88"
              y2={y}
              className="stroke-slate-400/30 dark:stroke-slate-600/45"
              strokeWidth="1"
              strokeDasharray="3 3"
            />
          ))}

          {/* Progressive bottom-to-top rendered fill */}
          <rect
            x="0"
            y={fillY}
            width="100"
            height={fillHeight + 4}
            className={
              isReady
                ? 'fill-emerald-500/25 dark:fill-emerald-400/25 transition-all duration-500 ease-out'
                : 'fill-teal-500/25 dark:fill-teal-400/30 transition-all duration-300 ease-out'
            }
          />

          {/* Solid inner crown/root highlight lines revealed inside filled region */}
          <g
            clipPath={`url(#${clipId})`}
            style={{
              opacity: clampedPct > 35 ? 1 : 0,
              transition: 'opacity 300ms ease-out',
            }}
          >
            <path
              d="M36 37 C42 41 58 41 64 37"
              className={isReady ? 'stroke-emerald-600/45 dark:stroke-emerald-300/45' : 'stroke-teal-700/35 dark:stroke-teal-200/35'}
              strokeWidth="1.5"
              strokeLinecap="round"
            />
            <path
              d="M36 62 C35 72 34 83 33 93 M64 62 C65 72 66 83 67 93"
              className={isReady ? 'stroke-emerald-600/35 dark:stroke-emerald-300/35' : 'stroke-teal-700/25 dark:stroke-teal-200/25'}
              strokeWidth="1.4"
              strokeLinecap="round"
            />
          </g>

          {/* Active reconstruction meniscus / scan line */}
          {!isReady && !isScanning && (
            <line
              x1="10"
              y1={fillY}
              x2="90"
              y2={fillY}
              className="stroke-teal-600 dark:stroke-teal-300 transition-all duration-300 ease-out"
              strokeWidth="2"
            />
          )}

          {/* Sweeping axial slice bar while indexing DICOM headers */}
          {isScanning && (
            <g className="xcore-tooth-scan-active">
              <rect
                x="8"
                y="90"
                width="84"
                height="8"
                className="fill-teal-500/18 dark:fill-teal-400/22"
              />
              <line
                x1="8"
                y1="94"
                x2="92"
                y2="94"
                className="stroke-teal-600 dark:stroke-teal-300"
                strokeWidth="2"
              />
            </g>
          )}
        </g>

        {/* Crisp anatomical outline */}
        <path
          d={MOLAR_PATH}
          className={`transition-colors duration-300 ${
            isReady
              ? 'stroke-emerald-600 dark:stroke-emerald-400'
              : 'stroke-teal-700/80 dark:stroke-teal-300/85'
          }`}
          strokeWidth="2.2"
          strokeLinejoin="round"
          strokeLinecap="round"
        />

        {/* Side registration ticks tracking the active upload slice level */}
        {!isReady && !isScanning && (
          <g className="transition-all duration-300 ease-out">
            <line
              x1="4"
              y1={fillY}
              x2="11"
              y2={fillY}
              className="stroke-teal-600 dark:stroke-teal-300"
              strokeWidth="1.8"
              strokeLinecap="round"
            />
            <line
              x1="89"
              y1={fillY}
              x2="96"
              y2={fillY}
              className="stroke-teal-600 dark:stroke-teal-300"
              strokeWidth="1.8"
              strokeLinecap="round"
            />
          </g>
        )}
      </svg>

      {isReady && (
        <span className="absolute -right-1.5 -top-1.5 flex h-6 w-6 items-center justify-center rounded-full border-2 border-surface-elevated bg-emerald-500 text-white">
          <AppIcon name="Check" size={12} />
        </span>
      )}
    </div>
  );
};

export default ToothRenderLoader;
