/**
 * Модальные окна для admin панели
 * @module admin/modal
 */

import { 
  getAndroidIcon, 
  getUsersIcon, 
  getKeyIcon, 
  getLockIcon, 
  getUnlockIcon, 
  getTrashIcon, 
  getSuccessIcon, 
  getSettingsIcon, 
  getDownloadIcon, 
  getUpDownloadIcon,
  getCloseIcon,
  getWarningIcon,
  getCheckIcon,
  getBellIcon,
  getMobileIcon,
  getDeviceIcon,
  getSearchIcon,
  getHourglassIcon,
  getChevronLeftIcon,
  getChevronRightIcon,
  getChevronDownIcon,
  getChevronUpIcon,
  getRestartIcon
} from '../shared/svg-icons.js';
import { escapeHtml } from '../shared/utils.js';

const escapeJsStringForAttr = (value) => escapeHtml(JSON.stringify(value ?? ''));
const modalHistoryStack = [];
let activeModalEscHandler = null;
const SERVICE_LOGS_TYPING_CHUNK = 84;
const SERVICE_LOGS_TYPING_DELAY_MS = 10;
const SERVICE_LOGS_FAST_APPEND_THRESHOLD = 3200;
const SERVICE_LOGS_MAX_TYPING_QUEUE = 24000;
const SERVICE_LOGS_MAX_CHARS = 350000;
let serviceLogsViewerState = null;

function bindModalOverlayHandlers(overlay) {
  if (!overlay) return;

  // Закрываем только при "точном" клике по фону:
  // pointerdown и pointerup должны произойти на overlay.
  let pointerDownOnOverlay = false;
  overlay.onclick = null;
  overlay.onpointerdown = (e) => {
    pointerDownOnOverlay = e.target === overlay;
  };
  overlay.onpointerup = (e) => {
    const shouldClose = pointerDownOnOverlay && e.target === overlay;
    pointerDownOnOverlay = false;
    if (shouldClose) {
      closeModal();
    }
  };
  overlay.onpointercancel = () => {
    pointerDownOnOverlay = false;
  };
}

function bindModalEscHandler() {
  if (activeModalEscHandler) {
    document.removeEventListener('keydown', activeModalEscHandler);
  }

  activeModalEscHandler = (e) => {
    if (e.key !== 'Escape') return;

    if (modalHistoryStack.length > 0) {
      goBackModal();
      return;
    }

    closeModal();
  };

  document.addEventListener('keydown', activeModalEscHandler);
}

export function goBackModal() {
  stopServiceLogsViewer();

  const overlay = document.getElementById('modalOverlay');
  const modalContent = document.getElementById('modalContent');
  if (!overlay || !modalContent) return;

  const previousState = modalHistoryStack.pop();
  if (!previousState) return;

  while (modalContent.firstChild) {
    modalContent.removeChild(modalContent.firstChild);
  }

  modalContent.style.maxWidth = previousState.maxWidth || '600px';
  previousState.nodes.forEach((node) => {
    modalContent.appendChild(node);
  });

  overlay.style.display = 'flex';
  bindModalOverlayHandlers(overlay);
  bindModalEscHandler();
}

async function reportModalNotification(payload = {}) {
  try {
    if (typeof window.adminFetch !== 'function') return;

    await window.adminFetch('/api/notifications/report', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        type: payload.type || 'admin_modal_event',
        severity: payload.severity || 'warning',
        title: payload.title || 'Ошибка в модальном окне',
        message: payload.message || '',
        details: payload.details || {},
        key: payload.key || null,
        source: 'admin-modal'
      })
    });
  } catch (error) {
    console.error('[Modal] Failed to report notification:', error);
  }
}

function stopServiceLogsViewer() {
  const state = serviceLogsViewerState;
  if (!state) return;

  if (state.socket) {
    state.socket.emit('logs/unsubscribe');
    state.socket.disconnect();
  }

  if (state.typeTimer) {
    clearTimeout(state.typeTimer);
  }

  serviceLogsViewerState = null;
}

function getServiceLogsElements() {
  return {
    outputEl: document.getElementById('serviceLogsOutput'),
    statusEl: document.getElementById('serviceLogsStatus'),
    linesSelectEl: document.getElementById('serviceLogsLinesSelect'),
    autoscrollEl: document.getElementById('serviceLogsAutoscroll')
  };
}

function clampServiceLogsLines(value) {
  const parsed = Number.parseInt(String(value ?? ''), 10);
  if (!Number.isFinite(parsed)) return 200;
  return Math.max(20, Math.min(2000, parsed));
}

function setServiceLogsStatus(text, color = 'var(--muted)') {
  const { statusEl } = getServiceLogsElements();
  if (!statusEl) return;
  statusEl.textContent = text || '';
  statusEl.style.color = color;
}

const SERVICE_LOG_LEVEL_LABELS = { error: 'ERR', warn: 'WRN', warning: 'WRN', info: 'INF', debug: 'DBG' };

function formatServiceLogLine(rawLine) {
  try {
    const obj = JSON.parse(rawLine);
    const level = (obj.level || '').toLowerCase();
    const ts = obj.timestamp || obj.time || obj.t || '';
    const mod = obj.module || obj.category || '';
    const message = obj.message || obj.msg || rawLine;

    const skip = new Set(['level','message','msg','timestamp','time','t','module','category','service']);
    let rest = message;
    const extra = Object.entries(obj).filter(([k]) => !skip.has(k));
    if (extra.length) {
      try { const o = {}; extra.forEach(([k, v]) => o[k] = v); rest += ' ' + JSON.stringify(o); } catch {}
    }

    const label = SERVICE_LOG_LEVEL_LABELS[level] || (level ? level.toUpperCase().slice(0, 5) : '');

    const parts = [];
    if (ts) parts.push(`<span class="lg-ts">${escapeHtml(ts)}</span>`);
    if (label) parts.push(`<span class="lg-level">${label}</span>`);
    if (mod) parts.push(`<span class="lg-mod">[${escapeHtml(mod)}]</span>`);
    parts.push(`<span class="lg-msg">${escapeHtml(rest)}</span>`);

    return `<div class="lg-line" data-level="${escapeHtml(level)}">${parts.join(' ')}</div>`;
  } catch {
    return `<div class="lg-line"><span class="lg-msg">${escapeHtml(rawLine)}</span></div>`;
  }
}

function formatServiceLogLines(arr) {
  return arr.map(formatServiceLogLine).join('');
}

function trimServiceLogsOutput(outputEl) {
  if (!outputEl) return;
  const lines = outputEl.querySelectorAll('.lg-line');
  const maxLines = Math.ceil(SERVICE_LOGS_MAX_CHARS / 80);
  while (lines.length > maxLines) {
    lines[0].remove();
  }
}

function getServiceLogTextContent() {
  const el = document.getElementById('serviceLogsOutput');
  if (!el) return '';
  const divs = el.querySelectorAll('.lg-line');
  if (divs.length === 0) return el.textContent || '';
  return Array.from(divs).map(d => d.textContent).join('\n');
}

function flushServiceLogsTypewriterQueue(state, outputEl) {
  if (!outputEl) return;

  if (state.typeTimer) {
    clearTimeout(state.typeTimer);
    state.typeTimer = null;
  }

  state.isTyping = false;

  if (state.htmlQueue) {
    outputEl.insertAdjacentHTML('beforeend', state.htmlQueue);
    state.htmlQueue = '';
    trimServiceLogsOutput(outputEl);

    if (state.autoScroll) {
      outputEl.scrollTop = outputEl.scrollHeight;
    }
  }
}

function runServiceLogsTypewriter() {
  const state = serviceLogsViewerState;
  if (!state || state.isTyping) return;

  const { outputEl } = getServiceLogsElements();
  if (!outputEl) {
    stopServiceLogsViewer();
    return;
  }

  state.isTyping = true;

  const step = () => {
    const activeState = serviceLogsViewerState;
    if (!activeState || activeState !== state) return;

    const { outputEl: liveOutput } = getServiceLogsElements();
    if (!liveOutput) {
      stopServiceLogsViewer();
      return;
    }

    if (!activeState.htmlQueue.length) {
      activeState.isTyping = false;
      activeState.typeTimer = null;
      return;
    }

    const chunkSize = Math.min(SERVICE_LOGS_TYPING_CHUNK, activeState.htmlQueue.length);
    const chunk = activeState.htmlQueue.slice(0, chunkSize);
    activeState.htmlQueue = activeState.htmlQueue.slice(chunk.length);
    liveOutput.insertAdjacentHTML('beforeend', chunk);
    trimServiceLogsOutput(liveOutput);

    if (activeState.autoScroll) {
      liveOutput.scrollTop = liveOutput.scrollHeight;
    }

    activeState.typeTimer = window.setTimeout(step, SERVICE_LOGS_TYPING_DELAY_MS);
  };

  step();
}

function enqueueServiceLogsText(text, options = {}) {
  if (!text || !serviceLogsViewerState) return;

  const state = serviceLogsViewerState;
  const { outputEl } = getServiceLogsElements();
  if (!outputEl) return;

  const forceImmediate = Boolean(options.forceImmediate);
  const hasPendingOverflow = (state.htmlQueue.length + text.length) > SERVICE_LOGS_MAX_TYPING_QUEUE;
  const shouldAppendImmediately = forceImmediate || text.length >= SERVICE_LOGS_FAST_APPEND_THRESHOLD || hasPendingOverflow;

  if (shouldAppendImmediately) {
    flushServiceLogsTypewriterQueue(state, outputEl);
    outputEl.insertAdjacentHTML('beforeend', text);
    trimServiceLogsOutput(outputEl);

    if (state.autoScroll) {
      outputEl.scrollTop = outputEl.scrollHeight;
    }
    return;
  }

  state.htmlQueue += text;
  runServiceLogsTypewriter();
}

function openServiceLogsModal(adminFetch) {
  stopServiceLogsViewer();

  const content = `
    <div class="lg lg--modal">
      <div class="lg-toolbar">
        <select id="serviceLogsLevelSelect" class="input lg-field lg-field--level" aria-label="Уровень логов">
          <option value="combined">все</option>
          <option value="error">error</option>
          <option value="warn">warn</option>
          <option value="info">info</option>
          <option value="debug">debug</option>
        </select>

        <select id="serviceLogsModuleSelect" class="input lg-field lg-field--module" aria-label="Модуль">
          <option value="">все модули</option>
          <option value="api">api</option>
          <option value="auth">auth</option>
          <option value="convert">convert</option>
          <option value="db">db</option>
          <option value="device">device</option>
          <option value="file">file</option>
          <option value="hero">hero</option>
          <option value="http">http</option>
          <option value="resolver">resolver</option>
          <option value="security">security</option>
          <option value="socket">socket</option>
          <option value="stream">stream</option>
          <option value="system">system</option>
          <option value="video">video</option>
        </select>

        <select id="serviceLogsLinesSelect" class="input lg-field lg-field--lines" aria-label="Строк">
          <option value="100" selected>100</option>
          <option value="200">200</option>
          <option value="500">500</option>
          <option value="1000">1000</option>
          <option value="2000">2000</option>
        </select>

        <label class="lg-check">
          <input id="serviceLogsAutoscroll" type="checkbox" checked /> Авто
        </label>

        <div class="lg-spacer"></div>
        <button id="serviceLogsRefreshBtn" class="secondary lg-btn" type="button">Обновить</button>
        <button id="serviceLogsClearBtn" class="secondary lg-btn" type="button">Очистить</button>
      </div>

      <div id="serviceLogsStatus" class="lg-info"></div>

      <pre id="serviceLogsOutput" class="lg-output"></pre>
    </div>
  `;

  showModal(`${getSettingsIcon(18)} Логи сервиса`, content, { maxWidth: 'min(96vw, 1400px)' });

  setTimeout(() => {
    const levelSelect = document.getElementById('serviceLogsLevelSelect');
    const moduleSelect = document.getElementById('serviceLogsModuleSelect');
    const linesSelectEl = document.getElementById('serviceLogsLinesSelect');
    const autoscrollEl = document.getElementById('serviceLogsAutoscroll');
    const refreshBtn = document.getElementById('serviceLogsRefreshBtn');
    const clearBtn = document.getElementById('serviceLogsClearBtn');
    const outputEl = document.getElementById('serviceLogsOutput');

    if (!outputEl || !linesSelectEl || !autoscrollEl || !refreshBtn || !clearBtn || !levelSelect || !moduleSelect) return;

    serviceLogsViewerState = {
      socket: null,
      typeTimer: null,
      isTyping: false,
      htmlQueue: '',
      autoScroll: true,
      linesLimit: clampServiceLogsLines(linesSelectEl.value),
      level: 'combined',
      module: ''
    };

    const logSocket = io('/service-logs', {
      transports: ['websocket'],
      auth: { token: localStorage.getItem('accessToken') }
    });
    serviceLogsViewerState.socket = logSocket;

    const subscribeToServiceLogs = () => {
      const state = serviceLogsViewerState;
      if (!state?.socket) return;
      state.socket.emit('logs/subscribe', {
        level: state.level,
        module: state.module,
        lines: state.linesLimit
      });
    };

    logSocket.on('ready', subscribeToServiceLogs);

    logSocket.on('connect_error', (err) => {
      setServiceLogsStatus(`Ошибка WS: ${err.message}`, 'var(--danger)');
    });

    // Сервер шлёт 'error' при переполнении лимита зрителей/невалидном токене.
    logSocket.on('error', (err) => {
      setServiceLogsStatus(`Ошибка WS: ${err?.message || 'Отклонено'}`, 'var(--danger)');
    });

    autoscrollEl.onchange = () => {
      if (!serviceLogsViewerState) return;
      serviceLogsViewerState.autoScroll = autoscrollEl.checked;
      if (serviceLogsViewerState.autoScroll) outputEl.scrollTop = outputEl.scrollHeight;
    };

    function onFilterChange() {
      if (!serviceLogsViewerState || !serviceLogsViewerState.socket) return;
      serviceLogsViewerState.level = levelSelect.value;
      serviceLogsViewerState.module = moduleSelect.value;
      subscribeToServiceLogs();
    }

    levelSelect.onchange = onFilterChange;
    moduleSelect.onchange = onFilterChange;

    linesSelectEl.onchange = () => {
      if (!serviceLogsViewerState) return;
      serviceLogsViewerState.linesLimit = clampServiceLogsLines(linesSelectEl.value);
      subscribeToServiceLogs();
    };

    refreshBtn.onclick = subscribeToServiceLogs;

    clearBtn.onclick = () => {
      outputEl.innerHTML = '';
      if (serviceLogsViewerState) {
        if (serviceLogsViewerState.typeTimer) clearTimeout(serviceLogsViewerState.typeTimer);
        serviceLogsViewerState.isTyping = false;
        serviceLogsViewerState.htmlQueue = '';
      }
      setServiceLogsStatus('Окно логов очищено.', 'var(--muted)');
    };

    logSocket.on('logs/chunk', (data) => {
      const state = serviceLogsViewerState;
      if (!state) return;

      const lines = Array.isArray(data.lines) ? data.lines : [];
      if (lines.length) {
        const chunkHtml = formatServiceLogLines(lines);
        enqueueServiceLogsText(chunkHtml, { forceImmediate: lines.length > 120 });
      }

      const sourceText = data.fileName ? `Файл: ${data.fileName}` : 'Логи сервиса';
      setServiceLogsStatus(`${sourceText} • реальное время`, 'var(--muted)');
    });

    logSocket.on('logs/reset', (data) => {
      const state = serviceLogsViewerState;
      if (!state) return;

      if (state.typeTimer) clearTimeout(state.typeTimer);
      state.isTyping = false;
      outputEl.innerHTML = '';
      state.htmlQueue = '';

      const sourceText = data.fileName ? `Файл: ${data.fileName}` : 'Логи сервиса';
      setServiceLogsStatus(`${sourceText} • подключение...`, 'var(--muted)');
    });
  }, 0);
}

