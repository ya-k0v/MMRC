/**
 * Очистка осиротевших файлов в /content/.
 * Кандидаты берутся из того же классификатора, что и отчёт сверки: слайды
 * папок из БД, служебные префиксы и временные файлы не попадают в удаление.
 * Удаляются только явно выбранные ключи (keys) — предпросмотр в админке.
 */

import { getDataRoot } from '../config/settings-manager.js';
import { isLocalStorage } from '../storage/sync.js';
import { collectStorageOrphansDetailed } from '../storage/reconcile.js';
import { getCurrentStorage } from '../storage/current.js';
import fs from 'node:fs';
import path from 'node:path';
import { createModuleLogger } from '../utils/logger.js';
const logger = createModuleLogger('file');

/**
 * Найти и удалить осиротевшие файлы.
 * @param {Object} options
 * @param {boolean} options.dryRun - только посчитать, не удалять
 * @param {Array<string>} options.excludeExtensions - расширения, которые не трогаем
 * @param {Array<string>|null} options.keys - конкретные ключи из предпросмотра;
 *   null оставляет прежнее поведение для внутренних вызовов, но админка всегда
 *   передаёт только выбранные пользователем ключи.
 * @param {object} storage - провайдер хранилища (по умолчанию getCurrentStorage())
 * @returns {Promise<Object>} { checked, orphaned, deleted, errors, totalSizeMB, dryRun, requested, skipped }
 */
export async function cleanupOrphanedFiles(
  { dryRun = false, excludeExtensions = [], keys = null } = {},
  storage = null
) {
  try {
    const activeStorage = storage || getCurrentStorage();
    logger.info('[CleanupOrphaned] Starting orphaned files cleanup', {
      dryRun,
      excludeExtensions,
      requestedKeys: Array.isArray(keys) ? keys.length : null
    });

    const scan = await collectStorageOrphansDetailed({ storage: activeStorage });
    if (scan.error) throw new Error(scan.error);

    // path.extname() отдаёт расширение с точкой; принимаем оба вида.
    const excluded = new Set(excludeExtensions.map((ext) => {
      const value = String(ext).toLowerCase();
      return value.startsWith('.') ? value : `.${value}`;
    }));

    let candidates = scan.candidates;
    if (excluded.size) {
      candidates = candidates.filter((candidate) => !excluded.has(`.${String(candidate.ext || '').toLowerCase()}`));
    }

    // Ключи приходят из UI, но сверяются со свежим серверным списком:
    // подсунутый клиентом путь не может удалить произвольный файл.
    const requested = Array.isArray(keys) ? new Set(keys.map(String)) : null;
    if (requested) {
      candidates = candidates.filter((candidate) => requested.has(candidate.key));
    }

    const totalSize = candidates.reduce((sum, candidate) => sum + (Number(candidate.size) || 0), 0);
    const skipped = scan.reported - candidates.length;
    logger.info('[CleanupOrphaned] Candidates selected', {
      checked: scan.reported,
      candidates: candidates.length,
      skipped,
      totalSizeMB: (totalSize / 1024 / 1024).toFixed(2)
    });

    let deleted = 0;
    const errors = [];
    const root = getDataRoot();

    for (const candidate of candidates) {
      try {
        if (dryRun) {
          logger.info('[CleanupOrphaned] Would delete orphaned file (dry run)', { key: candidate.key });
          continue;
        }

        const localPath = path.resolve(root, candidate.key);
        if (localPath !== root && !localPath.startsWith(root + path.sep)) {
          throw new Error(`Path outside data root: ${candidate.key}`);
        }

        if (activeStorage && !isLocalStorage(activeStorage)) {
          // В S3-primary основным является объект; локальная materialized-копия
          // может существовать — удаляем её после подтверждённого DELETE.
          await activeStorage.delete(candidate.key);
          if (fs.existsSync(localPath)) fs.unlinkSync(localPath);
        } else {
          // Локальный бэкенд: storage.delete() и unlink удаляли бы один и тот же
          // файл дважды (ENOENT), поэтому достаточно одного unlink.
          fs.unlinkSync(localPath);
        }

        deleted++;
        logger.info('[CleanupOrphaned] Deleted orphaned file', {
          key: candidate.key,
          size: candidate.size
        });
      } catch (err) {
        errors.push({ key: candidate.key, error: err.message });
        logger.error('[CleanupOrphaned] Failed to delete orphaned file', {
          key: candidate.key,
          error: err.message
        });
      }
    }

    const result = {
      checked: scan.reported,
      orphaned: candidates.length,
      deleted: dryRun ? 0 : deleted,
      errors,
      totalSizeMB: parseFloat((totalSize / 1024 / 1024).toFixed(2)),
      dryRun,
      requested: requested ? requested.size : null,
      skipped
    };

    logger.info('[CleanupOrphaned] Cleanup completed', result);
    return result;
  } catch (error) {
    logger.error('[CleanupOrphaned] Cleanup failed', {
      error: error.message,
      stack: error.stack
    });
    throw error;
  }
}
