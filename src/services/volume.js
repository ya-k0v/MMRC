import logger from '../utils/logger.js';

const VOLUME_MIN = 0;
const VOLUME_MAX = 100;
const VOLUME_STEP = 5;
const DEFAULT_VOLUME_LEVEL = 50;
// Только явные локальные действия (пульт, кнопки на устройстве) могут менять
// сохранённое состояние. Эхо регистрации/sync и авто-unmute плеера — нет.
const TRUSTED_DEVICE_VOLUME_REASONS = new Set(['hardware', 'local']);

export function isTrustedDeviceVolumeReason(reason) {
  return typeof reason === 'string' && TRUSTED_DEVICE_VOLUME_REASONS.has(reason);
}

export function normalizeVolumeLevel(value) {
  if (typeof value !== 'number' || Number.isNaN(value)) {
    return null;
  }
  const clamped = Math.max(VOLUME_MIN, Math.min(VOLUME_MAX, Math.round(value)));
  const stepped = Math.round(clamped / VOLUME_STEP) * VOLUME_STEP;
  return Math.max(VOLUME_MIN, Math.min(VOLUME_MAX, stepped));
}

export function createVolumeService({ devices, io, saveDeviceVolumeState }) {
  const deviceVolumeState = {};

  function getLastAudibleLevel(state) {
    const stored = Number(state?.lastAudibleLevel);
    if (Number.isFinite(stored) && stored > 0) {
      return stored;
    }
    return state && state.level > 0 ? state.level : DEFAULT_VOLUME_LEVEL;
  }

  function ensureVolumeState(deviceId) {
    if (!deviceVolumeState[deviceId]) {
      const now = new Date().toISOString();
      deviceVolumeState[deviceId] = {
        level: DEFAULT_VOLUME_LEVEL,
        muted: false,
        lastAudibleLevel: DEFAULT_VOLUME_LEVEL,
        updatedAt: now
      };
      saveDeviceVolumeState(deviceId, { volumeLevel: DEFAULT_VOLUME_LEVEL, isMuted: false }).catch(err => {
        logger.warn('[Volume] Initial state save failed', { deviceId, error: err.message });
      });
    }
    const state = deviceVolumeState[deviceId];
    // После рестарта состояния из БД не содержат lastAudibleLevel — выводим его
    // из сохранённого уровня (или дефолта для устаревших строк level=0).
    if (!(Number.isFinite(state.lastAudibleLevel) && state.lastAudibleLevel > 0)) {
      state.lastAudibleLevel = getLastAudibleLevel(state);
    }
    return state;
  }

  function getVolumeState(deviceId) {
    const current = ensureVolumeState(deviceId);
    return { ...current };
  }

  function persistVolumeState(deviceId, nextState = {}, options = {}) {
    const current = ensureVolumeState(deviceId);
    const fromDevice = options.source === 'device';

    // Плеер присылает своё состояние на register, в ответ на sync и после
    // применения серверной команды. Это не должно перезаписывать БД.
    if (fromDevice && !isTrustedDeviceVolumeReason(options.reason)) {
      return current;
    }

    const hasExplicitLevel =
      typeof nextState.level === 'number' && !Number.isNaN(nextState.level);
    let normalizedLevel = hasExplicitLevel
      ? normalizeVolumeLevel(nextState.level)
      : current.level;
    if (normalizedLevel === null) {
      normalizedLevel = current.level;
    }
    const normalizedMuted =
      typeof nextState.muted === 'boolean' ? nextState.muted : current.muted;
    let lastAudibleLevel = getLastAudibleLevel(current);

    // При mute устройство присылает level=0, а Android getStreamVolume()
    // может вернуть 0, хотя реальный уровень сохранён. Не теряем уровень.
    if (fromDevice && normalizedLevel === 0) {
      normalizedLevel = lastAudibleLevel;
    }

    // Unmute без явного level (например, из устаревшей строки level=0)
    // должен восстановить последний слышимый уровень, а не оставить тишину.
    if (
      !fromDevice &&
      !hasExplicitLevel &&
      !normalizedMuted &&
      normalizedLevel === 0
    ) {
      normalizedLevel = lastAudibleLevel;
    }

    if (normalizedLevel > 0) {
      lastAudibleLevel = normalizedLevel;
    }

    if (
      normalizedLevel === current.level &&
      normalizedMuted === current.muted &&
      lastAudibleLevel === current.lastAudibleLevel &&
      !options.force
    ) {
      return current;
    }

    const updatedAt = new Date().toISOString();
    deviceVolumeState[deviceId] = {
      level: normalizedLevel,
      muted: normalizedMuted,
      lastAudibleLevel,
      updatedAt
    };

    saveDeviceVolumeState(deviceId, {
      volumeLevel: normalizedLevel,
      isMuted: normalizedMuted
    }).catch(err => {
      logger.warn('[Volume] State persist failed', { deviceId, error: err.message });
    });

    if (options.broadcast !== false) {
      io.emit('devices/volume/state', {
        device_id: deviceId,
        level: normalizedLevel,
        muted: normalizedMuted,
        updated_at: updatedAt,
        source: options.source || 'server'
      });
    }

    return deviceVolumeState[deviceId];
  }

  function emitVolumeCommand(deviceId, state, reason = 'control') {
    io.to(`device:${deviceId}`).emit('player/volume', {
      level: state.level,
      muted: state.muted,
      reason
    });
  }

  function applyVolumeCommand(deviceId, params = {}, meta = {}) {
    if (!devices[deviceId]) {
      throw new Error('device not found');
    }

    const current = ensureVolumeState(deviceId);
    const hasLevel = typeof params.level === 'number' && !Number.isNaN(params.level);
    const hasDelta = typeof params.delta === 'number' && !Number.isNaN(params.delta);
    let nextLevel = current.level;

    if (hasLevel) {
      const normalized = normalizeVolumeLevel(params.level);
      if (normalized === null) {
        throw new Error('invalid volume level');
      }
      nextLevel = normalized;
    } else if (hasDelta) {
      const normalized = normalizeVolumeLevel(current.level + params.delta);
      if (normalized !== null) {
        nextLevel = normalized;
      }
    }

    const nextMuted =
      typeof params.muted === 'boolean' ? params.muted : current.muted;

    // level передаём только если он действительно задан командой: иначе
    // unmute без level сможет восстановить последний слышимый уровень.
    const updated = persistVolumeState(
      deviceId,
      {
        level: hasLevel || hasDelta ? nextLevel : undefined,
        muted: nextMuted
      },
      { source: meta.source, broadcast: meta.broadcast }
    );

    if (!meta.skipEmit) {
      emitVolumeCommand(deviceId, updated, meta.reason || meta.source || 'control');
    }

    return updated;
  }

  function getAllVolumeStates() {
    return deviceVolumeState;
  }

  function initDeviceVolume(deviceId) {
    const state = ensureVolumeState(deviceId);
    io.emit('devices/volume/state', {
      device_id: deviceId,
      level: state.level,
      muted: state.muted,
      updated_at: state.updatedAt,
      source: 'server'
    });
    return state;
  }

  function removeDeviceVolume(deviceId) {
    delete deviceVolumeState[deviceId];
  }

  return {
    normalizeVolumeLevel,
    getVolumeState,
    persistVolumeState,
    emitVolumeCommand,
    applyVolumeCommand,
    getAllVolumeStates,
    initDeviceVolume,
    removeDeviceVolume,
    deviceVolumeState
  };
}