export function showModal(title, content, options = {}) {
  const overlay = document.getElementById('modalOverlay');
  const modalContent = document.getElementById('modalContent');

  if (!overlay || !modalContent) return;

  // Доступность: диалог и возврат фокуса к кнопке, его открывшей.
  modalContent.setAttribute('role', 'dialog');
  modalContent.setAttribute('aria-modal', 'true');
  modalContent.setAttribute('aria-label', String(title || 'Диалог'));
  if (!window.__mmrcModalReturnFocus) window.__mmrcModalReturnFocus = document.activeElement;

  const isNestedModal = overlay.style.display === 'flex' && modalContent.childNodes.length > 0;
  if (!isNestedModal) {
    modalHistoryStack.length = 0;
  } else if (options.pushHistory !== false) {
    modalHistoryStack.push({
      nodes: Array.from(modalContent.childNodes),
      maxWidth: modalContent.style.maxWidth || '600px'
    });
  }

  const requestedMaxWidth = typeof options.maxWidth === 'string' && options.maxWidth.trim()
    ? options.maxWidth.trim()
    : '600px';
  modalContent.style.maxWidth = requestedMaxWidth;
  
  // Очищаем содержимое модального окна безопасным способом
  while (modalContent.firstChild) {
    modalContent.removeChild(modalContent.firstChild);
  }
  
  const header = document.createElement('div');
  header.className = 'header';
  header.style.cssText = 'display:flex; justify-content:space-between; align-items:center;';

  const headerLeft = document.createElement('div');
  headerLeft.style.cssText = 'display:flex; align-items:center; gap:8px; min-width:0; flex:1;';

  if (modalHistoryStack.length > 0 && options.showBack !== false) {
    const backBtn = document.createElement('button');
    backBtn.className = 'secondary';
    backBtn.onclick = goBackModal;
    backBtn.style.cssText = 'min-width:auto; padding:8px 10px; display:flex; align-items:center; justify-content:center;';
    backBtn.innerHTML = `${getChevronLeftIcon(16)} Назад`;
    headerLeft.appendChild(backBtn);
  }
  
  const titleEl = document.createElement('div');
  titleEl.className = 'title';
  titleEl.style.cssText = 'font-weight:600; font-size:1.1rem; color:var(--text-primary); display:flex; align-items:center; gap:8px;';
  
  // Проверяем, есть ли в заголовке SVG иконка
  const svgMatch = title.match(/<svg[^>]*>[\s\S]*?<\/svg>/i);
  
  if (svgMatch) {
    // Если есть SVG иконка, используем её
    titleEl.insertAdjacentHTML('beforeend', svgMatch[0]);
    // Убираем SVG из заголовка для получения чистого текста
    let cleanTitle = title.replace(/<svg[^>]*>[\s\S]*?<\/svg>/gi, '').trim();
    const titleText = document.createTextNode(cleanTitle);
    titleEl.appendChild(titleText);
  } else {
    // Если иконки нет, добавляем иконку настроек по умолчанию
    titleEl.insertAdjacentHTML('beforeend', getSettingsIcon(18));
    const titleText = document.createTextNode(title);
    titleEl.appendChild(titleText);
  }
  
  headerLeft.appendChild(titleEl);
  header.appendChild(headerLeft);

  const headerRight = document.createElement('div');
  headerRight.style.cssText = 'display:flex; align-items:center; gap:8px; flex-shrink:0;';

  if (typeof options.onViewServiceLogs === 'function') {
    const logsBtn = document.createElement('button');
    logsBtn.className = 'secondary';
    logsBtn.type = 'button';
    logsBtn.title = 'Просмотр логов сервиса';
    logsBtn.style.cssText = 'min-width:auto; padding:8px 10px; display:flex; align-items:center; justify-content:center;';
    logsBtn.textContent = 'Логи';
    logsBtn.onclick = async () => {
      if (logsBtn.disabled) return;
      try {
        await options.onViewServiceLogs(logsBtn);
      } catch (error) {
        console.error('[Modal] View service logs action failed:', error);
      }
    };
    headerRight.appendChild(logsBtn);
  }

  if (typeof options.onRestartService === 'function') {
    const restartBtn = document.createElement('button');
    restartBtn.className = 'secondary';
    restartBtn.type = 'button';
    restartBtn.title = 'Перезапустить сервис';
    restartBtn.style.cssText = 'min-width:auto; padding:8px 10px; display:flex; align-items:center; justify-content:center; font-weight:700;';
    restartBtn.innerHTML = getRestartIcon(16);
    restartBtn.onclick = async () => {
      if (restartBtn.disabled) return;
      try {
        await options.onRestartService(restartBtn);
      } catch (error) {
        console.error('[Modal] Restart service action failed:', error);
      }
    };
    headerRight.appendChild(restartBtn);
  }
  
  const closeBtn = document.createElement('button');
  closeBtn.className = 'secondary';
  closeBtn.onclick = closeModal;
  closeBtn.style.cssText = 'min-width:auto; padding:8px; display:flex; align-items:center; justify-content:center;';
  // getCloseIcon возвращает безопасную SVG иконку из константы
  closeBtn.insertAdjacentHTML('beforeend', getCloseIcon(18));

  headerRight.appendChild(closeBtn);
  header.appendChild(headerRight);
  modalContent.appendChild(header);
  
  const contentDiv = document.createElement('div');
  contentDiv.style.cssText = 'margin-top:var(--space-sm);';
  
  // Используем временный контейнер для безопасного парсинга HTML
  // Примечание: вызывающий код должен экранировать пользовательские данные через escapeHtml
  if (content && typeof content === 'string') {
    // Создаем временный контейнер вне DOM для парсинга
    const tempContainer = document.createElement('div');
    // Используем insertAdjacentHTML вместо innerHTML для лучшей безопасности
    // Это все еще требует, чтобы вызывающий код экранировал пользовательские данные
    tempContainer.insertAdjacentHTML('beforeend', content);
    // Перемещаем узлы из временного контейнера
    while (tempContainer.firstChild) {
      contentDiv.appendChild(tempContainer.firstChild);
    }
  } else {
    // Если content не строка, используем textContent
    contentDiv.textContent = content || '';
  }
  
  modalContent.appendChild(contentDiv);
  
  overlay.style.display = 'flex';

  bindModalOverlayHandlers(overlay);
  bindModalEscHandler();
}

export function closeModal() {
  stopServiceLogsViewer();

  const overlay = document.getElementById('modalOverlay');
  if (overlay) {
    overlay.style.display = 'none';
    overlay.scrollTop = 0;
  }

  if (window.__mmrcModalReturnFocus && typeof window.__mmrcModalReturnFocus.focus === 'function') {
    window.__mmrcModalReturnFocus.focus();
  }
  delete window.__mmrcModalReturnFocus;

  modalHistoryStack.length = 0;
  if (activeModalEscHandler) {
    document.removeEventListener('keydown', activeModalEscHandler);
    activeModalEscHandler = null;
  }

  if (typeof window.__importConfirmResolve === 'function') {
    window.__importConfirmResolve(false);
    delete window.__importConfirmResolve;
  }
}

// Глобальные функции для onclick
window.closeModal = closeModal;
window.goBackModal = goBackModal;
window.showUsersModal = showUsersModal;

export function showDevicesModal(adminFetch, loadDevices, renderTVList, openDevice, renderFilesPane) {
  const DEVICE_ID_PATTERN = /^[A-Za-z0-9_-]+$/;

  const content = `
    <div style="display:flex; flex-direction:column; gap:var(--space-sm);">
      <div>
        <label style="display:block; margin-bottom:4px; font-weight:500;">ID устройства</label>
        <input id="modalDeviceId" class="input" placeholder="TV001" required />
        <div class="meta" style="margin-top:6px; color:var(--text-secondary); font-size:0.8rem;">Только буквы, цифры, _ и - (без пробелов)</div>
      </div>
      
      <div>
        <label style="display:block; margin-bottom:4px; font-weight:500;">Имя устройства</label>
        <input id="modalDeviceName" class="input" placeholder="001 Комната на первом этаже" />
      </div>
      
      <div id="modalError" style="color:var(--danger); font-size:0.875rem; display:none;"></div>
      
      <button id="modalCreateDevice" class="primary" style="width:100%;">Создать устройство</button>
    </div>
  `;
  
  showModal(`${getAndroidIcon(18)} Новое устройство`, content);
  
  // Обработчики
  setTimeout(() => {
    const deviceIdInput = document.getElementById('modalDeviceId');
    const deviceNameInput = document.getElementById('modalDeviceName');
    const createBtn = document.getElementById('modalCreateDevice');
    const errorEl = document.getElementById('modalError');
    
    if (!deviceIdInput || !createBtn) return;
    
    const doCreate = async () => {
      const device_id = deviceIdInput.value.trim();
      const name = deviceNameInput.value.trim();
      
      if (!device_id) {
        errorEl.textContent = 'Введите ID устройства';
        errorEl.style.display = 'block';
        return;
      }

      if (!DEVICE_ID_PATTERN.test(device_id)) {
        errorEl.textContent = 'ID устройства может содержать только буквы, цифры, _ и - (без пробелов)';
        errorEl.style.display = 'block';
        return;
      }
      
      createBtn.disabled = true;
      createBtn.textContent = 'Создание...';
      errorEl.style.display = 'none';
      
      try {
        const res = await adminFetch('/api/devices', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ device_id, name })
        });
        
        if (res.ok) {
          closeModal();
          await loadDevices();
          renderTVList();
          openDevice(device_id);
          renderFilesPane(device_id);
        } else {
          const error = await res.json();
          errorEl.textContent = error.error || 'Ошибка создания';
          errorEl.style.display = 'block';
          createBtn.disabled = false;
          createBtn.textContent = 'Создать устройство';
        }
      } catch (err) {
        errorEl.textContent = 'Ошибка подключения';
        errorEl.style.display = 'block';
        createBtn.disabled = false;
        createBtn.textContent = 'Создать устройство';
      }
    };
    
    createBtn.onclick = doCreate;
    deviceIdInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') doCreate(); });
    deviceNameInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') doCreate(); });
    deviceIdInput.focus();
  }, 100);
}

function renderModuleRoles() {
  const modules = window.__modulesData || [];
  let html = '';
  for (const mod of modules) {
    if (!mod.enabled) continue;
    for (const role of (mod.roles || [])) {
      const label = mod.roleLabels?.[role] || role;
      html += `<option value="${role}">${label}</option>\n`;
    }
  }
  return html;
}

export async function showUsersModal(adminFetch) {
  // Сохраняем adminFetch в window для использования в inline onclick
  window.adminFetch = adminFetch;
  
  // Состояние для поиска и пагинации
  window.usersModalState = {
    allUsers: [],
    filteredUsers: [],
    currentPage: 1,
    itemsPerPage: 5,
    searchQuery: '',
    authTab: 'local',
    selectedUserId: null,
    allDevicesById: {}
  };
  
  const content = `
    <style>
      #usersModalLayout {
        display: grid;
        grid-template-columns: minmax(300px, 360px) minmax(0, 1fr);
        gap: var(--space-sm);
      }

      #usersModalLayout .users-modal-panel {
        padding: var(--space-sm);
        background: var(--panel-2);
        border: 1px solid var(--border);
        border-radius: var(--radius-sm);
      }

      #usersModalLayout .modal-user-row {
        cursor: pointer;
        border: 1px solid transparent;
        transition: background-color 0.15s ease, border-color 0.15s ease;
      }

      #usersModalLayout .modal-user-row:hover {
        background: var(--panel-2);
      }

      #usersModalLayout .modal-user-row.selected {
        border-color: var(--brand);
        background: var(--panel-2);
      }

      #usersModalLayout .users-tab-btn.active {
        background: var(--brand);
        border-color: var(--brand);
        color: var(--panel);
      }

      @media (max-width: 960px) {
        #usersModalLayout {
          grid-template-columns: 1fr;
        }
      }
    </style>

    <div id="usersModalLayout">
      <div style="display:flex; flex-direction:column; gap:var(--space-sm);">
        <div class="users-modal-panel">
          <div style="margin-bottom:var(--space-sm); font-weight:600;">Создать пользователя</div>
          <div style="display:flex; flex-direction:column; gap:var(--space-sm);">
            <input id="modalUsername" class="input" placeholder="Логин" />
            <input id="modalFullName" class="input" placeholder="ФИО" />
            <input id="modalPassword" class="input" type="password" placeholder="Пароль (мин. 8 символов)" />
            <select id="modalRole" class="input">
              <option value="speaker">Speaker (управление контентом)</option>
              <option value="manager">Manager (загрузка/удаление своих файлов)</option>
              <option value="admin">Admin (полный доступ)</option>
              ${renderModuleRoles()}
            </select>
            <div id="modalUserError" style="color:var(--danger); font-size:0.875rem; display:none;"></div>
            <button id="modalCreateUser" class="primary">Создать пользователя</button>
          </div>
        </div>

        <div class="users-modal-panel">
          <div style="display:flex; align-items:center; justify-content:space-between; gap:var(--space-sm); margin-bottom:var(--space-sm);">
            <div style="font-weight:600;">Устройства пользователя</div>
            <div class="meta" id="modalSelectedUserDevicesCount" style="color:var(--text-secondary);"></div>
          </div>
          <div id="modalSelectedUserDevicesPanel" style="display:flex; flex-direction:column; gap:var(--space-2xs); min-height:140px; max-height:280px; overflow-y:auto;">
            <div class="meta" style="color:var(--text-secondary);">Выберите пользователя в списке справа, чтобы увидеть доступные ему устройства.</div>
          </div>
        </div>
      </div>

      <div class="users-modal-panel" style="display:flex; flex-direction:column; min-height:520px;">
        <div style="margin-bottom:var(--space-sm); font-weight:600;">Список пользователей</div>

        <div style="display:flex; gap:var(--space-2xs); margin-bottom:var(--space-sm);">
          <button id="modalUsersTabLocal" class="secondary users-tab-btn active" data-users-auth-tab="local" style="flex:1;">LOCAL</button>
          <button id="modalUsersTabLdap" class="secondary users-tab-btn" data-users-auth-tab="ldap" style="flex:1;">LDAP</button>
        </div>

        <div style="margin-bottom:var(--space-sm);">
          <input 
            id="modalUsersSearch" 
            class="input" 
            type="text" 
            placeholder="Поиск по логину или ФИО..." 
            style="width:100%;"
          />
        </div>

        <div id="modalUsersList" style="display:flex; flex-direction:column; gap:var(--space-sm); min-height:280px;">
          <div class="meta" style="text-align:center; padding:var(--space-md);">Загрузка...</div>
        </div>

        <div id="modalUsersPagination" style="display:flex; justify-content:space-between; align-items:center; margin-top:auto; padding-top:var(--space-sm); border-top:1px solid var(--border);">
          <div class="meta" id="modalUsersPaginationInfo" style="color:var(--text-secondary);"></div>
          <div style="display:flex; gap:var(--space-2xs); align-items:center;">
            <button 
              id="modalUsersPrevPage" 
              class="secondary" 
              style="min-width:auto; padding:6px 12px;"
              disabled
            >
              ${getChevronLeftIcon(16)} Назад
            </button>
            <span class="meta" id="modalUsersPageInfo" style="padding:0 var(--space-sm);"></span>
            <button 
              id="modalUsersNextPage" 
              class="secondary" 
              style="min-width:auto; padding:6px 12px;"
              disabled
            >
              Вперед ${getChevronRightIcon(16)}
            </button>
          </div>
        </div>
      </div>
    </div>
  `;
  
  showModal(`${getUsersIcon(18)} Управление пользователями`, content, { maxWidth: '1200px' });
  
  // Загружаем список пользователей
  setTimeout(() => {
    loadModalUsersList(adminFetch);
    setupUsersModalHandlers(adminFetch);
  }, 100);
  
  // Обработчик создания
  setTimeout(() => {
    const usernameInput = document.getElementById('modalUsername');
    const fullNameInput = document.getElementById('modalFullName');
    const passwordInput = document.getElementById('modalPassword');
    const roleSelect = document.getElementById('modalRole');
    const createBtn = document.getElementById('modalCreateUser');
    const errorEl = document.getElementById('modalUserError');
    
    if (!createBtn) return;
    
    const doCreate = async () => {
      const username = usernameInput.value.trim();
      const full_name = fullNameInput.value.trim();
      const password = passwordInput.value;
      const role = roleSelect.value;
      
      if (!username || !full_name || !password) {
        errorEl.textContent = 'Заполните все поля';
        errorEl.style.display = 'block';
        return;
      }

      if (password.length < 8) {
        errorEl.textContent = 'Пароль минимум 8 символов';
        errorEl.style.display = 'block';
        return;
      }
      
      createBtn.disabled = true;
      createBtn.textContent = 'Создание...';
      errorEl.style.display = 'none';
      
      try {
        const res = await adminFetch('/api/auth/register', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username, full_name, password, role })
        });
        
        if (res.ok) {
          usernameInput.value = '';
          fullNameInput.value = '';
          passwordInput.value = '';
          roleSelect.value = 'speaker';
          await loadModalUsersList(adminFetch);
        } else {
          const error = await res.json();
          errorEl.textContent = error.error || 'Ошибка создания';
          errorEl.style.display = 'block';
        }
      } catch (err) {
        errorEl.textContent = 'Ошибка подключения';
        errorEl.style.display = 'block';
      } finally {
        createBtn.disabled = false;
        createBtn.textContent = 'Создать пользователя';
      }
    };
    
    createBtn.onclick = doCreate;
    usernameInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') doCreate(); });
    fullNameInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') doCreate(); });
    passwordInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') doCreate(); });
    usernameInput.focus();
  }, 100);
}

