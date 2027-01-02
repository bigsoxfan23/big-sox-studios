import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { findBlockedFiles, fingerprint, hasBlockedName } from '../scripts/check-built-names.mjs';

const invented = [fingerprint('Quillfeather')];

test('finds the name however it is written', () => {
  for (const text of ['Ada Quillfeather', 'QUILLFEATHER SERVER', 'aria-label="ada-quillfeather"', 'Quill<b>feather</b>', 'Quill&#102;eather', 'Quill%66eather', 'Quíllfeather']) {
    assert.equal(hasBlockedName(text, invented), true, text);
  }
});

test('allows ordinary text', () => {
  for (const text of ['Ada', 'a quill and a feather', 'Studio Home Lab']) assert.equal(hasBlockedName(text, invented), false, text);
});

test('checks text, image notes and file names, and refuses an empty build', async (t) => {
  const folder = await mkdtemp(join(tmpdir(), 'built-names-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  await assert.rejects(findBlockedFiles(folder, invented), /empty/);
  await mkdir(join(folder, 'art'));
  await writeFile(join(folder, 'index.html'), '<h1>Ada</h1>');
  await writeFile(join(folder, 'art', 'lab.svg'), '<svg aria-label="Quillfeather lab"/>');
  await writeFile(join(folder, 'art', 'note.png'), Buffer.from('\0\0Author Quillfeather\0'));
  await writeFile(join(folder, 'quillfeather.txt'), 'hello');
  const { files, found } = await findBlockedFiles(folder, invented);
  assert.equal(files, 4);
  assert.deepEqual(found.sort(), [join('art', 'lab.svg'), join('art', 'note.png'), 'quillfeather.txt'].sort());
});
