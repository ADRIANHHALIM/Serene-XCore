/** Shapes that solids leave on a picture. Points are projected as [x, y, off the plane]. */

const minus = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [(a[1] * b[2]) - (a[2] * b[1]), (a[2] * b[0]) - (a[0] * b[2]), (a[0] * b[1]) - (a[1] * b[0])];
const unit = (a) => { const size = Math.hypot(...a) || 1; return a.map((value) => value / size); };
const add = (a, ...parts) => a.map((value, axis) => parts.reduce((sum, [direction, by]) => sum + (direction[axis] * by), value));

/** Stretches of a projected line that stay within `reach` millimetres of the picture. */
export function runsWithin(line, reach) {
  const runs = [];
  let run = [];
  line.forEach((point) => {
    if (Math.abs(point[2]) <= reach) run.push(point);
    else if (run.length) { runs.push(run); run = []; }
  });
  return run.length ? [...runs, run] : runs;
}

/** Outline of a cylinder: where a picture cuts it (empty when it does not), or its whole
 * shadow in a radiograph or panoramic. */
export function cylinderOutline([collar, apex], radius, toScreen, shadow, beyond = 0) {
  const axis = unit(minus(apex, collar));
  const side = unit(cross(axis, Math.abs(axis[0]) < 0.8 ? [1, 0, 0] : [0, 1, 0]));
  const other = cross(axis, side);
  const end = add(apex, [axis, beyond]);
  const around = Array.from({ length: 48 }, (_, i) => { const a = (i * Math.PI) / 24; return [Math.cos(a) * radius, Math.sin(a) * radius]; });
  const rims = [collar, end].map((centre) => around.map(([a, b]) => toScreen(add(centre, [side, a], [other, b]))));
  const hits = [];
  const between = (a, b) => {
    if ((a[2] <= 0) === (b[2] <= 0)) return;
    const f = a[2] / (a[2] - b[2]);
    hits.push([a[0] + ((b[0] - a[0]) * f), a[1] + ((b[1] - a[1]) * f)]);
  };
  if (shadow) rims.forEach((rim) => rim.forEach(([x, y]) => hits.push([x, y])));
  else {
    rims[0].forEach((point, i) => between(point, rims[1][i]));
    rims.forEach((rim) => rim.forEach((point, i) => between(point, rim[(i + 1) % rim.length])));
  }
  return hull(hits);
}

function hull(points) {
  if (points.length < 3) return [];
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const turn = (o, a, b) => ((a[0] - o[0]) * (b[1] - o[1])) - ((a[1] - o[1]) * (b[0] - o[0]));
  const half = (list) => list.reduce((chain, point) => {
    while (chain.length > 1 && turn(chain.at(-2), chain.at(-1), point) <= 0) chain.pop();
    chain.push(point);
    return chain;
  }, []);
  return [...half(sorted).slice(0, -1), ...half([...sorted].reverse()).slice(0, -1)];
}

/** Both walls of a tube along a line on the screen, closed with a round end on each side. */
export function tubeOutline(points, radius) {
  const line = points.filter((p, i) => i === 0 || Math.hypot(p[0] - points[i - 1][0], p[1] - points[i - 1][1]) > 0.01);
  if (line.length < 2) return [];
  const normals = line.map((_, i) => {
    const [a, b] = [line[Math.max(0, i - 1)], line[Math.min(line.length - 1, i + 1)]];
    const long = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    return [-(b[1] - a[1]) / long, (b[0] - a[0]) / long];
  });
  const wall = (side) => line.map(([x, y], i) => [x + (normals[i][0] * radius * side), y + (normals[i][1] * radius * side)]);
  const cap = ([x, y], [nx, ny], turn) => Array.from({ length: 7 }, (_, i) => {
    const angle = Math.atan2(ny, nx) - ((Math.PI * (i + 1)) / 8) * turn;
    return [x + (Math.cos(angle) * radius), y + (Math.sin(angle) * radius)];
  });
  return [...wall(1), ...cap(line.at(-1), normals.at(-1), 1), ...wall(-1).reverse(), ...cap(line[0], normals[0].map((v) => -v), 1)];
}
