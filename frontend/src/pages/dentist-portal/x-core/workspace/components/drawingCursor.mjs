// Same geometry for the native pointer, keyboard and Copilot. Each arm has
// a dark edge for light pixels. Leave the target itself completely clear.
export const arms = 'M-11 0H-4.5M4.5 0H11M0-11V-4.5M0 4.5V11';
const cursor = `<svg xmlns="http://www.w3.org/2000/svg" width="27" height="27" viewBox="-13.5 -13.5 27 27" fill="none" stroke-linecap="round">
  <path d="${arms}" stroke="#101117" stroke-width="3.5"/>
  <path d="${arms}" stroke="#f7d338" stroke-width="1.5"/>
</svg>`;

// The hotspot is the centre pixel. A native cursor stays in sync even while
// the next volumetric slice is rendering.
export const drawingCursor = `url("data:image/svg+xml,${encodeURIComponent(cursor)}") 13 13, crosshair`;