async function loadModalUsersList(adminFetch) {
  const container = document.getElementById('modalUsersList');
  if (!container) return;
  
  // Инициализируем состояние, если его еще нет
  if (!window.usersModalState) {
    window.usersModalState = {
      allUsers: [],
      filteredUsers: [],
      currentPage: 1,
      itemsPerPage: 5,
      searchQuery: '',
      authTab: 'local',
      selectedUserId: null,
      allDevicesById: {}
    };
  }
  
  try {
    const [usersRes, devicesRes] = await Promise.all([
      adminFetch('/api/auth/users'),
      adminFetch('/api/devices')
    ]);
    const users = await usersRes.json();
    const devices = await devicesRes.json();

    window.usersModalState.allDevicesById = Array.isArray(devices)
      ? devices.reduce((acc, d) => {
        if (d && d.device_id) {
          acc[d.device_id] = d;
        }
        return acc;
      }, {})
      : {};
    
    // Загружаем количество устройств для каждого пользователя
    const usersWithDeviceCount = await Promise.all(users.map(async (u) => {
      try {
        const devicesRes = await adminFetch(`/api/auth/users/${u.id}/devices`);
        const deviceIds = await devicesRes.json();
        const normalizedDeviceIds = Array.isArray(deviceIds) ? deviceIds : [];
        return {
          ...u,
          deviceIds: normalizedDeviceIds,
          deviceCount: normalizedDeviceIds.length
        };
      } catch (err) {
        return { ...u, deviceIds: [], deviceCount: 0 };
      }
    }));
    
    // Сохраняем всех пользователей в состояние
    window.usersModalState.allUsers = usersWithDeviceCount;

    if (window.usersModalState.selectedUserId !== null) {
      const stillExists = usersWithDeviceCount.some((u) => Number(u.id) === Number(window.usersModalState.selectedUserId));
      if (!stillExists) {
        window.usersModalState.selectedUserId = null;
      }
    }
    
    // Применяем фильтрацию и пагинацию
    filterAndRenderUsers(adminFetch);
    
  } catch (err) {
    container.innerHTML = '<div class="meta" style="color:var(--danger); text-align:center;">Ошибка загрузки</div>';
  }
}

function setupUsersModalHandlers(adminFetch) {
  const searchInput = document.getElementById('modalUsersSearch');
  const prevBtn = document.getElementById('modalUsersPrevPage');
  const nextBtn = document.getElementById('modalUsersNextPage');
  const tabButtons = Array.from(document.querySelectorAll('[data-users-auth-tab]'));
  
  if (!searchInput || !prevBtn || !nextBtn) return;

  tabButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      const nextTab = btn.getAttribute('data-users-auth-tab') === 'ldap' ? 'ldap' : 'local';
      if (window.usersModalState.authTab === nextTab) return;
      window.usersModalState.authTab = nextTab;
      window.usersModalState.currentPage = 1;
      filterAndRenderUsers(adminFetch);
    });
  });
  
  // Обработчик поиска с debounce
  let searchTimeout;
  searchInput.addEventListener('input', (e) => {
    clearTimeout(searchTimeout);
    searchTimeout = setTimeout(() => {
      window.usersModalState.searchQuery = e.target.value.trim().toLowerCase();
      window.usersModalState.currentPage = 1; // Сбрасываем на первую страницу при поиске
      filterAndRenderUsers(adminFetch);
    }, 300);
  });
  
  // Обработчики пагинации
  prevBtn.onclick = () => {
    if (window.usersModalState.currentPage > 1) {
      window.usersModalState.currentPage--;
      filterAndRenderUsers(adminFetch);
    }
  };
  
  nextBtn.onclick = () => {
    const totalPages = Math.ceil(window.usersModalState.filteredUsers.length / window.usersModalState.itemsPerPage);
    if (window.usersModalState.currentPage < totalPages) {
      window.usersModalState.currentPage++;
      filterAndRenderUsers(adminFetch);
    }
  };
}

function filterAndRenderUsers(adminFetch) {
  const state = window.usersModalState;
  const container = document.getElementById('modalUsersList');
  const paginationInfo = document.getElementById('modalUsersPaginationInfo');
  const pageInfo = document.getElementById('modalUsersPageInfo');
  const prevBtn = document.getElementById('modalUsersPrevPage');
  const nextBtn = document.getElementById('modalUsersNextPage');
  const localTabBtn = document.getElementById('modalUsersTabLocal');
  const ldapTabBtn = document.getElementById('modalUsersTabLdap');
  
  if (!container) return;

  const localCount = state.allUsers.filter((u) => String(u.auth_source || 'local').toLowerCase() !== 'ldap').length;
  const ldapCount = state.allUsers.filter((u) => String(u.auth_source || 'local').toLowerCase() === 'ldap').length;

  if (localTabBtn) {
    localTabBtn.textContent = `LOCAL (${localCount})`;
    localTabBtn.classList.toggle('active', state.authTab !== 'ldap');
  }
  if (ldapTabBtn) {
    ldapTabBtn.textContent = `LDAP (${ldapCount})`;
    ldapTabBtn.classList.toggle('active', state.authTab === 'ldap');
  }
  
  // Фильтрация пользователей
  state.filteredUsers = state.allUsers.filter((u) => {
    const authSource = String(u.auth_source || 'local').toLowerCase();
    const matchesTab = state.authTab === 'ldap' ? authSource === 'ldap' : authSource !== 'ldap';
    if (!matchesTab) return false;

    if (!state.searchQuery) return true;
    return (
      u.username.toLowerCase().includes(state.searchQuery) ||
      (u.full_name && u.full_name.toLowerCase().includes(state.searchQuery))
    );
  });

  const hasSelectedInCurrentFilter = state.filteredUsers.some((u) => Number(u.id) === Number(state.selectedUserId));
  if (!hasSelectedInCurrentFilter) {
    state.selectedUserId = null;
  }
  
  // Вычисляем пагинацию
  const totalPages = Math.ceil(state.filteredUsers.length / state.itemsPerPage);
  if (totalPages === 0) {
    state.currentPage = 1;
  } else if (state.currentPage > totalPages) {
    state.currentPage = totalPages;
  }
  const startIndex = (state.currentPage - 1) * state.itemsPerPage;
  const endIndex = startIndex + state.itemsPerPage;
  const pageUsers = state.filteredUsers.slice(startIndex, endIndex);
  
  // Обновляем информацию о пагинации
  if (paginationInfo) {
    const total = state.filteredUsers.length;
    const showing = total > 0 ? `${startIndex + 1}-${Math.min(endIndex, total)}` : '0';
    paginationInfo.textContent = total > 0 
      ? `Показано ${showing} из ${total}` 
      : state.searchQuery ? 'Ничего не найдено' : 'Нет пользователей';
  }
  
  if (pageInfo) {
    pageInfo.textContent = totalPages > 0 ? `Страница ${state.currentPage} из ${totalPages}` : '';
  }
  
  // Обновляем кнопки пагинации
  if (prevBtn) {
    prevBtn.disabled = state.currentPage <= 1;
  }
  if (nextBtn) {
    nextBtn.disabled = state.currentPage >= totalPages || totalPages === 0;
  }
  
  // Рендерим пользователей текущей страницы
  if (pageUsers.length === 0) {
    container.innerHTML = state.searchQuery 
      ? '<div class="meta" style="text-align:center; padding:var(--space-md);">Ничего не найдено</div>'
      : '<div class="meta" style="text-align:center; padding:var(--space-md);">Нет пользователей</div>';
    renderSelectedUserDevicesPanel();
    return;
  }
  
  container.innerHTML = pageUsers.map(u => {
    const safeUsername = escapeHtml(u.username || '');
    const safeFullName = escapeHtml(u.full_name || '');
    const authSource = String(u.auth_source || 'local').toLowerCase();
    const deviceCountLabel = Number.isFinite(Number(u.deviceCount)) ? Number(u.deviceCount) : 0;
    const safeUserId = Number.isFinite(Number(u.id)) ? Number(u.id) : 0;
    const usernameArg = escapeJsStringForAttr(u.username || '');
    const roleArg = escapeJsStringForAttr(u.role || '');
    const isLdapUser = authSource === 'ldap';
    const isSelected = Number(state.selectedUserId) === safeUserId;
    return `
      <div class="item modal-user-row ${isSelected ? 'selected' : ''}" style="display:flex; justify-content:space-between; align-items:center; gap:var(--space-sm);" onclick="selectUserInUsersModal(${safeUserId})">
        <div style="flex:1; min-width:0;">
          <div style="display:flex; align-items:center; gap:var(--space-2xs); flex-wrap:wrap;">
            <strong>${safeUsername}</strong>
            ${isLdapUser ? '<span class="role-badge" style="background:var(--warning); color:var(--panel);">LDAP</span>' : '<span class="role-badge">LOCAL</span>'}
            ${u.role === 'admin' ? '<span class="role-badge" style="background:var(--brand); color:var(--panel);">ADMIN</span>' : ''}
            ${u.role === 'manager' ? '<span class="role-badge" style="background:var(--warning); color:var(--panel);">MANAGER</span>' : ''}
            ${u.role === 'speaker' ? '<span class="role-badge" style="background:var(--success); color:var(--panel);">SPEAKER</span>' : ''}
            ${u.role === 'hero_admin' ? '<span class="role-badge" style="background:var(--warning); color:var(--panel);">HERO ADMIN</span>' : ''}
            ${!u.is_active ? '<span class="role-badge" style="background:var(--danger); color:var(--panel);">OFF</span>' : ''}
          </div>
          <div class="meta">${safeFullName}</div>
          ${u.role === 'speaker' || u.role === 'manager' ? `<div class="meta" style="font-size:0.75rem; color:var(--text-secondary);">Устройств: ${deviceCountLabel}</div>` : ''}
        </div>
        <div style="display:flex; gap:4px; flex-shrink:0;">
          ${window.currentUser && window.currentUser.role === 'admin' ? `<button class="secondary" style="min-width:auto; padding:6px 10px; display:flex; align-items:center; justify-content:center;" onclick="event.stopPropagation(); editUserInModal(${safeUserId}, ${usernameArg}, ${escapeJsStringForAttr(u.full_name || '')}, ${roleArg})" title="Редактировать">${getSearchIcon(16)}</button>` : ''}
          ${u.role === 'speaker' || u.role === 'manager' ? `<button class="secondary" style="min-width:auto; padding:6px 10px; display:flex; align-items:center; justify-content:center;" onclick="event.stopPropagation(); showUserDevicesModalInModal(${safeUserId}, ${usernameArg}, ${roleArg})" title="Управление устройствами">${getSettingsIcon(16)}</button>` : ''}
          ${u.role === 'admin' || u.role === 'hero_admin' ? `<button class="secondary" style="min-width:auto; padding:6px 10px; display:flex; align-items:center; justify-content:center;" onclick="event.stopPropagation(); showUserDevicesModalInModal(${safeUserId}, ${usernameArg}, ${roleArg})" title="Информация об устройствах">${getSettingsIcon(16)}</button>` : ''}
          ${isLdapUser
            ? `<button class="secondary" style="min-width:auto; padding:6px 10px; display:flex; align-items:center; justify-content:center; opacity:0.6;" disabled title="Пароль LDAP меняется в AD">${getKeyIcon(16)}</button>`
            : `<button class="secondary" style="min-width:auto; padding:6px 10px; display:flex; align-items:center; justify-content:center;" onclick="event.stopPropagation(); resetUserPasswordInModal(${safeUserId}, ${usernameArg})" title="Сбросить пароль">${getKeyIcon(16)}</button>`}
          ${u.is_active 
            ? `<button class="secondary" style="min-width:auto; padding:6px 10px; display:flex; align-items:center; justify-content:center;" onclick="event.stopPropagation(); toggleUserInModal(${safeUserId}, false)" title="Отключить">${getLockIcon(16)}</button>`
            : `<button class="secondary" style="min-width:auto; padding:6px 10px; display:flex; align-items:center; justify-content:center;" onclick="event.stopPropagation(); toggleUserInModal(${safeUserId}, true)" title="Включить">${getUnlockIcon(16)}</button>`
          }
          ${u.id !== 1 ? `<button class="danger meta-lg" style="min-width:auto; padding:6px 10px; display:flex; align-items:center; justify-content:center;" onclick="event.stopPropagation(); deleteUserInModal(${safeUserId}, ${usernameArg})" title="Удалить">${getTrashIcon(16)}</button>` : ''}
        </div>
      </div>
    `;
  }).join('');

  renderSelectedUserDevicesPanel();

  if (!window.selectUserInUsersModal) {
    window.selectUserInUsersModal = (userId) => {
      if (!window.usersModalState) return;
      window.usersModalState.selectedUserId = Number(userId);
      filterAndRenderUsers(window.adminFetch);
    };
  }
    
  // Регистрируем глобальные функции для onclick (если еще не зарегистрированы)
  if (!window.toggleUserInModal) {
    window.toggleUserInModal = async (userId, activate) => {
      try {
        const res = await window.adminFetch(`/api/auth/users/${userId}/toggle`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ is_active: activate })
        });
        
        if (res.ok) {
          // Сразу обновляем список пользователей
          await loadModalUsersList(window.adminFetch);
        } else {
          const error = await res.json().catch(() => ({ error: 'Ошибка' }));
          await reportModalNotification({
            type: 'user_toggle_error',
            title: 'Ошибка изменения статуса пользователя',
            message: error.error || 'Ошибка при изменении статуса пользователя',
            details: { userId, activate }
          });
        }
      } catch (err) {
        await reportModalNotification({
          type: 'user_toggle_error',
          title: 'Ошибка изменения статуса пользователя',
          message: err.message || 'Неизвестная ошибка',
          details: { userId, activate }
        });
      }
    };
  }
  
  if (!window.deleteUserInModal) {
    window.deleteUserInModal = async (userId, username) => {
      if (!confirm(`Удалить "${username}"?`)) return;
      
      try {
        const res = await window.adminFetch(`/api/auth/users/${userId}`, {
          method: 'DELETE'
        });
        
        if (res.ok) {
          // Сразу обновляем список пользователей
          await loadModalUsersList(window.adminFetch);
        } else {
          const error = await res.json().catch(() => ({ error: 'Ошибка' }));
          await reportModalNotification({
            type: 'user_delete_error',
            title: 'Ошибка удаления пользователя',
            message: error.error || 'Ошибка при удалении пользователя',
            details: { userId, username }
          });
        }
      } catch (err) {
        await reportModalNotification({
          type: 'user_delete_error',
          title: 'Ошибка удаления пользователя',
          message: err.message || 'Неизвестная ошибка',
          details: { userId, username }
        });
      }
    };
  }

  if (!window.editUserInModal) {
    window.editUserInModal = async (userId, username, fullName, role) => {
      const safeUsername = escapeHtml(username || '');
      const safeFullName = escapeHtml(fullName || '');
      const currentRole = role || 'speaker';
      const isLdap = currentRole === 'ldap';

      const editContent = `
        <div style="display:flex; flex-direction:column; gap:var(--space-sm);">
          <div style="color:var(--text-secondary);">
            Пользователь: <strong>${safeUsername}</strong>
          </div>

          <label style="display:flex; flex-direction:column; gap:var(--space-2xs);">
            <span style="font-size:0.875rem; color:var(--text-secondary);">ФИО</span>
            <input id="editFullName" class="input" type="text" value="${safeFullName}" placeholder="Введите ФИО" ${isLdap ? 'disabled' : ''} />
          </label>

          <label style="display:flex; flex-direction:column; gap:var(--space-2xs);">
            <span style="font-size:0.875rem; color:var(--text-secondary);">Роль</span>
            <select id="editRole" class="input" ${isLdap ? 'disabled' : ''}>
              <option value="admin" ${currentRole === 'admin' ? 'selected' : ''}>Admin</option>
              <option value="manager" ${currentRole === 'manager' ? 'selected' : ''}>Manager</option>
              <option value="speaker" ${currentRole === 'speaker' ? 'selected' : ''}>Speaker</option>
              <option value="hero_admin" ${currentRole === 'hero_admin' ? 'selected' : ''}>Hero Admin</option>
            </select>
          </label>

          <div id="editUserError" style="color:var(--danger); font-size:0.875rem; display:none;"></div>

          <div style="display:flex; gap:var(--space-sm);">
            <button id="saveUserBtn" class="primary" style="flex:1;">Сохранить</button>
            <button onclick="closeModal()" class="secondary" style="flex:1;">Отмена</button>
          </div>

          ${isLdap ? '<div style="font-size:0.75rem; color:var(--warning);">LDAP пользователи редактируются в Active Directory</div>' : ''}
        </div>
      `;

      showModal(`${getSettingsIcon(18)} Редактирование пользователя`, editContent);

      setTimeout(async () => {
        const saveBtn = document.getElementById('saveUserBtn');
        const fullNameInput = document.getElementById('editFullName');
        const roleSelect = document.getElementById('editRole');
        const errorEl = document.getElementById('editUserError');

        if (!saveBtn) return;

        const doSave = async () => {
          const newFullName = fullNameInput.value.trim();
          const newRole = roleSelect.value;

          if (!newFullName) {
            errorEl.textContent = 'ФИО не может быть пустым';
            errorEl.style.display = 'block';
            return;
          }

          saveBtn.disabled = true;
          saveBtn.textContent = 'Сохранение...';
          errorEl.style.display = 'none';

          try {
            const res = await window.adminFetch(`/api/auth/users/${userId}`, {
              method: 'PUT',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ full_name: newFullName, role: newRole })
            });

            if (res.ok) {
              await loadModalUsersList(window.adminFetch);
              closeModal();
            } else {
              const error = await res.json().catch(() => ({ error: 'Ошибка' }));
              errorEl.textContent = error.error || 'Ошибка сохранения';
              errorEl.style.display = 'block';
            }
          } catch (err) {
            errorEl.textContent = 'Ошибка подключения';
            errorEl.style.display = 'block';
          } finally {
            saveBtn.disabled = false;
            saveBtn.textContent = 'Сохранить';
          }
        };

        saveBtn.onclick = doSave;
        fullNameInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') doSave(); });
        fullNameInput.focus();
        fullNameInput.select();
      }, 100);
    };
  }

  if (!window.resetUserPasswordInModal) {
    window.resetUserPasswordInModal = async (userId, username) => {
      const safeUsername = escapeHtml(username || '');
      const passwordResetContent = `
        <div style="display:flex; flex-direction:column; gap:var(--space-sm);">
          <div style="color:var(--text-secondary);">
            Сброс пароля для пользователя: <strong>${safeUsername}</strong>
          </div>
          <input id="newPassword1" class="input" type="password" placeholder="Новый пароль (мин. 8 символов)" />
          <input id="newPassword2" class="input" type="password" placeholder="Повторите новый пароль" />
          <div id="passwordResetError" style="color:var(--danger); font-size:0.875rem; display:none;"></div>
          <div style="display:flex; gap:var(--space-sm);">
            <button id="resetPasswordBtn" class="primary" style="flex:1;">Сбросить пароль</button>
            <button onclick="closeModal()" class="secondary" style="flex:1;">Отмена</button>
          </div>
        </div>
      `;
      
      showModal(`${getKeyIcon(18)} Сброс пароля`, passwordResetContent);
      
      setTimeout(() => {
        const password1Input = document.getElementById('newPassword1');
        const password2Input = document.getElementById('newPassword2');
        const resetBtn = document.getElementById('resetPasswordBtn');
        const errorEl = document.getElementById('passwordResetError');
        
        if (!resetBtn) return;
        
        const doReset = async () => {
          const newPassword = password1Input.value;
          const confirmPassword = password2Input.value;
          
          if (!newPassword || newPassword.length < 8) {
            errorEl.textContent = 'Пароль должен быть не менее 8 символов';
            errorEl.style.display = 'block';
            return;
          }
          
          if (newPassword !== confirmPassword) {
            errorEl.textContent = 'Пароли не совпадают';
            errorEl.style.display = 'block';
            return;
          }
          
          resetBtn.disabled = true;
          resetBtn.textContent = 'Сброс...';
          errorEl.style.display = 'none';
          
          try {
            const res = await adminFetch(`/api/auth/users/${userId}/reset-password`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ new_password: newPassword })
            });
            
            if (res.ok) {
              closeModal();
              showModal(`${getSuccessIcon(18)} Успешно`, `
                <div style="text-align:center; padding:var(--space-md);">
                  Пароль для <strong>${safeUsername}</strong> успешно изменен
                </div>
                <button onclick="closeModal(); setTimeout(() => window.showUsersModal && window.showUsersModal(window.adminFetch), 100)" class="primary" style="width:100%;">OK</button>
              `);
            } else {
              const error = await res.json();
              errorEl.textContent = error.error || 'Ошибка сброса пароля';
              errorEl.style.display = 'block';
            }
          } catch (err) {
            errorEl.textContent = 'Ошибка подключения';
            errorEl.style.display = 'block';
          } finally {
            resetBtn.disabled = false;
            resetBtn.textContent = 'Сбросить пароль';
          }
        };
        
        resetBtn.onclick = doReset;
        password1Input.addEventListener('keydown', (e) => { if (e.key === 'Enter') password2Input.focus(); });
        password2Input.addEventListener('keydown', (e) => { if (e.key === 'Enter') doReset(); });
        password1Input.focus();
      }, 100);
    };
  }
}

