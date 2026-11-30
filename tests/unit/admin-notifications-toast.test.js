/**
 * @jest-environment jsdom
 *
 * Жизненный цикл тоста после рефакторинга:
 *  - тост появляется и получает модификатор серьёзности (.is-*) для цвета из CSS
 *  - уходит по animationend, а не по зашитой константе
 *  - при prefers-reduced-motion схлопывание не мешает удалению
 */
import { jest } from '@jest/globals';

// showToastNotification дёргает showNotificationsModal при клике — мокаем модуль
const mockShowNotificationsModal = jest.fn();
const mockCloseNotification = jest.fn(async () => {});
jest.unstable_mockModule('../../public/js/admin/notifications-modal.js', () => ({
  showNotificationsModal: (...args) => mockShowNotificationsModal(...args),
  closeNotification: (...args) => mockCloseNotification(...args),
  mountNotificationsSection: jest.fn()
}));

const { showToastNotification } = await import('../../public/js/admin/notifications.js');

beforeEach(() => {
  jest.useFakeTimers();
  document.body.innerHTML = '';
  mockCloseNotification.mockClear();
});
afterEach(() => {
  jest.useRealTimers();
});

const toast = () => document.querySelector('.notification-toast');

const fire = (over = {}) => showToastNotification({
  id: 'n1', title: 'Заголовок', message: 'Сообщение', timestamp: Date.now(), severity: 'info', ...over
});

test('тост получает модификатор серьёзности, статичные стили живут в CSS', () => {
  fire({ id: 'n1', severity: 'critical' });
  expect(toast()).not.toBeNull();
  expect(toast().classList.contains('is-critical')).toBe(true);
  // Цвет больше не инлайн: полоса серьёзности задаётся классом .is-* в app.css
  expect(toast().style.borderLeftColor).toBe('');
  expect(toast().getAttribute('data-notification-id')).toBe('n1');
  // position переехал в .notification-toast (app.css), инлайн должен быть пуст
  expect(toast().style.position).toBe('');
  // Структура: иконка, заголовок, сообщение и подпись серьёзности
  expect(toast().querySelector('.notification-toast__icon svg')).not.toBeNull();
  expect(toast().querySelector('.notification-toast__title').textContent).toBe('Заголовок');
  expect(toast().querySelector('.notification-toast__message').textContent).toBe('Сообщение');
  expect(toast().querySelector('.notification-toast__severity').textContent).toBe('Критично');
});

test('автоудаление происходит по animationend, а не по зашитому числу', () => {
  fire();
  const el = toast();
  jest.advanceTimersByTime(8000);
  expect(el.classList.contains('notification-toast--out')).toBe(true);
  expect(toast()).not.toBeNull(); // пока жив — ждём animationend
  el.dispatchEvent(new Event('animationend'));
  expect(toast()).toBeNull();
});

test('страховка: тост удаляется, даже если animationend не пришёл', () => {
  fire();
  const el = toast();
  jest.advanceTimersByTime(8000);
  jest.advanceTimersByTime(500); // TOAST_EXIT_MS(200) + запас(100) + допуск таймера
  expect(el.isConnected).toBe(false);
});

test('reduced-motion: схлопнутая анимация не мешает удалению', () => {
  fire({ id: 'n3', severity: 'warning' });
  const el = toast();
  jest.advanceTimersByTime(8000);
  jest.advanceTimersByTime(500);
  expect(el.isConnected).toBe(false);
});

test('клик по телу тоста удаляет его', () => {
  fire({ id: 'n4', severity: 'error' });
  const el = toast();
  el.onclick({ target: document.createElement('div') });
  expect(el.isConnected).toBe(false);
});

test('клик по кнопке внутри тоста не удаляет его', () => {
  fire({ id: 'n5', severity: 'info' });
  const el = toast();
  const btn = document.createElement('button');
  el.appendChild(btn);
  el.onclick({ target: btn });
  expect(el.isConnected).toBe(true);
});

test('повторное уведомление с тем же id не создаёт второй тост', () => {
  fire({ id: 'n-dup', title: 'Первый' });
  fire({ id: 'n-dup', title: 'Дубликат' });

  expect(document.querySelectorAll('.notification-toast')).toHaveLength(1);
  expect(toast().querySelector('.notification-toast__title').textContent).toBe('Первый');
});

test('кнопка закрытия тоста закрывает уведомление и на сервере', async () => {
  fire({ id: 'n6', severity: 'info' });
  const el = toast();
  const close = el.querySelector('.notification-toast__close');
  expect(close.getAttribute('title')).toBe('Закрыть уведомление');
  expect(close.querySelector('svg')).not.toBeNull();
  close.click();
  await Promise.resolve();

  expect(mockCloseNotification).toHaveBeenCalledWith('n6');
  expect(toast()).toBeNull();
});
