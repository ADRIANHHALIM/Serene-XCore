/**
 * A picture of the report as pixels, for the official PDF. The pane is already drawn on
 * the page: its image is taken from the canvas, its lines from the SVG over it, and the
 * few words around it are written again in the same places.
 */
const DRAWN = ['fill', 'fill-opacity', 'stroke', 'stroke-width', 'stroke-opacity', 'stroke-dasharray', 'stroke-linecap', 'stroke-linejoin', 'opacity', 'font-size', 'font-weight', 'font-family', 'text-anchor', 'paint-order', 'visibility', 'display', 'vector-effect', 'fill-rule'];

async function linesOf(svg, width, height, scale) {
  const copy = svg.cloneNode(true);
  const [from, to] = [svg, copy].map((root) => [...root.querySelectorAll('*')]);
  from.forEach((element, i) => {
    const style = getComputedStyle(element);
    // Styles come from the page's sheets, which a picture of its own does not have.
    to[i].setAttribute('style', DRAWN.map((name) => `${name}:${style.getPropertyValue(name).replaceAll('"', "'")}`).join(';'));
  });
  copy.querySelectorAll('.ws-hit').forEach((element) => element.remove());
  copy.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  copy.setAttribute('width', width * scale);
  copy.setAttribute('height', height * scale);
  copy.setAttribute('viewBox', `0 0 ${width} ${height}`);
  const image = new Image();
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(copy))}`;
  await image.decode();
  return image;
}

export async function rasterize(figure, { scale = 2.4, marks = true } = {}) {
  const box = figure.getBoundingClientRect();
  const place = (element) => { const rect = element.getBoundingClientRect(); return [rect.left - box.left, rect.top - box.top, rect.width, rect.height]; };
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(box.width * scale);
  canvas.height = Math.round(box.height * scale);
  const context = canvas.getContext('2d');
  context.fillStyle = '#fff'; // the paper, between two panes
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.scale(scale, scale);
  context.fillStyle = '#000';
  figure.querySelectorAll('.ws-pane').forEach((pane) => context.fillRect(...place(pane)));
  context.imageSmoothingQuality = 'high';
  figure.querySelectorAll('.ws-pane > canvas, .ws-pane > img').forEach((picture) => {
    const [x, y, width, height] = place(picture);
    if (picture.tagName === 'CANVAS') { context.drawImage(picture, x, y, width, height); return; }
    const fit = Math.min(width / picture.naturalWidth, height / picture.naturalHeight);
    const [w, h] = [picture.naturalWidth * fit, picture.naturalHeight * fit];
    context.drawImage(picture, x + ((width - w) / 2), y + ((height - h) / 2), w, h);
  });
  if (marks) {
    for (const svg of figure.querySelectorAll('.ws-overlay')) {
      const [x, y, width, height] = place(svg);
      // One after the other: later panes may lie over earlier ones.
      // eslint-disable-next-line no-await-in-loop
      const lines = await linesOf(svg, width, height, scale);
      context.save();
      context.beginPath();
      context.rect(x, y, width, height);
      context.clip();
      context.drawImage(lines, x, y, width, height);
      context.restore();
    }
  }
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  figure.querySelectorAll('.ws-side, .ws-scale span, .ws-teeth button, .ws-date').forEach((word) => {
    const style = getComputedStyle(word);
    if (style.display === 'none' || !word.textContent.trim()) return;
    const [x, y, width, height] = place(word);
    context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    context.lineWidth = 3;
    context.strokeStyle = '#000';
    context.strokeText(word.textContent, x + (width / 2), y + (height / 2));
    context.fillStyle = '#fff';
    context.fillText(word.textContent, x + (width / 2), y + (height / 2));
  });
  figure.querySelectorAll('.ws-scale i').forEach((bar) => {
    const [x, y, width, height] = place(bar);
    context.beginPath();
    context.moveTo(x + 0.5, y);
    context.lineTo(x + 0.5, y + height - 0.5);
    context.lineTo(x + width - 0.5, y + height - 0.5);
    context.lineTo(x + width - 0.5, y);
    context.lineWidth = 1.2;
    context.strokeStyle = '#fff';
    context.stroke();
  });
  return canvas.toDataURL('image/png');
}