function renderSelectedUserDevicesPanel() {
  const panel = document.getElementById('modalSelectedUserDevicesPanel');
  const countEl = document.getElementById('modalSelectedUserDevicesCount');
  const state = window.usersModalState;
  if (!panel || !state) return;

  const selectedUser = state.allUsers.find((u) => Number(u.id) === Number(state.selectedUserId));

  if (!selectedUser) {
    if (countEl) countEl.textContent = '';
    panel.innerHTML = '<div class="meta" style="color:var(--text-secondary);">Выберите пользователя в списке справа, чтобы увидеть доступные ему устройства.</div>';
    return;
  }

  const safeUsername = escapeHtml(selectedUser.username || '');
  const safeRole = escapeHtml(selectedUser.role || '');
  const usernameArg = escapeJsStringForAttr(selectedUser.username || '');
  const roleArg = escapeJsStringForAttr(selectedUser.role || '');
  const safeUserId = Number.isFinite(Number(selectedUser.id)) ? Number(selectedUser.id) : 0;

  if (selectedUser.role === 'admin') {
    if (countEl) countEl.textContent = 'Все устройства';
    panel.innerHTML = `
      <div style="font-weight:600; margin-bottom:4px;">${safeUsername}</div>
      <div class="meta" style="color:var(--text-secondary);">Роль <strong>ADMIN</strong> имеет доступ ко всем устройствам автоматически.</div>
    `;
    return;
  }

  if (selectedUser.role === 'hero_admin') {
    if (countEl) countEl.textContent = 'Без устройств';
    panel.innerHTML = `
      <div style="font-weight:600; margin-bottom:4px;">${safeUsername}</div>
      <div class="meta" style="color:var(--text-secondary);">Роль <strong>HERO ADMIN</strong> работает в своей панели и не использует назначения устройств.</div>
    `;
    return;
  }

  const deviceIds = Array.isArray(selectedUser.deviceIds) ? selectedUser.deviceIds : [];
  if (countEl) countEl.textContent = `${deviceIds.length} шт.`;

  if (deviceIds.length === 0) {
    panel.innerHTML = `
      <div style="font-weight:600; margin-bottom:4px;">${safeUsername}</div>
      <div class="meta" style="color:var(--text-secondary); margin-bottom:var(--space-sm);">Роль: ${safeRole}</div>
      <div class="meta" style="color:var(--text-secondary);">Назначенных устройств нет.</div>
      <button class="secondary" style="margin-top:var(--space-sm);" onclick="showUserDevicesModalInModal(${safeUserId}, ${usernameArg}, ${roleArg})">Назначить устройства</button>
    `;
    return;
  }

  const devicesHtml = deviceIds.map((deviceId) => {
    const item = state.allDevicesById?.[deviceId];
    const safeDeviceName = escapeHtml(item?.device_name || deviceId || 'Без названия');
    const safeDeviceId = escapeHtml(deviceId || '');
    return `
      <div style="padding:8px 10px; border:1px solid var(--border); border-radius:8px; background:var(--panel);">
        <div style="font-weight:600; font-size:0.9rem; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${safeDeviceName}</div>
        <div class="meta" style="font-size:0.75rem; color:var(--text-secondary); white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${safeDeviceId}</div>
      </div>
    `;
  }).join('');

  panel.innerHTML = `
    <div style="display:flex; align-items:center; justify-content:space-between; gap:var(--space-sm); margin-bottom:var(--space-2xs);">
      <div style="font-weight:600; min-width:0; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${safeUsername}</div>
      <button class="secondary meta" style="min-width:auto; padding:6px 10px;" onclick="showUserDevicesModalInModal(${safeUserId}, ${usernameArg}, ${roleArg})">Изменить</button>
    </div>
    <div class="meta" style="color:var(--text-secondary); margin-bottom:var(--space-2xs);">Роль: ${safeRole}</div>
    <div style="display:grid; gap:var(--space-2xs);">${devicesHtml}</div>
  `;
}

// Глобальная функция для открытия модального окна назначения устройств
window.showUserDevicesModalInModal = async function(userId, username, userRole) {
  if (!window.adminFetch) return;
  const safeUsername = escapeHtml(username || '');
  
  // Если admin, показываем сообщение что ему доступны все устройства
  if (userRole === 'admin') {
    showModal(`${getSettingsIcon(18)} Управление устройствами`, `
      <div style="text-align:center; padding:var(--space-md);">
        <div class="meta" style="margin-bottom:var(--space-sm);">
          Пользователь <strong>${safeUsername}</strong> имеет роль <strong>ADMIN</strong>
        </div>
        <div class="meta" style="color:var(--text-secondary);">
          Администраторам доступны все устройства автоматически
        </div>
        <button onclick="closeModal()" class="primary" style="width:100%; margin-top:var(--space-sm);">OK</button>
      </div>
    `);
    return;
  }
  
  // Если hero_admin, показываем сообщение что у него своя панель
  if (userRole === 'hero_admin') {
    showModal(`${getSettingsIcon(18)} Управление устройствами`, `
      <div style="text-align:center; padding:var(--space-md);">
        <div class="meta" style="margin-bottom:var(--space-sm);">
          Пользователь <strong>${safeUsername}</strong> имеет роль <strong>HERO ADMIN</strong>
        </div>
        <div class="meta" style="color:var(--text-secondary);">
          Hero Admin имеет свою панель управления и не имеет доступа к устройствам
        </div>
        <button onclick="closeModal()" class="primary" style="width:100%; margin-top:var(--space-sm);">OK</button>
      </div>
    `);
    return;
  }
  
  // Состояние для модального окна устройств
  window.userDevicesModalState = {
    allDevices: [],
    filteredDevices: [],
    userDeviceIds: [],
    currentPage: 1,
    itemsPerPage: 9,  // 3 колонки × 3 ряда = 9 устройств на страницу
    searchQuery: ''
  };
  
  const content = `
    <div style="display:flex; flex-direction:column; gap:var(--space-md);">
      <div style="padding:var(--space-sm); background:var(--panel-2); border-radius:var(--radius-sm);">
        <div style="margin-bottom:var(--space-sm);">
          <div class="meta" style="color:var(--text-secondary);">Пользователь:</div>
          <div style="font-weight:600; margin-top:4px;">${safeUsername}</div>
        </div>
      </div>
      
      <div>
        <div style="margin-bottom:var(--space-sm); font-weight:600;">Доступные устройства</div>
        
        <!-- Поле поиска -->
        <div style="margin-bottom:var(--space-sm);">
          <input 
            id="modalDevicesSearch" 
            class="input" 
            type="text" 
            placeholder="Поиск устройств..." 
            style="width:100%;"
          />
        </div>
        
        <!-- Кнопки выбора -->
        <div style="display:flex; gap:var(--space-2xs); margin-bottom:var(--space-sm);">
          <button id="modalDevicesSelectAll" class="secondary meta" style="flex:1;">Выбрать все</button>
          <button id="modalDevicesDeselectAll" class="secondary meta" style="flex:1;">Снять все</button>
        </div>
        
        <!-- Список устройств -->
        <div id="modalDevicesList" style="display:grid; grid-template-columns:repeat(3, 1fr); gap:var(--space-sm); min-height:200px; max-height:400px; overflow-y:auto; padding:var(--space-2xs);">
          <div class="meta" style="text-align:center; padding:var(--space-md); grid-column:1/-1;">Загрузка...</div>
        </div>
        
        <!-- Информация о выборе -->
        <div id="modalDevicesSelectedInfo" class="meta" style="margin-top:var(--space-sm); color:var(--text-secondary);"></div>
        
        <!-- Пагинация -->
        <div id="modalDevicesPagination" style="display:flex; justify-content:space-between; align-items:center; margin-top:var(--space-sm); padding-top:var(--space-sm); border-top:1px solid var(--border);">
          <div class="meta" id="modalDevicesPaginationInfo" style="color:var(--text-secondary);"></div>
          <div style="display:flex; gap:var(--space-2xs); align-items:center;">
            <button 
              id="modalDevicesPrevPage" 
              class="secondary" 
              style="min-width:auto; padding:6px 12px;"
              disabled
            >
              ${getChevronLeftIcon(16)} Назад
            </button>
            <span class="meta" id="modalDevicesPageInfo" style="padding:0 var(--space-sm);"></span>
            <button 
              id="modalDevicesNextPage" 
              class="secondary" 
              style="min-width:auto; padding:6px 12px;"
              disabled
            >
              Вперед ${getChevronRightIcon(16)}
            </button>
          </div>
        </div>
        
        <!-- Кнопки действий -->
        <div style="display:flex; gap:var(--space-sm); margin-top:var(--space-sm);">
          <button id="modalDevicesSaveBtn" class="primary" style="flex:1;">Сохранить</button>
          <button onclick="closeModal()" class="secondary" style="flex:1;">Отмена</button>
        </div>
      </div>
    </div>
  `;
  
  showModal(`${getSettingsIcon(18)} Назначение устройств`, content);
  
  // Загружаем данные
  setTimeout(() => {
    loadUserDevicesModalData(window.adminFetch, userId);
    setupUserDevicesModalHandlers(window.adminFetch, userId, username);
  }, 100);
};

