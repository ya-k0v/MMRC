/**
 * Очистка осиротевших файлов: локальный бэкенд не должен удалять файл дважды,
 * а список keys ограничивает удаление только выбранными кандидатами.
 */
import fs from 'node:fs';
import path from 'node:path';

const { initDatabase, closeDatabase, getDatabase } = await import('../../src/database/database.js');
const { saveFileMetadata } = await import('../../src/database/files-metadata.js');
const { getDevicesPath, getDataRoot } = await import('../../src/config/settings-manager.js');
const { cleanupOrphanedFiles } = await import('../../src/database/cleanup-orphaned-files.js');

const dir = path.join(getDevicesPath(), 'cleanup-orphan-test');

function storageKey(filePath) {
  return path.relative(getDataRoot(), filePath).replace(/\\/g, '/');
}

beforeAll(async () => {
  await initDatabase(':memory:');
});

beforeEach(async () => {
  fs.mkdirSync(dir, { recursive: true });
  await getDatabase().run('DELETE FROM files_metadata');
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

afterAll(async () => {
  await closeDatabase();
});

test('локальный бэкенд удаляет выбранного сироту один раз и считает её в deleted', async () => {
  const tracked = path.join(dir, 'tracked.mp4');
  const orphan = path.join(dir, 'orphan.mp4');
  fs.writeFileSync(tracked, 'data');
  fs.writeFileSync(orphan, 'data');

  await saveFileMetadata({
    deviceId: 'cleanup-test',
    safeName: 'tracked.mp4',
    originalName: 'tracked.mp4',
    filePath: tracked,
    fileSize: 4,
    md5Hash: 'hash',
    fileMtime: Date.now()
  });

  let storageDeleteCalls = 0;
  const storage = {
    isLocal: true,
    async delete() {
      storageDeleteCalls++;
      throw new Error('локальный файл не должен удаляться через storage');
    }
  };

  const result = await cleanupOrphanedFiles(
    { dryRun: false, keys: [storageKey(orphan)] },
    storage
  );

  expect(result).toMatchObject({ deleted: 1, errors: [], requested: 1 });
  expect(storageDeleteCalls).toBe(0);
  expect(fs.existsSync(orphan)).toBe(false);
  expect(fs.existsSync(tracked)).toBe(true);
});

test('keys ограничивает удаление: слайды папки и невыбранный файл остаются', async () => {
  const selected = path.join(dir, 'selected.mp4');
  const untouched = path.join(dir, 'untouched.mp4');
  const folder = path.join(dir, 'deck');
  const slide = path.join(folder, 'page.1.png');
  fs.writeFileSync(selected, 'data');
  fs.writeFileSync(untouched, 'data');
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(slide, 'data');

  await saveFileMetadata({
    deviceId: 'cleanup-test',
    safeName: 'deck',
    originalName: 'deck',
    filePath: folder,
    fileSize: 0,
    md5Hash: '',
    fileMtime: Date.now(),
    contentType: 'folder',
    pagesCount: 1
  });

  const result = await cleanupOrphanedFiles(
    { dryRun: false, keys: [storageKey(selected)] },
    { isLocal: true }
  );

  expect(result).toMatchObject({ deleted: 1, errors: [] });
  expect(fs.existsSync(selected)).toBe(false);
  expect(fs.existsSync(untouched)).toBe(true);
  expect(fs.existsSync(slide)).toBe(true);
});

test('dryRun оставляет файлы на месте', async () => {
  const orphan = path.join(dir, 'orphan.mp4');
  fs.writeFileSync(orphan, 'data');

  const result = await cleanupOrphanedFiles({ dryRun: true }, { isLocal: true });

  expect(result).toMatchObject({ deleted: 0, errors: [] });
  expect(fs.existsSync(orphan)).toBe(true);
});

test('S3/MinIO: удаляются только выбранные объекты, служебные префиксы не трогаются', async () => {
  const deleted = [];
  const storage = {
    isLocal: false,
    async list() {
      return [
        'content/dev/selected.mp4',
        'content/dev/untouched.mp4',
        'content/dev/deck/page.1.png',
        'streams/live/index.m3u8'
      ];
    },
    async stat(key) {
      return { size: 10, modifiedAt: Date.now() };
    },
    async delete(key) {
      deleted.push(key);
    }
  };

  await saveFileMetadata({
    deviceId: 'cleanup-test',
    safeName: 'deck',
    originalName: 'deck',
    filePath: path.join(dir, 'deck'),
    fileSize: 0,
    md5Hash: '',
    fileMtime: Date.now(),
    contentType: 'folder',
    pagesCount: 1
  });

  const result = await cleanupOrphanedFiles(
    { dryRun: false, keys: ['content/dev/selected.mp4', 'streams/live/index.m3u8'] },
    storage
  );

  expect(result).toMatchObject({ deleted: 1, errors: [], requested: 2 });
  expect(deleted).toEqual(['content/dev/selected.mp4']);
});

test('S3/MinIO: dryRun не вызывает delete даже при переданных keys', async () => {
  const deleted = [];
  const storage = {
    isLocal: false,
    async list() { return ['content/dev/orphan.mp4']; },
    async stat() { return { size: 10 }; },
    async delete(key) { deleted.push(key); }
  };

  const result = await cleanupOrphanedFiles(
    { dryRun: true, keys: ['content/dev/orphan.mp4'] },
    storage
  );

  expect(result).toMatchObject({ deleted: 0, orphaned: 1, errors: [] });
  expect(deleted).toEqual([]);
});
