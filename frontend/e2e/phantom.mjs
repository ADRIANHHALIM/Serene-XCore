import { API_BASE } from './fixtures.mjs';
// Deterministic synthetic CT phantom, explicit VR little endian, 1 mm voxels.
import { randomUUID } from 'node:crypto';

export function phantom() {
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
  const slices = Array.from({ length: 48 }, (_, z) => {
    const sop = uid + '.1.' + z;
    const meta = Buffer.concat([
      element(2, 1, 'OB', Buffer.from([0, 1])), element(2, 2, 'UI', ct),
      element(2, 3, 'UI', sop), element(2, 16, 'UI', '1.2.840.10008.1.2.1'),
      element(2, 18, 'UI', uid + '.3'),
    ]);
    const pixels = Buffer.alloc(64 * 64 * 2);
    for (let i = 0; i < 4096; i++) {
      const radius = Math.hypot(i % 64 - 32, (i >> 6) - 32, z - 24);
      if (radius < 20) pixels.writeUInt16LE(radius > 15 ? 2100 : 1200, i * 2);
    }
    return Buffer.concat([
      Buffer.alloc(128), Buffer.from('DICM'), element(2, 0, 'UL', meta.length), meta,
      element(8, 22, 'UI', ct), element(8, 24, 'UI', sop), element(8, 96, 'CS', 'CT'),
      element(32, 13, 'UI', uid + '.2'), element(32, 14, 'UI', uid),
      element(32, 19, 'IS', z + 1), element(32, 50, 'DS', '0\\0\\' + z),
      element(32, 55, 'DS', '1\\0\\0\\0\\1\\0'),
      element(40, 2, 'US', 1), element(40, 4, 'CS', 'MONOCHROME2'),
      element(40, 16, 'US', 64), element(40, 17, 'US', 64), element(40, 48, 'DS', '1\\1'),
      ...[16, 16, 15, 0].map((value, i) => element(40, 256 + i, 'US', value)),
      element(40, 4178, 'DS', '-1000'), element(40, 4179, 'DS', '1'),
      element(0x7fe0, 16, 'OW', pixels),
    ]);
  });
  return { uid, slices };
}

export async function uploadPhantom(request, owner, patientId) {
  const { uid, slices } = phantom();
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