async function loadUserDevicesModalData(adminFetch, userId) {
  try {
    const devicesRes = await adminFetch('/api/devices');
    if (!devicesRes.ok) {
      const err = await devicesRes.json().catch(() => ({ error: 'Ошибка загрузки устройств' }));
      throw new Error(err.error || 'Ошибка загрузки устройств');
    }
    const allDevices = await devicesRes.json();
    if (!Array.isArray(allDevices)) throw new Error('Некорректный ответ сервера');

    const userDevicesRes = await adminFetch(`/api/auth/users/${userId}/devices`);
    if (!userDevicesRes.ok) {
      const err = await userDevicesRes.json().catch(() => ({ error: 'Ошибка загрузки устройств пользователя' }));
      throw new Error(err.error || 'Ошибка загрузки устройств пользователя');
    }
    const userDeviceIds = await userDevicesRes.json();
    
    window.userDevicesModalState.allDevices = allDevices;
    window.userDevicesModalState.userDeviceIds = Array.isArray(userDeviceIds) ? userDeviceIds : [];
    
    filterAndRenderDevices();
  } catch (err) {
    const container = document.getElementById('modalDevicesList');
    if (container) {
      container.innerHTML = '<div class="meta" style="color:var(--danger); text-align:center;">Ошибка загрузки</div>';
    }
  }
}

function setupUserDevicesModalHandlers(adminFetch, userId, username) {
  const searchInput = document.getElementById('modalDevicesSearch');
  const selectAllBtn = document.getElementById('modalDevicesSelectAll');
  const deselectAllBtn = document.getElementById('modalDevicesDeselectAll');
  const saveBtn = document.getElementById('modalDevicesSaveBtn');
  const prevBtn = document.getElementById('modalDevicesPrevPage');
  const nextBtn = document.getElementById('modalDevicesNextPage');
  
  if (!searchInput || !selectAllBtn || !deselectAllBtn || !saveBtn) return;
  const safeUsername = escapeHtml(username || '');
  
  // Обработчик поиска
  let searchTimeout;
  searchInput.addEventListener('input', (e) => {
    clearTimeout(searchTimeout);
    searchTimeout = setTimeout(() => {
      window.userDevicesModalState.searchQuery = e.target.value.trim().toLowerCase();
      window.userDevicesModalState.currentPage = 1;
      filterAndRenderDevices();
    }, 300);
  });
  
  // Выбрать все
  selectAllBtn.onclick = () => {
    const state = window.userDevicesModalState;
    const filteredIds = state.filteredDevices.map(d => d.device_id);
    state.userDeviceIds = [...new Set([...state.userDeviceIds, ...filteredIds])];
    filterAndRenderDevices();
  };
  
  // Снять все
  deselectAllBtn.onclick = () => {
    const state = window.userDevicesModalState;
    const filteredIds = state.filteredDevices.map(d => d.device_id);
    state.userDeviceIds = state.userDeviceIds.filter(id => !filteredIds.includes(id));
    filterAndRenderDevices();
  };
  
  // Сохранение
  saveBtn.onclick = async () => {
    saveBtn.disabled = true;
    saveBtn.textContent = 'Сохранение...';
    
    try {
      const res = await adminFetch(`/api/auth/users/${userId}/devices`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deviceIds: window.userDevicesModalState.userDeviceIds })
      });
      
      if (res.ok) {
        closeModal();
        showModal(`${getSuccessIcon(18)} Успешно`, `
          <div style="text-align:center; padding:var(--space-md);">
            Устройства для <strong>${safeUsername}</strong> успешно обновлены
          </div>
          <button onclick="closeModal(); setTimeout(() => window.showUsersModal && window.showUsersModal(window.adminFetch), 100)" class="primary" style="width:100%;">OK</button>
        `);
      } else {
        const error = await res.json();
        await reportModalNotification({
          type: 'user_devices_save_error',
          title: 'Ошибка сохранения устройств пользователя',
          message: error.error || 'Ошибка сохранения',
          details: { userId }
        });
        saveBtn.disabled = false;
        saveBtn.textContent = 'Сохранить';
      }
    } catch (err) {
      await reportModalNotification({
        type: 'user_devices_save_error',
        title: 'Ошибка сохранения устройств пользователя',
        message: err.message || 'Неизвестная ошибка',
        details: { userId }
      });
      saveBtn.disabled = false;
      saveBtn.textContent = 'Сохранить';
    }
  };
  
  // Пагинация
  if (prevBtn) {
    prevBtn.onclick = () => {
      if (window.userDevicesModalState.currentPage > 1) {
        window.userDevicesModalState.currentPage--;
        filterAndRenderDevices();
      }
    };
  }
  
  if (nextBtn) {
    nextBtn.onclick = () => {
      const totalPages = Math.ceil(window.userDevicesModalState.filteredDevices.length / window.userDevicesModalState.itemsPerPage);
      if (window.userDevicesModalState.currentPage < totalPages) {
        window.userDevicesModalState.currentPage++;
        filterAndRenderDevices();
      }
    };
  }
}

function filterAndRenderDevices() {
  const state = window.userDevicesModalState;
  const container = document.getElementById('modalDevicesList');
  const paginationInfo = document.getElementById('modalDevicesPaginationInfo');
  const pageInfo = document.getElementById('modalDevicesPageInfo');
  const selectedInfo = document.getElementById('modalDevicesSelectedInfo');
  const prevBtn = document.getElementById('modalDevicesPrevPage');
  const nextBtn = document.getElementById('modalDevicesNextPage');
  
  if (!container) return;
  
  if (!Array.isArray(state.allDevices)) {
    container.innerHTML = '<div class="meta" style="color:var(--danger); text-align:center; grid-column:1/-1;">Ошибка загрузки</div>';
    return;
  }
  
  // Фильтрация устройств
  if (state.searchQuery) {
    state.filteredDevices = state.allDevices.filter(d => 
      d.device_id.toLowerCase().includes(state.searchQuery) ||
      (d.name && d.name.toLowerCase().includes(state.searchQuery))
    );
  } else {
    state.filteredDevices = [...state.allDevices];
  }
  
  // Вычисляем пагинацию
  const totalPages = Math.ceil(state.filteredDevices.length / state.itemsPerPage);
  const startIndex = (state.currentPage - 1) * state.itemsPerPage;
  const endIndex = startIndex + state.itemsPerPage;
  const pageDevices = state.filteredDevices.slice(startIndex, endIndex);
  
  // Обновляем информацию
  if (paginationInfo) {
    const total = state.filteredDevices.length;
    const showing = total > 0 ? `${startIndex + 1}-${Math.min(endIndex, total)}` : '0';
    paginationInfo.textContent = total > 0 ? `Показано ${showing} из ${total}` : 'Нет устройств';
  }
  
  if (pageInfo) {
    pageInfo.textContent = totalPages > 0 ? `Страница ${state.currentPage} из ${totalPages}` : '';
  }
  
  if (selectedInfo) {
    const selectedCount = state.userDeviceIds.length;
    selectedInfo.textContent = `Выбрано: ${selectedCount} из ${state.allDevices.length}`;
  }
  
  // Обновляем кнопки пагинации
  if (prevBtn) {
    prevBtn.disabled = state.currentPage <= 1;
  }
  if (nextBtn) {
    nextBtn.disabled = state.currentPage >= totalPages || totalPages === 0;
  }
  
  // Рендерим устройства
  if (pageDevices.length === 0) {
    container.innerHTML = state.searchQuery 
      ? '<div class="meta" style="text-align:center; padding:var(--space-md); grid-column:1/-1;">Ничего не найдено</div>'
      : '<div class="meta" style="text-align:center; padding:var(--space-md); grid-column:1/-1;">Нет устройств</div>';
    return;
  }
  
  container.innerHTML = pageDevices.map(d => {
    const isSelected = state.userDeviceIds.includes(d.device_id);
    const deviceName = d.name || d.device_id;
    const safeDeviceName = escapeHtml(deviceName || '');
    const safeDeviceId = escapeHtml(d.device_id || '');
    const deviceIdArg = escapeJsStringForAttr(d.device_id || '');
    return `
      <label style="display:flex; flex-direction:column; gap:var(--space-2xs); padding:var(--space-sm); border:1px solid var(--border); border-radius:var(--radius-sm); cursor:pointer; transition: color, background-color, border-color, box-shadow, opacity, transform 0.2s; ${isSelected ? 'background:var(--panel-2); border-color:var(--brand);' : 'background:var(--panel);'}" onmouseover="this.style.background='var(--panel-hover)'; this.style.borderColor='var(--border-hover)'" onmouseout="this.style.background=${isSelected ? "'var(--panel-2)'" : "'var(--panel)'"}; this.style.borderColor=${isSelected ? "'var(--brand)'" : "'var(--border)'"}">
        <div style="display:flex; align-items:center; gap:var(--space-2xs);">
          <input 
            type="checkbox" 
            ${isSelected ? 'checked' : ''} 
            onchange="toggleDeviceSelection(${deviceIdArg})"
            style="cursor:pointer; flex-shrink:0;"
          />
          <div style="flex:1; min-width:0; font-weight:500; font-size:var(--font-size-sm);">${safeDeviceName}</div>
        </div>
        <div class="meta" style="font-size:0.7rem; padding-left:calc(var(--space-2xs) + 16px); color:var(--muted);">${safeDeviceId}</div>
      </label>
    `;
  }).join('');
}

// Глобальная функция для переключения выбора устройства
window.toggleDeviceSelection = function(deviceId) {
  const state = window.userDevicesModalState;
  const index = state.userDeviceIds.indexOf(deviceId);
  if (index > -1) {
    state.userDeviceIds.splice(index, 1);
  } else {
    state.userDeviceIds.push(deviceId);
  }
  filterAndRenderDevices();
};

export function showSettingsModal() {
  // Импортируем системный монитор динамически
  Promise.all([
    import('./system-monitor.js'),
    import('./auth.js')
  ]).then(([{ getSystemMonitorHTML, initSystemMonitor }, { adminFetch }]) => {
    const restartServiceFromSettings = async (buttonEl) => {
      if (!confirm('Перезапустить сервис сейчас?')) return;

      const initialText = buttonEl.textContent;
      buttonEl.disabled = true;
      buttonEl.textContent = '...';

      try {
        const response = await adminFetch('/api/admin/restart-service', {
          method: 'POST'
        });

        if (!response.ok) {
          const error = await response.json().catch(() => ({ error: 'Ошибка перезапуска сервиса' }));
          throw new Error(error.error || 'Ошибка перезапуска сервиса');
        }

        const result = await response.json().catch(() => ({ ok: true }));
        const message = result.message || 'Перезапуск сервиса запущен. Подождите несколько секунд.';

        showModal(`${getSuccessIcon(18)} Перезапуск`, `
          <div style="text-align:center; padding:var(--space-md);">
            ${escapeHtml(message)}
          </div>
          <button onclick="closeModal()" class="primary" style="width:100%; margin-top:var(--space-sm);">OK</button>
        `);
      } catch (err) {
        await reportModalNotification({
          type: 'service_restart_error',
          title: 'Ошибка перезапуска сервиса',
          message: err.message || 'Неизвестная ошибка'
        });
      } finally {
        buttonEl.disabled = false;
        buttonEl.textContent = initialText;
      }
    };

    const content = `
      <div id="settingsModalSystemMonitor" style="margin-bottom:var(--space-sm);">
        ${getSystemMonitorHTML()}
      </div>
      <div id="settingsModalContainer" style="display:flex; flex-direction:column; gap:var(--space-md);">
        <div class="meta" style="text-align:center;">Загрузка настроек...</div>
      </div>
    `;
    
    showModal(`${getSettingsIcon(18)} Настройки`, content, {
      onRestartService: restartServiceFromSettings,
      onViewServiceLogs: () => openServiceLogsModal(adminFetch)
    });
    
    // Инициализируем системный монитор в модальном окне после того как DOM обновлен
    setTimeout(() => {
      const monitorContainer = document.getElementById('settingsModalSystemMonitor');
      if (monitorContainer && adminFetch) {
        initSystemMonitor(adminFetch, monitorContainer);
      }
    }, 0);
    
    // Загружаем настройки
    loadSettingsContent(adminFetch);
  }).catch(() => {
    // Fallback если импорт не удался
    import('./auth.js').then(({ adminFetch }) => {
      const restartServiceFromSettings = async (buttonEl) => {
        if (!confirm('Перезапустить сервис сейчас?')) return;

        const initialText = buttonEl.textContent;
        buttonEl.disabled = true;
        buttonEl.textContent = '...';

        try {
          const response = await adminFetch('/api/admin/restart-service', {
            method: 'POST'
          });

          if (!response.ok) {
            const error = await response.json().catch(() => ({ error: 'Ошибка перезапуска сервиса' }));
            throw new Error(error.error || 'Ошибка перезапуска сервиса');
          }

          const result = await response.json().catch(() => ({ ok: true }));
          const message = result.message || 'Перезапуск сервиса запущен. Подождите несколько секунд.';

          showModal(`${getSuccessIcon(18)} Перезапуск`, `
            <div style="text-align:center; padding:var(--space-md);">
              ${escapeHtml(message)}
            </div>
            <button onclick="closeModal()" class="primary" style="width:100%; margin-top:var(--space-sm);">OK</button>
          `);
        } catch (err) {
          await reportModalNotification({
            type: 'service_restart_error',
            title: 'Ошибка перезапуска сервиса',
            message: err.message || 'Неизвестная ошибка'
          });
        } finally {
          buttonEl.disabled = false;
          buttonEl.textContent = initialText;
        }
      };

      const content = `
        <div id="settingsModalContainer" style="display:flex; flex-direction:column; gap:var(--space-md);">
          <div class="meta" style="text-align:center;">Загрузка настроек...</div>
        </div>
      `;
      showModal(`${getSettingsIcon(18)} Настройки`, content, {
        onRestartService: restartServiceFromSettings,
        onViewServiceLogs: () => openServiceLogsModal(adminFetch)
      });
      loadSettingsContent(adminFetch);
    });
  });
}

