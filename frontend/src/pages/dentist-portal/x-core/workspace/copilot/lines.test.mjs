import test from 'node:test';
import assert from 'node:assert/strict';
import { linesOf } from './lines.mjs';

test('baris yang terpotong di tengah huruf tetap terbaca utuh', async () => {
  const bytes = new TextEncoder().encode('{"text":"≈ 1,3 mm"}\n{"type":"done"}');
  for (const step of [1, 7, bytes.length]) {
    const stream = new ReadableStream({ start(control) { for (let i = 0; i < bytes.length; i += step) control.enqueue(bytes.slice(i, i + step)); control.close(); } });
    const seen = [];
    for await (const line of linesOf(stream)) seen.push(line);
    assert.deepEqual(seen, [{ text: '≈ 1,3 mm' }, { type: 'done' }]);
  }
});
