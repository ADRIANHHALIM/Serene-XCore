/** What a person may hand to the assistant, and how it is made ready to go. */
export const ACCEPTS = 'image/*,.pdf,.txt,.csv';
export const MOST_BYTES = 20 * 1024 * 1024; // of everything attached to one question
const LONGEST = 2560; // more than this is made smaller on the other side anyway

const bytesOf = (blob) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result.slice(reader.result.indexOf(',') + 1));
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(blob);
});

/** Drawn anew, which also leaves behind where, when, and with what it was taken. */
async function pictureFrom(file) {
  const bitmap = await createImageBitmap(file);
  const share = Math.min(1, LONGEST / Math.max(bitmap.width, bitmap.height));
  const canvas = new OffscreenCanvas(Math.max(1, Math.round(bitmap.width * share)), Math.max(1, Math.round(bitmap.height * share)));
  canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return canvas.convertToBlob({ type: 'image/jpeg', quality: 0.92 });
}

/** Rejects what the assistant cannot read. The name stays on this side: it is often that of a patient. */
export async function readFile(file) {
  const type = (file.type.startsWith('image/') && 'image/jpeg') || (/\.pdf$/i.test(file.name) && 'application/pdf') || (/\.(txt|csv)$/i.test(file.name) && 'text/plain');
  if (!type || !file.size) throw new TypeError('format');
  const blob = type === 'image/jpeg' ? await pictureFrom(file) : file;
  const data = await bytesOf(blob);
  return { id: crypto.randomUUID(), name: file.name, type, size: blob.size, data, picture: type === 'image/jpeg' ? `data:${type};base64,${data}` : null };
}
