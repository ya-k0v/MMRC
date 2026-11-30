/**
 * Предпросмотр осиротевших файлов: список с чекбоксами вместо удаления всех
 * файлов по одной кнопке. Удаляются только явно выбранные ключи.
 */
import fs from 'node:fs';

const read = file => fs.readFileSync(file, 'utf8');
const adminJs = read('public/js/admin.js');
const adminCss = read('public/css/admin.css');
const routes = read('src/routes/admin.js');
const validate = read('src/middleware/validate.js');
const modalJs = read('public/js/admin/modal.js');

describe('предпросмотр осиротевших файлов', () => {
  test('кнопка открывает список, а не удаляет файлы сразу', () => {
    expect(adminJs).toContain('id="stDbOrphanPreview"');
    expect(adminJs).toContain("'/api/admin/database/orphan-candidates'");
    expect(adminJs).toContain('class="st-orphan-cb"');
    expect(adminJs).toContain('body: JSON.stringify({ keys })');
    expect(adminJs).not.toContain("const dryRun = !confirm('Удалить осиротевшие файлы?");
  });

  test('модальное окно настроек тоже показывает список и не удаляет всё сразу', () => {
    expect(modalJs).toContain("'/api/admin/database/orphan-candidates'");
    expect(modalJs).toContain('class="st-orphan-cb"');
    expect(modalJs).toContain('body: JSON.stringify({ keys })');
    expect(modalJs).not.toContain('body: JSON.stringify({ dryRun: false })');
    expect(modalJs).not.toContain('Удалить осиротевшие файлы');
  });

  test('сервер отдаёт кандидатов и требует выбранные ключи для удаления', () => {
    expect(routes).toContain("router.get('/database/orphan-candidates'");
    expect(routes).toContain('collectStorageOrphansDetailed');
    expect(routes).toContain('Выберите файлы в списке осиротевших перед удалением');
    expect(validate).toContain('keys: z.array(z.string()).max(2000).optional()');
  });

  test('список остаётся в тёмной стилистике и без горизонтального скролла', () => {
    expect(adminCss).toContain('.st-orphan-preview {');
    expect(adminCss).toMatch(/\.st-orphan-row\s*\{[^}]*min-height:\s*var\(--touch-control-size\)/s);
    expect(adminCss).toMatch(/\.st-orphan-list\s*\{[^}]*overflow-y:\s*auto/s);
    expect(adminCss).toMatch(/\.st-orphan-info\s*\{[^}]*min-width:\s*0/s);
  });
});
