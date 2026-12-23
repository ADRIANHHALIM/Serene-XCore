import { API_BASE } from './fixtures.mjs';
// Deterministic synthetic CT phantoms, explicit VR little endian.
import { randomUUID } from 'node:crypto';

/** A ball with a shell, 1 mm voxels. `grey(x, y, z)` is the stored value of a voxel. */
const BALL = { size: [64, 64, 48], mm: 1, grey: (x, y, z) => { const radius = Math.hypot(x - 32, y - 32, z - 24); return radius < 20 ? (radius > 15 ? 2100 : 1200) : 0; } };

/**
 * Both jaw joints: condyles of bone around marrow on their necks, each under a socket with
 * 2.5 mm between them at the top, the right one turned by 24 degrees and the left one by 12.
 */
export const JAW_JOINTS = {
  size: [146, 70, 60], mm: 0.8,
  grey: (i, j, k) => {
    const [px, py, h] = [i * 0.8, j * 0.8, (k * 0.8) - 24];
    if (j < 3) return 0; // air in front of the face, as in every scan
    for (const [x0, turn] of [[20, 24], [96, -12]]) {
      const [x, y] = [px - x0, py - 28];
      if (Math.hypot(x, y) > 20) continue;
      const [c, s] = [Math.cos((turn * Math.PI) / 180), Math.sin((turn * Math.PI) / 180)];
      const [a, b] = [(x * c) + (y * s), (y * c) - (x * s)];
      const within = (A, B, C = Infinity) => ((a / A) ** 2) + ((b / B) ** 2) + ((h / C) ** 2) <= 1;
      const neck = Math.max(0.42, 1 + (h * 0.06));
      if (h < 0) { if (within(9.5 * neck, 4 * Math.max(0.7, neck))) return within((9.5 * neck) - 1.4, (4 * Math.max(0.7, neck)) - 1.4) ? 1250 : 2400; continue; }
      if (within(9.5, 4, 5)) return within(8.1, 2.6, 3.6) ? 1250 : 2400;
      if (!within(12.5, 6, 7.5) && within(16.5, 11, 11.5)) return 2450;
      if (h > 4 && Math.abs(Math.abs(a) - 14.5) < 1 && Math.abs(b) < 6) return 2450; // the skull goes on upwards
    }
    return 1050;
  },
};

export function phantom({ size: [width, height, depth], mm, grey } = BALL) {
  const uid = '2.25.' + BigInt('0x' + randomUUID().replaceAll('-', ''));
  const ct = '1.2.840.10008.5.1.4.1.1.2';
  function element(group, tag, vr, value) {
    let data = Buffer.isBuffer(value) ? value : Buffer.from(String(value));
    if (vr === 'US' || vr === 'UL') {
      data = Buffer.alloc(vr === 'US' ? 2 : 4);
      data.writeUIntLE(value, 0, data.length);
    }
    if (data.length % 2) data = Buffer.concat([data, Buffer.from([vr === 'UI' ? 0 : 32])]);
    const header = Buffer.alloc(['OW', 'OB'].includes(vr) ? 12 : 8);
    header.writeUInt16LE(group);
    header.writeUInt16LE(tag, 2);
    header.write(vr, 4);
    header.writeUIntLE(data.length, header.length === 12 ? 8 : 6, header.length === 12 ? 4 : 2);
    return Buffer.concat([header, data]);
  }
  const slices = Array.from({ length: depth }, (_, z) => {
    const sop = uid + '.1.' + z;
    const meta = Buffer.concat([
      element(2, 1, 'OB', Buffer.from([0, 1])), element(2, 2, 'UI', ct),
      element(2, 3, 'UI', sop), element(2, 16, 'UI', '1.2.840.10008.1.2.1'),
      element(2, 18, 'UI', uid + '.3'),
    ]);
    const pixels = Buffer.alloc(width * height * 2);
    for (let i = 0; i < width * height; i++) pixels.writeUInt16LE(grey(i % width, Math.floor(i / width), z), i * 2);
    return Buffer.concat([
      Buffer.alloc(128), Buffer.from('DICM'), element(2, 0, 'UL', meta.length), meta,
      element(8, 22, 'UI', ct), element(8, 24, 'UI', sop), element(8, 96, 'CS', 'CT'),
      element(32, 13, 'UI', uid + '.2'), element(32, 14, 'UI', uid),
      element(32, 19, 'IS', z + 1), element(32, 50, 'DS', '0\\0\\' + (z * mm).toFixed(3)),
      element(32, 55, 'DS', '1\\0\\0\\0\\1\\0'),
      element(40, 2, 'US', 1), element(40, 4, 'CS', 'MONOCHROME2'),
      element(40, 16, 'US', height), element(40, 17, 'US', width), element(40, 48, 'DS', mm + '\\' + mm),
      ...[16, 16, 15, 0].map((value, i) => element(40, 256 + i, 'US', value)),
      element(40, 4178, 'DS', '-1000'), element(40, 4179, 'DS', '1'),
      element(0x7fe0, 16, 'OW', pixels),
    ]);
  });
  return { uid, slices };
}

export async function uploadPhantom(request, owner, patientId, shape) {
  const { uid, slices } = phantom(shape);
  const multipart = new FormData();
  multipart.append('patientId', String(patientId));
  slices.forEach((slice, z) => multipart.append('files', new Blob([slice], { type: 'application/dicom' }), z + '.dcm'));
  const response = await request.post(API_BASE + '/x-core/upload', {
    headers: { Authorization: 'Bearer ' + owner.token }, multipart,
  });
  if (!response.ok()) throw Error('Synthetic upload failed with HTTP ' + response.status());
  const { id: studyId, folderName } = await response.json();
  return { uid, studyId, folderName };
}
