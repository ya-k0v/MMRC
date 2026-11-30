/**
 * Проверки файлов не должны плодить уведомления: периодическая сверка
 * обновляет одну запись по ключу и закрывает её, когда проблем нет;
 * валидация в модальном окне пишет статус в строку, а не в центр уведомлений.
 */
import fs from 'node:fs';

const read = file => fs.readFileSync(file, 'utf8');
const serverJs = read('server.js');
const modalJs = read('public/js/admin/modal.js');
const notifyJs = read('public/js/admin/notifications.js');

describe('уведомления при проверке файлов', () => {
  test('периодическая сверка обновляет одно уведомление по ключу', () => {
    expect(serverJs).toContain('notificationsManager.upsert({');
    expect(serverJs).toContain("const reconcileKey = 'storage-reconcile';");
    expect(serverJs).toContain('key: reconcileKey,');
    expect(serverJs).toContain('notificationsManager.acknowledge(existing.id);');
    expect(serverJs).not.toContain("notificationsManager.add(\n          'storage_reconcile',");
  });

  test('проверка файлов в модальном окне не отправляет уведомления', () => {
    expect(modalJs).not.toContain('cleanup_prerequisite_missing');
    expect(modalJs).not.toContain('orphan_cleanup_prerequisite_missing');
    expect(modalJs).toContain("cleanupStatusEl.textContent = 'Сначала выполните проверку файлов.';");
    expect(modalJs).toContain("orphanedStatusEl.textContent = 'Отметьте хотя бы один файл в списке осиротевших.';");
  });

  test('клиент не рисует два тоста с одним id', () => {
    expect(notifyJs).toContain("document.querySelectorAll('.notification-toast[data-notification-id]')");
    expect(notifyJs).toContain('el.dataset.notificationId === id');
  });
});