async function loadSettingsContent(adminFetch) {
  const container = document.getElementById('settingsModalContainer');
  if (!container) return;
  
  let settingsData = null;
  
  try {
    const response = await adminFetch('/api/admin/settings');
    if (!response.ok) {
      const error = await response.json().catch(() => ({ error: 'Ошибка загрузки настроек' }));
      throw new Error(error.error || 'Ошибка загрузки настроек');
    }
    settingsData = await response.json();
  } catch (err) {
    const safeError = escapeHtml(err.message || 'Ошибка загрузки настроек');
    container.innerHTML = `<div class="meta" style="color:var(--danger); text-align:center;">${safeError}</div>`;
    return;
  }
  
  // Очищаем контейнер перед добавлением нового содержимого
  container.innerHTML = '';
  
  const currentContentRoot = settingsData?.runtime?.contentRoot || settingsData?.contentRoot || '';
  // По умолчанию используется локальная папка проекта (data/ внутри проекта)
  // Админ может изменить на любой абсолютный путь через настройки
  // defaults.contentRoot всегда содержит значение по умолчанию, вычисляемое сервером
  const defaultContentRoot = settingsData?.defaults?.contentRoot || '';
  
  // Используем DOM методы вместо innerHTML для безопасности
  const mainDiv = document.createElement('div');
  mainDiv.style.cssText = 'padding:var(--space-sm); background:var(--panel-2); border-radius:var(--radius-sm); display:flex; flex-direction:column; gap:0;';
  
  // Хранилище контента
  const storageSection = document.createElement('div');
  storageSection.style.cssText = 'padding-bottom:var(--space-sm);';
  
  const storageTitle = document.createElement('div');
  storageTitle.style.cssText = 'font-weight:600; font-size:1.1rem; color:var(--text-primary); margin-bottom:var(--space-sm);';
  storageTitle.textContent = 'Хранилище контента';
  
  const storageContent = document.createElement('div');
  storageContent.style.cssText = 'display:flex; align-items:center; gap:var(--space-sm);';
  
  const storageInputContainer = document.createElement('div');
  storageInputContainer.style.cssText = 'flex:1; display:flex; flex-direction:column; gap:var(--space-2xs);';
  
  const contentRootInput = document.createElement('input');
  contentRootInput.id = 'contentRootInput';
  contentRootInput.className = 'input';
  contentRootInput.spellcheck = false;
  
  if (defaultContentRoot) {
    const defaultInfo = document.createElement('div');
    defaultInfo.className = 'meta';
    defaultInfo.style.cssText = 'font-size:0.85rem; color:var(--text-secondary);';
    const defaultText = document.createTextNode('По умолчанию: ');
    const codeEl = document.createElement('code');
    codeEl.style.fontFamily = 'monospace';
    codeEl.textContent = defaultContentRoot;
    defaultInfo.appendChild(defaultText);
    defaultInfo.appendChild(codeEl);
    storageInputContainer.appendChild(defaultInfo);
  }
  
  const contentRootStatus = document.createElement('div');
  contentRootStatus.id = 'contentRootStatus';
  contentRootStatus.className = 'meta';
  contentRootStatus.style.cssText = 'min-height:1.2em; font-size:0.85rem;';
  
  storageInputContainer.appendChild(contentRootInput);
  storageInputContainer.appendChild(contentRootStatus);
  
  const contentRootSaveBtn = document.createElement('button');
  contentRootSaveBtn.id = 'contentRootSaveBtn';
  contentRootSaveBtn.className = 'primary';
  contentRootSaveBtn.style.cssText = 'flex-shrink:0;';
  contentRootSaveBtn.textContent = 'Сохранить';
  
  storageContent.appendChild(storageInputContainer);
  storageContent.appendChild(contentRootSaveBtn);
  storageSection.appendChild(storageTitle);
  storageSection.appendChild(storageContent);

  // (LDAP/AD UI removed — configuration moved to server .env)
  
  // Разделитель после storage (добавляется только если есть секция БД)
  let dbSection = null;
  let divider1 = null;
  
  if (settingsData.dbType === 'sqlite') {
    dbSection = document.createElement('div');
    dbSection.style.cssText = 'padding:var(--space-sm) 0;';
    
    const dbTitle = document.createElement('div');
    dbTitle.style.cssText = 'font-weight:600; font-size:1.1rem; color:var(--text-primary); margin-bottom:var(--space-sm);';
    dbTitle.textContent = 'База данных';
    
    const dbContent = document.createElement('div');
    dbContent.style.cssText = 'display:flex; align-items:center; gap:var(--space-sm);';
    
    const dbDescription = document.createElement('div');
    dbDescription.className = 'meta';
    dbDescription.style.cssText = 'flex:1; color:var(--text-secondary); line-height:1.4;';
    dbDescription.textContent = 'Экспортируйте базу данных для резервного копирования или миграции.';
    
    const exportDatabaseBtn = document.createElement('button');
    exportDatabaseBtn.id = 'exportDatabaseBtn';
    exportDatabaseBtn.className = 'primary';
    exportDatabaseBtn.style.cssText = 'flex-shrink:0;';
    exportDatabaseBtn.innerHTML = `${getDownloadIcon(16)} Экспорт`;
    
    const importDatabaseBtn = document.createElement('button');
    importDatabaseBtn.id = 'importDatabaseBtn';
    importDatabaseBtn.className = 'secondary';
    importDatabaseBtn.style.cssText = 'flex-shrink:0; margin-left:8px;';
    importDatabaseBtn.innerHTML = `${getUpDownloadIcon(16)} Импорт`;
    
    const importFileInput = document.createElement('input');
    importFileInput.type = 'file';
    importFileInput.accept = '.db';
    importFileInput.style.display = 'none';
    
    dbContent.appendChild(dbDescription);
    dbContent.appendChild(exportDatabaseBtn);
    dbContent.appendChild(importDatabaseBtn);
    dbSection.appendChild(importFileInput);
    dbSection.appendChild(dbTitle);
    dbSection.appendChild(dbContent);
    
    divider1 = document.createElement('div');
    divider1.style.cssText = 'border-top:1px solid var(--border-color, rgba(255,255,255,0.1)); margin:0;';
  }
  
  // Разделитель перед секциями очистки
  const cleanupDivider = document.createElement('div');
  cleanupDivider.style.cssText = 'border-top:1px solid var(--border-color, rgba(255,255,255,0.1)); margin:0;';
  
  // Контейнер для обеих секций очистки (рядом друг с другом)
  const cleanupContainer = document.createElement('div');
  cleanupContainer.style.cssText = 'display:flex; gap:var(--space-md); padding-top:var(--space-sm);';
  
  // Очистка базы данных
  const cleanupSection = document.createElement('div');
  cleanupSection.style.cssText = 'flex:1; min-width:0;';
  
  const cleanupTitle = document.createElement('div');
  cleanupTitle.style.cssText = 'font-weight:600; font-size:1.1rem; color:var(--text-primary); margin-bottom:var(--space-sm);';
  cleanupTitle.textContent = 'Очистка базы данных';
  
  const cleanupContent = document.createElement('div');
  cleanupContent.style.cssText = 'display:flex; align-items:center; gap:var(--space-sm);';
  
  const cleanupLeft = document.createElement('div');
  cleanupLeft.style.cssText = 'flex:1; display:flex; flex-direction:column; gap:var(--space-2xs);';
  
  const cleanupDescription = document.createElement('div');
  cleanupDescription.className = 'meta';
  cleanupDescription.style.cssText = 'color:var(--text-secondary); line-height:1.4;';
  cleanupDescription.textContent = 'Проверьте файлы из базы данных на наличие на диске. Удалите записи о несуществующих файлах.';
  
  const cleanupStatus = document.createElement('div');
  cleanupStatus.id = 'cleanupStatus';
  cleanupStatus.className = 'meta';
  cleanupStatus.style.cssText = 'min-height:1.2em; font-size:0.85rem;';
  
  cleanupLeft.appendChild(cleanupDescription);
  cleanupLeft.appendChild(cleanupStatus);
  
  const cleanupButtons = document.createElement('div');
  cleanupButtons.style.cssText = 'flex-shrink:0; display:flex; gap:var(--space-2xs);';
  
  const checkFilesBtn = document.createElement('button');
  checkFilesBtn.id = 'checkFilesBtn';
  checkFilesBtn.className = 'secondary';
  checkFilesBtn.style.cssText = 'width:36px; height:36px; padding:0; display:flex; align-items:center; justify-content:center;';
  checkFilesBtn.title = 'Проверить файлы';
  checkFilesBtn.innerHTML = getSearchIcon(16);
  
  const cleanupFilesBtn = document.createElement('button');
  cleanupFilesBtn.id = 'cleanupFilesBtn';
  cleanupFilesBtn.className = 'danger meta-lg';
  cleanupFilesBtn.style.cssText = 'width:36px; height:36px; padding:0; display:flex; align-items:center; justify-content:center;';
  cleanupFilesBtn.disabled = true;
  cleanupFilesBtn.title = 'Очистить';
  cleanupFilesBtn.innerHTML = getTrashIcon(16);
  
  cleanupButtons.appendChild(checkFilesBtn);
  cleanupButtons.appendChild(cleanupFilesBtn);
  cleanupContent.appendChild(cleanupLeft);
  cleanupContent.appendChild(cleanupButtons);
  cleanupSection.appendChild(cleanupTitle);
  cleanupSection.appendChild(cleanupContent);
  
  // Очистка осиротевших файлов
  const orphanedSection = document.createElement('div');
  orphanedSection.style.cssText = 'flex:1; min-width:0;';
  
  const orphanedTitle = document.createElement('div');
  orphanedTitle.style.cssText = 'font-weight:600; font-size:1.1rem; color:var(--text-primary); margin-bottom:var(--space-sm);';
  orphanedTitle.textContent = 'Очистка осиротевших файлов';
  
  const orphanedContent = document.createElement('div');
  orphanedContent.style.cssText = 'display:flex; align-items:center; gap:var(--space-sm);';
  
  const orphanedLeft = document.createElement('div');
  orphanedLeft.style.cssText = 'flex:1; display:flex; flex-direction:column; gap:var(--space-2xs);';
  
  const orphanedDescription = document.createElement('div');
  orphanedDescription.className = 'meta';
  orphanedDescription.style.cssText = 'color:var(--text-secondary); line-height:1.4;';
  orphanedDescription.textContent = 'Отметьте файлы в /content/, которые не имеют записей в базе данных. Удаляются только выбранные.';
  
  const orphanedStatus = document.createElement('div');
  orphanedStatus.id = 'orphanedStatus';
  orphanedStatus.className = 'meta';
  orphanedStatus.style.cssText = 'min-height:1.2em; font-size:0.85rem;';

  const orphanedList = document.createElement('div');
  orphanedList.id = 'orphanedCandidateList';
  orphanedList.className = 'st-orphan-preview st-orphan-list';
  orphanedList.hidden = true;
  
  orphanedLeft.appendChild(orphanedDescription);
  orphanedLeft.appendChild(orphanedStatus);
  orphanedLeft.appendChild(orphanedList);
  
  const orphanedButtons = document.createElement('div');
  orphanedButtons.style.cssText = 'flex-shrink:0; display:flex; gap:var(--space-2xs);';
  
  const checkOrphanedBtn = document.createElement('button');
  checkOrphanedBtn.id = 'checkOrphanedBtn';
  checkOrphanedBtn.className = 'secondary';
  checkOrphanedBtn.style.cssText = 'width:var(--touch-control-size); height:var(--touch-control-size); padding:0; display:flex; align-items:center; justify-content:center;';
  checkOrphanedBtn.title = 'Показать список осиротевших файлов';
  checkOrphanedBtn.innerHTML = getSearchIcon(16);
  
  const cleanupOrphanedBtn = document.createElement('button');
  cleanupOrphanedBtn.id = 'cleanupOrphanedBtn';
  cleanupOrphanedBtn.className = 'danger meta-lg';
  cleanupOrphanedBtn.style.cssText = 'width:var(--touch-control-size); height:var(--touch-control-size); padding:0; display:flex; align-items:center; justify-content:center;';
  cleanupOrphanedBtn.disabled = true;
  cleanupOrphanedBtn.title = 'Удалить выбранные осиротевшие файлы';
  cleanupOrphanedBtn.innerHTML = getTrashIcon(16);
  
  orphanedButtons.appendChild(checkOrphanedBtn);
  orphanedButtons.appendChild(cleanupOrphanedBtn);
  orphanedContent.appendChild(orphanedLeft);
  orphanedContent.appendChild(orphanedButtons);
  orphanedSection.appendChild(orphanedTitle);
  orphanedSection.appendChild(orphanedContent);
  
  // Добавляем обе секции очистки в контейнер
  cleanupContainer.appendChild(cleanupSection);
  cleanupContainer.appendChild(orphanedSection);
  

  // --- Секция установки APK с автозаполнением ---
  const apkSection = document.createElement('div');
  apkSection.style.cssText = 'padding:var(--space-sm); background:var(--panel-2); border-radius:var(--radius-sm); margin-bottom:var(--space-sm);';
  const apkTitle = document.createElement('div');
  apkTitle.style.cssText = 'font-weight:600; font-size:1.1rem; color:var(--text-primary); margin-bottom:var(--space-2xs);';
  apkTitle.textContent = 'Установка Android-приложения (APK)';

  // APK version info
  const apkVersionInfo = document.createElement('div');
  apkVersionInfo.style.cssText = 'display:flex; align-items:center; gap:var(--space-sm); margin-bottom:var(--space-sm); flex-wrap:wrap;';
  const apkVersionLabel = document.createElement('span');
  apkVersionLabel.className = 'meta';
  apkVersionLabel.style.cssText = 'color:var(--text-secondary);';
  apkVersionLabel.textContent = 'Загрузка версии...';
  const apkUpdateBtn = document.createElement('button');
  apkUpdateBtn.type = 'button';
  apkUpdateBtn.className = 'secondary';
  apkUpdateBtn.style.cssText = 'min-width:auto; padding:4px 12px; font-size:0.85rem; display:none;';
  apkUpdateBtn.textContent = 'Скачать обновление';
  apkVersionInfo.appendChild(apkVersionLabel);
  apkVersionInfo.appendChild(apkUpdateBtn);

  // Fetch APK version
  adminFetch('/api/admin/apk-version').then(r => r.json()).then(data => {
    if (data.available) {
      if (data.updateAvailable) {
        apkVersionLabel.textContent = `Доступна версия: ${escapeHtml(data.version)} (установлена: ${escapeHtml(data.installedVersion || '?')})`;
        apkUpdateBtn.style.display = 'inline-flex';
        apkUpdateBtn.onclick = async () => {
          apkUpdateBtn.disabled = true;
          apkUpdateBtn.textContent = 'Загрузка...';
          try {
            const resp = await adminFetch('/api/admin/apk-update', { method: 'POST' });
            const result = await resp.json();
            if (result.ok) {
              apkVersionLabel.textContent = `APK обновлён до ${escapeHtml(result.version)}`;
              apkUpdateBtn.style.display = 'none';
              apkVersionLabel.style.color = 'var(--success)';
            } else {
              apkVersionLabel.textContent = `Ошибка: ${result.error || 'не удалось скачать'}`;
              apkVersionLabel.style.color = 'var(--danger)';
            }
        } catch {
          apkVersionLabel.textContent = 'Ошибка соединения';
          apkVersionLabel.style.color = 'var(--danger)';
        }
        apkUpdateBtn.disabled = false;
        apkUpdateBtn.textContent = 'Скачать обновление';
      };
    } else {
      apkVersionLabel.textContent = `Установлена версия: ${escapeHtml(data.version || '?')}`;
      apkVersionLabel.style.color = 'var(--success)';
    }
  } else {
    apkVersionLabel.textContent = `Версия APK: неизвестна (${data.error || ''})`;
  }
  }).catch(() => {
    apkVersionLabel.textContent = 'Не удалось загрузить версию APK';
  });

  const apkForm = document.createElement('form');
  apkForm.style.cssText = 'display:flex; gap:var(--space-2xs); align-items:center; flex-wrap:nowrap;';
  apkForm.onsubmit = e => { e.preventDefault(); };
  const apkIpInput = document.createElement('input');
  apkIpInput.type = 'text';
  apkIpInput.placeholder = 'IP устройства';
  apkIpInput.className = 'input';
  apkIpInput.style.cssText = 'width:120px; max-width:20vw;';
  apkIpInput.required = true;
  const apkPortInput = document.createElement('input');
  apkPortInput.type = 'text';
  apkPortInput.placeholder = 'Порт';
  apkPortInput.className = 'input';
  apkPortInput.style.cssText = 'width:70px; max-width:8vw;';
  apkPortInput.value = '5555';
  apkPortInput.required = true;
  const apkIdInput = document.createElement('input');
  apkIdInput.type = 'text';
  apkIdInput.placeholder = 'ID устройства';
  apkIdInput.className = 'input';
  apkIdInput.style.cssText = 'width:100px; max-width:15vw;';
  apkIdInput.required = true;
  const apkNameInput = document.createElement('input');
  apkNameInput.type = 'text';
  apkNameInput.placeholder = 'Имя устройства';
  apkNameInput.className = 'input';
  apkNameInput.style.cssText = 'width:120px; max-width:20vw;';
  apkNameInput.required = true;
  const apkInstallBtn = document.createElement('button');
  apkInstallBtn.type = 'submit';
  apkInstallBtn.className = 'primary';
  apkInstallBtn.style.cssText = 'min-width:120px;';
  apkInstallBtn.innerHTML = `${getDownloadIcon(14)} Установить APK`;
  const apkActionsWrap = document.createElement('div');
  apkActionsWrap.style.cssText = 'margin-left:auto; display:flex; align-items:center; gap:6px; position:relative;';
  const apkMenuToggleBtn = document.createElement('button');
  apkMenuToggleBtn.type = 'button';
  apkMenuToggleBtn.className = 'secondary';
  apkMenuToggleBtn.style.cssText = 'min-width:36px; width:36px; height:36px; padding:0; display:flex; align-items:center; justify-content:center; border-radius:10px;';
  apkMenuToggleBtn.title = 'Дополнительные действия APK';
  apkMenuToggleBtn.setAttribute('aria-expanded', 'false');
  apkMenuToggleBtn.innerHTML = getChevronDownIcon(16);
  const apkMenu = document.createElement('div');
  apkMenu.style.cssText = 'display:none; position:absolute; top:calc(100% + 6px); right:0; min-width:180px; background:var(--panel); border:1px solid var(--border); border-radius:12px; box-shadow:0 12px 24px rgba(0,0,0,0.35); padding:8px; z-index:30;';
  const apkBatchUpdateBtn = document.createElement('button');
  apkBatchUpdateBtn.type = 'button';
  apkBatchUpdateBtn.className = 'secondary';
  apkBatchUpdateBtn.style.cssText = 'width:100%; text-align:left; justify-content:flex-start; display:flex; align-items:center; gap:8px; border-radius:10px;';
  apkBatchUpdateBtn.innerHTML = `${getRestartIcon(14)} Обновить`;
  apkMenu.appendChild(apkBatchUpdateBtn);
  const apkStatus = document.createElement('div');
  apkStatus.className = 'meta';
  apkStatus.style.cssText = 'min-height:1.2em; font-size:0.85rem; color:var(--text-secondary); margin-top:2px;';
  apkActionsWrap.appendChild(apkInstallBtn);
  apkActionsWrap.appendChild(apkMenuToggleBtn);
  apkActionsWrap.appendChild(apkMenu);
  apkForm.appendChild(apkIpInput);
  apkForm.appendChild(apkPortInput);
  apkForm.appendChild(apkIdInput);
  apkForm.appendChild(apkNameInput);
  apkForm.appendChild(apkActionsWrap);
  apkSection.appendChild(apkTitle);
  apkSection.appendChild(apkVersionInfo);
  apkSection.appendChild(apkForm);
  apkSection.appendChild(apkStatus);

  const closeApkMenu = () => {
    apkMenu.style.display = 'none';
    apkMenuToggleBtn.setAttribute('aria-expanded', 'false');
    apkMenuToggleBtn.innerHTML = getChevronDownIcon(16);
  };

  apkMenuToggleBtn.onclick = (event) => {
    event.preventDefault();
    event.stopPropagation();
    const isOpen = apkMenu.style.display === 'block';
    apkMenu.style.display = isOpen ? 'none' : 'block';
    apkMenuToggleBtn.setAttribute('aria-expanded', isOpen ? 'false' : 'true');
    apkMenuToggleBtn.innerHTML = isOpen ? getChevronDownIcon(16) : getChevronUpIcon(16);
  };

  mainDiv.addEventListener('click', (event) => {
    if (!apkActionsWrap.contains(event.target)) {
      closeApkMenu();
    }
  });

  apkForm.onsubmit = async (e) => {
    e.preventDefault();
    apkInstallBtn.disabled = true;
    apkMenuToggleBtn.disabled = true;
    apkStatus.textContent = 'Установка...';
    apkStatus.style.color = 'var(--text-secondary)';
    const ip = apkIpInput.value.trim();
    const port = apkPortInput.value.trim() || '5555';
    const deviceId = apkIdInput.value.trim();
    const deviceName = apkNameInput.value.trim();
    if (!ip || !deviceId || !deviceName) {
      apkStatus.textContent = 'Заполните все поля';
      apkStatus.style.color = 'var(--danger)';
      apkInstallBtn.disabled = false;
      apkMenuToggleBtn.disabled = false;
      return;
    }
    try {
      const resp = await adminFetch('/api/admin/install-apk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ip, port, deviceId, deviceName })
      });
      const result = await resp.json();
      if (result.ok) {
        apkStatus.textContent = 'APK установлен и устройство настроено!';
        apkStatus.style.color = 'var(--success)';
      } else {
        apkStatus.textContent = 'Ошибка: ' + (result.error || 'Неизвестная ошибка');
        apkStatus.style.color = 'var(--danger)';
      }
    } catch (err) {
      apkStatus.textContent = 'Ошибка соединения с сервером';
      apkStatus.style.color = 'var(--danger)';
    }
    apkInstallBtn.disabled = false;
    apkMenuToggleBtn.disabled = false;
  };

  apkBatchUpdateBtn.onclick = async () => {
    closeApkMenu();
    apkInstallBtn.disabled = true;
    apkMenuToggleBtn.disabled = true;
    apkBatchUpdateBtn.disabled = true;
    apkStatus.textContent = 'Обновляем привязанные Android-плееры...';
    apkStatus.style.color = 'var(--text-secondary)';

    try {
      const resp = await adminFetch('/api/admin/install-apk-bound', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({})
      });

      const result = await resp.json().catch(() => ({}));
      const updated = Number(result.updated) || 0;
      const failed = Number(result.failed) || 0;
      const total = Number(result.total) || 0;

      if (resp.ok && failed === 0) {
        apkStatus.textContent = `Обновление завершено: ${updated} из ${total}`;
        apkStatus.style.color = 'var(--success)';
      } else if (updated > 0 || failed > 0) {
        apkStatus.textContent = `Частично завершено: успешно ${updated}, ошибок ${failed}`;
        apkStatus.style.color = failed > 0 ? 'var(--warning)' : 'var(--text-secondary)';
      } else {
        apkStatus.textContent = 'Ошибка: ' + (result.error || 'Не удалось обновить Android-плееры');
        apkStatus.style.color = 'var(--danger)';
      }
    } catch (err) {
      apkStatus.textContent = 'Ошибка соединения с сервером';
      apkStatus.style.color = 'var(--danger)';
    }

    apkInstallBtn.disabled = false;
    apkMenuToggleBtn.disabled = false;
    apkBatchUpdateBtn.disabled = false;
  };

  mainDiv.appendChild(apkSection);
  mainDiv.appendChild(storageSection);
  if (divider1) mainDiv.appendChild(divider1);
  if (dbSection) mainDiv.appendChild(dbSection);

  // Модули
  const modulesDivider = document.createElement('div');
  modulesDivider.style.cssText = 'border-top:1px solid var(--border-color, rgba(255,255,255,0.1)); margin:0;';

  const modulesSection = document.createElement('div');
  modulesSection.style.cssText = 'padding:var(--space-sm) 0;';

  const modulesTitle = document.createElement('div');
  modulesTitle.style.cssText = 'font-weight:600; font-size:1.1rem; color:var(--text-primary); margin-bottom:var(--space-sm);';
  modulesTitle.textContent = 'Модули';

  const modulesList = document.createElement('div');
  modulesList.id = 'modulesList';
  modulesList.style.cssText = 'display:flex; flex-direction:column; gap:var(--space-sm);';

  const modulesData = settingsData?.modules;
  if (Array.isArray(modulesData) && modulesData.length > 0) {
    modulesData.forEach(mod => {
      const safeName = escapeHtml(mod.name || mod.id || '');
      const safeDesc = escapeHtml(mod.description || '');
      const modId = escapeHtml(mod.id || '');

      const row = document.createElement('label');
      row.style.cssText = 'display:flex; align-items:center; gap:var(--space-sm); padding:var(--space-2xs) 0; cursor:pointer;';

      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.checked = !!mod.enabled;
      checkbox.dataset.moduleId = modId;

      const info = document.createElement('div');
      info.style.cssText = 'flex:1; display:flex; flex-direction:column;';

      const nameEl = document.createElement('div');
      nameEl.style.cssText = 'font-weight:500;';
      nameEl.textContent = safeName;

      const descEl = document.createElement('div');
      descEl.className = 'meta';
      descEl.style.cssText = 'font-size:0.85rem; color:var(--text-secondary);';
      descEl.textContent = safeDesc;

      const statusEl = document.createElement('div');
      statusEl.className = 'meta';
      statusEl.id = `moduleStatus_${modId}`;
      statusEl.style.cssText = 'font-size:0.8rem; min-height:1.2em;';

      info.appendChild(nameEl);
      info.appendChild(descEl);
      info.appendChild(statusEl);
      row.appendChild(checkbox);
      row.appendChild(info);
      modulesList.appendChild(row);

      checkbox.onchange = async () => {
        const newEnabled = checkbox.checked;
        const statusSpan = document.getElementById(`moduleStatus_${modId}`);
        if (statusSpan) statusSpan.textContent = 'Сохранение...';

        try {
          const resp = await adminFetch(`/api/admin/modules/${modId}/toggle`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ enabled: newEnabled })
          });
          if (resp.ok) {
            if (statusSpan) {
              statusSpan.textContent = newEnabled
                ? 'Модуль будет активирован после перезапуска сервиса'
                : 'Модуль будет деактивирован после перезапуска сервиса';
              statusSpan.style.color = 'var(--warning)';
            }
          } else {
            const errData = await resp.json().catch(() => ({ error: 'Ошибка' }));
            checkbox.checked = !newEnabled;
            if (statusSpan) {
              statusSpan.textContent = errData.error || 'Ошибка';
              statusSpan.style.color = 'var(--danger)';
            }
          }
        } catch (err) {
          checkbox.checked = !newEnabled;
          if (statusSpan) {
            statusSpan.textContent = 'Ошибка соединения';
            statusSpan.style.color = 'var(--danger)';
          }
        }
      };
    });
  } else {
    modulesList.innerHTML = '<div class="meta" style="color:var(--text-secondary);">Нет доступных модулей</div>';
  }

  modulesSection.appendChild(modulesTitle);
  modulesSection.appendChild(modulesList);
  mainDiv.appendChild(modulesDivider);
  mainDiv.appendChild(modulesSection);
  mainDiv.appendChild(cleanupContainer);
  container.appendChild(mainDiv);
  
  // Используем уже созданные элементы напрямую
  const inputEl = contentRootInput;
  const saveBtn = contentRootSaveBtn;
  const statusEl = contentRootStatus;
  const exportBtn = settingsData.dbType === 'sqlite' ? document.getElementById('exportDatabaseBtn') : null;
  const importBtn = settingsData.dbType === 'sqlite' ? document.getElementById('importDatabaseBtn') : null;
  const importFileEl = settingsData.dbType === 'sqlite' ? document.querySelector('#settingsModalContainer input[type="file"][accept=".db"]') : null;
  const cleanupStatusEl = cleanupStatus;
  const orphanedStatusEl = orphanedStatus;
  
  if (!inputEl || !saveBtn || !statusEl || !checkFilesBtn || !cleanupFilesBtn || !cleanupStatusEl || !checkOrphanedBtn || !cleanupOrphanedBtn || !orphanedStatusEl || !orphanedList) return;
  
  let lastSavedValue = currentContentRoot;
  inputEl.value = currentContentRoot;
  
  const toggleSaveState = () => {
    const same = inputEl.value.trim() === lastSavedValue;
    saveBtn.disabled = same;
    if (!same) {
      statusEl.textContent = '';
      statusEl.style.color = 'var(--text-secondary)';
    }
  };
  
  toggleSaveState();
  inputEl.addEventListener('input', toggleSaveState);
  
  saveBtn.onclick = async () => {
    const newPath = inputEl.value.trim();
    if (!newPath) {
      statusEl.textContent = 'Укажите абсолютный путь';
      statusEl.style.color = 'var(--danger)';
      return;
    }
    
    saveBtn.disabled = true;
    saveBtn.textContent = 'Сохранение...';
    statusEl.textContent = 'Проверяем путь...';
    statusEl.style.color = 'var(--text-secondary)';
    
    try {
      const response = await adminFetch('/api/admin/settings/content-root', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: newPath })
      });
      
      if (!response.ok) {
        const error = await response.json().catch(() => ({ error: 'Не удалось сохранить' }));
        throw new Error(error.error || 'Не удалось сохранить');
      }
      
      const data = await response.json();
      lastSavedValue = data.contentRoot || newPath;
      inputEl.value = lastSavedValue;
      statusEl.textContent = 'Путь сохранён. Контент будет загружаться и читаться из новой папки.';
      statusEl.style.color = 'var(--success)';
    } catch (err) {
      statusEl.textContent = err.message;
      statusEl.style.color = 'var(--danger)';
    } finally {
      saveBtn.textContent = 'Сохранить путь';
      toggleSaveState();
    }
  };

  if (exportBtn) {
    exportBtn.onclick = async () => {
      exportBtn.disabled = true;
      exportBtn.textContent = 'Экспорт...';
      
      try {
        const response = await adminFetch('/api/admin/export-database');
        
        if (!response.ok) {
          const error = await response.json().catch(() => ({ error: 'Ошибка экспорта' }));
          throw new Error(error.error || 'Ошибка экспорта');
        }
        
        const blob = await response.blob();
        const url = window.URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.style.display = 'none';
        link.href = url;
        link.download = `main_${new Date().toISOString().split('T')[0]}.db`;
        document.body.appendChild(link);
        link.click();
        
        setTimeout(() => {
          document.body.removeChild(link);
          window.URL.revokeObjectURL(url);
        }, 100);
        
        exportBtn.disabled = false;
        exportBtn.innerHTML = `${getDownloadIcon(16)} Экспортировано`;
        setTimeout(() => {
          exportBtn.innerHTML = `${getDownloadIcon(16)} Экспорт`;
        }, 2000);
      } catch (err) {
        await reportModalNotification({
          type: 'database_export_error',
          title: 'Ошибка экспорта базы данных',
          message: err.message || 'Неизвестная ошибка'
        });
        exportBtn.disabled = false;
        exportBtn.innerHTML = `${getDownloadIcon(16)} Экспорт`;
      }
    };

    // Импорт базы данных
    importBtn.onclick = async () => {
      importFileEl.value = null;
      importFileEl.click();
    };

    importFileEl.onchange = async () => {
      const file = importFileEl.files && importFileEl.files[0];
      if (!file) return;

      importBtn.disabled = true;
      importBtn.textContent = 'Проверка...';

      try {
        // 1. Получаем CSRF токен
        const tokenResp = await adminFetch('/api/auth/csrf-token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' }
        });
        if (!tokenResp.ok) throw new Error('Не удалось получить CSRF токен');
        const { csrfToken } = await tokenResp.json();

        // 2. Сухая проверка (dry-run)
        const dryForm = new FormData();
        dryForm.append('file', file);

        const dryResp = await adminFetch('/api/admin/import-database?dryRun=true', {
          method: 'POST',
          headers: { 'X-CSRF-Token': csrfToken },
          body: dryForm
        });

        if (!dryResp.ok) {
          const errData = await dryResp.json().catch(() => ({ error: 'Ошибка проверки файла' }));
          throw new Error(errData.error || 'Файл не прошёл проверку');
        }

        const dryResult = await dryResp.json();
        const preview = dryResult.preview;

        // 3. Показываем диалог подтверждения с информацией о файле
        const fileSizeStr = preview.fileSize >= 1048576
          ? (preview.fileSize / 1048576).toFixed(1) + ' MB'
          : (preview.fileSize / 1024).toFixed(1) + ' KB';

        const migrationsList = preview.migrations && preview.migrations.length
          ? `<div style="margin-top:8px; font-size:13px; color:var(--text-secondary);">
               Миграции (${preview.migrations.length}): ${preview.migrations.join(', ')}
             </div>`
          : '';

        const confirmed = await new Promise((resolve) => {
          const importPasswordInputId = 'importPasswordInput';

          window.__importConfirmResolve = resolve;

          showModal(`
            <div style="display:flex; align-items:center; gap:10px; margin-bottom:12px;">
              <span style="font-size:20px;">${getWarningIcon(20, 'var(--warning)')}</span>
              <span style="font-weight:600;">Подтверждение импорта БД</span>
            </div>
            <div style="color:var(--text-secondary); font-size:14px; margin-bottom:16px;">
              <div>Файл: <strong>${escapeHtml(preview.fileName)}</strong></div>
              <div>Размер: <strong>${fileSizeStr}</strong></div>
              <div>Таблиц: <strong>${preview.tableCount}</strong></div>
              <div>Версия схемы: ${preview.schemaVersion?.userVersion || 'N/A'}</div>
              ${migrationsList}
              <div style="margin-top:12px; padding:10px; background:var(--bg-secondary); border-radius:8px; font-size:13px;">
                Импорт перезапишет текущую базу данных.
                Резервная копия будет создана автоматически.
              </div>
            </div>
            <div style="margin-bottom:12px;">
              <label style="display:block; margin-bottom:4px; font-weight:500;">
                Введите ваш пароль для подтверждения
              </label>
              <input type="password" id="${importPasswordInputId}" class="input"
                     placeholder="Пароль администратора" autocomplete="off"
                     style="width:100%; box-sizing:border-box;" />
            </div>
            <div style="display:flex; gap:8px;">
              <button onclick="closeModal(); window.__importConfirmResolve(false);" class="secondary" style="flex:1;">
                Отмена
              </button>
              <button id="confirmImportBtn" class="danger" style="flex:1;">
                Импортировать
              </button>
            </div>
          `);

          const btn = document.getElementById('confirmImportBtn');
          const pwInput = document.getElementById(importPasswordInputId);

          const doConfirm = () => {
            const pw = pwInput.value.trim();
            if (!pw) { pwInput.focus(); return; }
            window.__importConfirmPw = pw;
            closeModal();
            resolve(true);
          };

          btn.addEventListener('click', doConfirm);
          pwInput.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') doConfirm();
          });
          pwInput.focus();
        });

        const confirmPassword = window.__importConfirmPw || '';
        delete window.__importConfirmResolve;
        delete window.__importConfirmPw;

        if (!confirmed || !confirmPassword) {
          importBtn.disabled = false;
          importBtn.innerHTML = `${getUpDownloadIcon(16)} Импорт`;
          return;
        }

        // 4. Выполняем импорт с CSRF токеном и паролем
        importBtn.textContent = 'Импорт...';

        // CSRF токен одноразовый, а dry-run выше уже израсходовал предыдущий — берём новый
        const importTokenResp = await adminFetch('/api/auth/csrf-token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' }
        });
        if (!importTokenResp.ok) throw new Error('Не удалось получить CSRF токен');
        const { csrfToken: importCsrfToken } = await importTokenResp.json();

        const importForm = new FormData();
        importForm.append('file', file);
        importForm.append('confirmPassword', confirmPassword);

        const importResp = await adminFetch('/api/admin/import-database', {
          method: 'POST',
          headers: { 'X-CSRF-Token': importCsrfToken },
          body: importForm
        });

        if (!importResp.ok) {
          const errData = await importResp.json().catch(() => ({ error: 'Ошибка импорта' }));
          throw new Error(errData.error || 'Ошибка импорта');
        }

        const importResult = await importResp.json().catch(() => ({ ok: true }));

        if (importResult.ok || importResp.ok) {
          const restartScheduled = !!importResult.restartScheduled;
          const statusText = restartScheduled
            ? 'Импорт базы данных завершён успешно. Сервис перезапускается, подождите 3-10 секунд.'
            : 'Импорт базы данных завершён успешно.';

          showModal(`${getSuccessIcon(18)} Успешно`, `
            <div style="text-align:center; padding:var(--space-md);">
              ${statusText}
            </div>
            <button onclick="closeModal()" class="primary" style="width:100%; margin-top:var(--space-sm);">OK</button>
          `);
        } else {
          await reportModalNotification({
            type: 'database_import_error',
            title: 'Ошибка импорта базы данных',
            message: importResult.error || 'Ошибка импорта'
          });
        }
      } catch (err) {
        await reportModalNotification({
          type: 'database_import_error',
          title: 'Ошибка импорта базы данных',
          message: err.message || 'Неизвестная ошибка'
        });
      } finally {
        importBtn.disabled = false;
        importBtn.innerHTML = `${getUpDownloadIcon(16)} Импорт`;
      }
    };
  }

  // Обработчики для очистки БД
  let lastCheckResult = null;

  checkFilesBtn.onclick = async () => {
    checkFilesBtn.disabled = true;
    checkFilesBtn.innerHTML = getHourglassIcon(16);
    cleanupStatusEl.textContent = '';
    cleanupStatusEl.style.color = 'var(--text-secondary)';
    cleanupFilesBtn.disabled = true;

    try {
      const response = await adminFetch('/api/admin/database/check-files');

      if (!response.ok) {
        const error = await response.json().catch(() => ({ error: 'Ошибка проверки' }));
        throw new Error(error.error || 'Ошибка проверки');
      }

      const result = await response.json();
      lastCheckResult = result;

      let statusText = `Проверено: ${result.checked} файлов. `;
      if (result.missingOnDisk > 0) {
        statusText += `Отсутствует на диске (в БД есть): ${result.missingOnDisk}.`;
      }
      
      // Активируем кнопку, если есть что удалять
      if (result.missingOnDisk > 0) {
        cleanupFilesBtn.disabled = false;
      }
      
      if (result.missingOnDisk === 0) {
        statusText = `${getSuccessIcon(16)} Все файлы на месте. Проблем не обнаружено.`;
        cleanupStatusEl.style.color = 'var(--success)';
      } else if (result.missingOnDisk > 0) {
        cleanupStatusEl.style.color = 'var(--warning)';
      } else {
        cleanupStatusEl.style.color = 'var(--text-secondary)';
      }

      cleanupStatusEl.textContent = statusText;
    } catch (err) {
      cleanupStatusEl.textContent = `Ошибка: ${err.message}`;
      cleanupStatusEl.style.color = 'var(--danger)';
    } finally {
      checkFilesBtn.disabled = false;
      checkFilesBtn.innerHTML = getSearchIcon(16);
    }
  };

  cleanupFilesBtn.onclick = async () => {
    if (!lastCheckResult || lastCheckResult.missingOnDisk === 0) {
      cleanupStatusEl.textContent = 'Сначала выполните проверку файлов.';
      cleanupStatusEl.style.color = 'var(--warning)';
      return;
    }

    const confirmMessage = `Удалить ${lastCheckResult.missingOnDisk} записей из БД (файлов нет на диске)?`;

    if (!confirm(confirmMessage)) {
      return;
    }

    cleanupFilesBtn.disabled = true;
    cleanupFilesBtn.innerHTML = getHourglassIcon(16);
    cleanupStatusEl.textContent = 'Удаление...';
    cleanupStatusEl.style.color = 'var(--text-secondary)';

    try {
      const response = await adminFetch('/api/admin/database/cleanup-missing-files', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deviceId: null }) // null = все устройства
      });

      if (!response.ok) {
        const error = await response.json().catch(() => ({ error: 'Ошибка очистки' }));
        throw new Error(error.error || 'Ошибка очистки');
      }

      const result = await response.json();
      
      let resultText = '';
      if (result.deletedFromDB > 0) {
        resultText = `${getSuccessIcon(16, 'var(--success)')} Удалено ${result.deletedFromDB} записей из базы данных.`;
      } else {
        resultText = `${getSuccessIcon(16)} Очистка завершена.`;
      }
      
      cleanupStatusEl.textContent = resultText;
      cleanupStatusEl.style.color = 'var(--success)';
      cleanupFilesBtn.disabled = true;
      cleanupFilesBtn.innerHTML = getTrashIcon(16);
      lastCheckResult = null;

      // Обновляем данные после очистки
      setTimeout(() => {
        cleanupStatusEl.textContent = '';
      }, 5000);
    } catch (err) {
      cleanupStatusEl.textContent = `Ошибка: ${err.message}`;
      cleanupStatusEl.style.color = 'var(--danger)';
      cleanupFilesBtn.disabled = false;
    } finally {
      cleanupFilesBtn.innerHTML = getTrashIcon(16);
    }
  };

  // Обработчики для очистки осиротевших файлов: сначала список, потом только
  // явно выбранные ключи. Кнопки «удалить всё» в этом окне больше нет.
  const renderOrphanCandidates = (candidates, truncated) => {
    if (!candidates.length) {
      orphanedList.hidden = true;
      orphanedList.innerHTML = '';
      return;
    }
    orphanedList.innerHTML = `
      <div class="meta">Отметьте нужные файлы. Слайды папок и файлы с записью в БД скрыты${truncated ? '; показаны первые' : ''}.</div>
      ${candidates.map(item => `
        <label class="st-orphan-row">
          <input type="checkbox" class="st-orphan-cb" value="${escapeHtml(item.key)}" />
          <span class="st-orphan-info">
            <span class="st-orphan-name">${escapeHtml(item.name || item.key)}</span>
            <span class="st-orphan-path meta">${escapeHtml(item.key)}</span>
          </span>
        </label>`).join('')}`;
    orphanedList.hidden = false;
    cleanupOrphanedBtn.disabled = true;
  };

  orphanedList.onchange = () => {
    cleanupOrphanedBtn.disabled = !orphanedList.querySelector('.st-orphan-cb:checked');
  };

  checkOrphanedBtn.onclick = async () => {
    checkOrphanedBtn.disabled = true;
    checkOrphanedBtn.innerHTML = getHourglassIcon(16);
    orphanedStatusEl.textContent = '';
    orphanedStatusEl.style.color = 'var(--text-secondary)';
    cleanupOrphanedBtn.disabled = true;
    orphanedList.hidden = true;
    orphanedList.innerHTML = '';

    try {
      const response = await adminFetch('/api/admin/database/orphan-candidates');
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || 'Ошибка проверки');
      if (result.error) throw new Error(result.error);

      const candidates = Array.isArray(result.candidates) ? result.candidates : [];
      renderOrphanCandidates(candidates, Boolean(result.truncated));

      if (!candidates.length) {
        orphanedStatusEl.textContent = `${getSuccessIcon(16)} Осиротевших файлов не найдено.`;
        orphanedStatusEl.style.color = 'var(--success)';
      } else {
        orphanedStatusEl.textContent = `Кандидатов: ${candidates.length}. Выберите файлы для удаления.`;
        orphanedStatusEl.style.color = 'var(--warning)';
      }
    } catch (err) {
      orphanedStatusEl.textContent = `Ошибка: ${err.message}`;
      orphanedStatusEl.style.color = 'var(--danger)';
    } finally {
      checkOrphanedBtn.disabled = false;
      checkOrphanedBtn.innerHTML = getSearchIcon(16);
    }
  };

  cleanupOrphanedBtn.onclick = async () => {
    const keys = Array.from(orphanedList.querySelectorAll('.st-orphan-cb:checked')).map(el => el.value);
    if (!keys.length) {
      orphanedStatusEl.textContent = 'Отметьте хотя бы один файл в списке осиротевших.';
      orphanedStatusEl.style.color = 'var(--warning)';
      return;
    }

    if (!confirm(`Удалить выбранных файлов: ${keys.length}?`)) return;

    cleanupOrphanedBtn.disabled = true;
    cleanupOrphanedBtn.innerHTML = getHourglassIcon(16);
    orphanedStatusEl.textContent = 'Удаление...';
    orphanedStatusEl.style.color = 'var(--text-secondary)';

    try {
      const response = await adminFetch('/api/admin/database/cleanup-orphaned-files', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ keys })
      });

      if (!response.ok) {
        const error = await response.json().catch(() => ({ error: 'Ошибка очистки' }));
        throw new Error(error.error || 'Ошибка очистки');
      }

      const result = await response.json();

      let resultText = '';
      if (result.deleted > 0) {
        resultText = `${getSuccessIcon(16, 'var(--success)')} Удалено ${result.deleted} осиротевших файлов (${result.totalSizeMB} МБ освобождено).`;
        if (result.errors && result.errors.length > 0) {
          resultText += ` Ошибок: ${result.errors.length}.`;
        }
      } else {
        resultText = `${getSuccessIcon(16)} Очистка завершена.`;
      }

      orphanedStatusEl.textContent = resultText;
      orphanedStatusEl.style.color = 'var(--success)';
      orphanedList.hidden = true;
      orphanedList.innerHTML = '';

      setTimeout(() => {
        orphanedStatusEl.textContent = '';
      }, 5000);
    } catch (err) {
      orphanedStatusEl.textContent = `Ошибка: ${err.message}`;
      orphanedStatusEl.style.color = 'var(--danger)';
    } finally {
      cleanupOrphanedBtn.disabled = true;
      cleanupOrphanedBtn.innerHTML = getTrashIcon(16);
    }
  };
}

