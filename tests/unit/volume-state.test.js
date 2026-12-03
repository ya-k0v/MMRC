/**
 * Громкость: БД — источник истины.
 * Устройство не должно затирать уровень нулём при mute и не должно
 * перезаписывать состояние сервера эхом регистрации/sync.
 */
import {
  createVolumeService,
  isTrustedDeviceVolumeReason
} from '../../src/services/volume.js';

function setup() {
  const saved = [];
  const broadcasts = [];
  const deviceEmits = [];
  const io = {
    emit: (...args) => broadcasts.push(args),
    to: (room) => ({
      emit: (event, payload) => deviceEmits.push({ room, event, payload })
    })
  };
  const devices = { dev1: { id: 'dev1' } };
  const service = createVolumeService({
    devices,
    io,
    saveDeviceVolumeState: async (deviceId, state) => {
      saved.push({ deviceId, ...state });
    }
  });
  return { service, saved, broadcasts, deviceEmits };
}

describe('isTrustedDeviceVolumeReason', () => {
  test('доверяет только явным локальным действиям', () => {
    expect(isTrustedDeviceVolumeReason('hardware')).toBe(true);
    expect(isTrustedDeviceVolumeReason('local')).toBe(true);
    expect(isTrustedDeviceVolumeReason('register')).toBe(false);
    expect(isTrustedDeviceVolumeReason('sync')).toBe(false);
    expect(isTrustedDeviceVolumeReason('sync_override')).toBe(false);
    expect(isTrustedDeviceVolumeReason('unlock_auto')).toBe(false);
    expect(isTrustedDeviceVolumeReason(undefined)).toBe(false);
  });
});

describe('persistVolumeState: эхо устройства', () => {
  test('register/sync не перезаписывают серверное состояние', () => {
    const { service } = setup();
    service.applyVolumeCommand('dev1', { level: 65, muted: false }, { source: 'control' });

    const state = service.persistVolumeState(
      'dev1',
      { level: 0, muted: true },
      { source: 'device', reason: 'register' }
    );

    expect(state).toMatchObject({ level: 65, muted: false, lastAudibleLevel: 65 });
  });

  test('hardware mute сохраняет уровень', () => {
    const { service, saved } = setup();
    service.applyVolumeCommand('dev1', { level: 65, muted: false }, { source: 'control' });

    const state = service.persistVolumeState(
      'dev1',
      { level: 0, muted: true },
      { source: 'device', reason: 'hardware' }
    );

    expect(state).toMatchObject({ level: 65, muted: true });
    expect(saved.at(-1)).toMatchObject({ volumeLevel: 65, isMuted: true });
  });

  test('hardware unmute с level=0 возвращает последний слышимый уровень', () => {
    const { service } = setup();
    service.applyVolumeCommand('dev1', { level: 65, muted: false }, { source: 'control' });
    service.persistVolumeState(
      'dev1',
      { level: 0, muted: true },
      { source: 'device', reason: 'hardware' }
    );

    const state = service.persistVolumeState(
      'dev1',
      { level: 0, muted: false },
      { source: 'device', reason: 'hardware' }
    );

    expect(state).toMatchObject({ level: 65, muted: false });
  });

  test('hardware level принимается, если он не нулевой', () => {
    const { service } = setup();
    service.applyVolumeCommand('dev1', { level: 50, muted: false }, { source: 'control' });

    const state = service.persistVolumeState(
      'dev1',
      { level: 80, muted: false },
      { source: 'device', reason: 'hardware' }
    );

    expect(state).toMatchObject({ level: 80, muted: false, lastAudibleLevel: 80 });
  });
});

describe('persistVolumeState: админские команды', () => {
  test('изменение level не включает звук', () => {
    const { service } = setup();
    service.applyVolumeCommand('dev1', { level: 65, muted: true }, { source: 'control' });

    const state = service.applyVolumeCommand('dev1', { level: 80 }, { source: 'control' });

    expect(state).toMatchObject({ level: 80, muted: true });
  });

  test('явный level=0 разрешён и не восстанавливается', () => {
    const { service } = setup();
    service.applyVolumeCommand('dev1', { level: 50, muted: false }, { source: 'control' });

    const state = service.applyVolumeCommand('dev1', { level: 0 }, { source: 'control' });

    expect(state).toMatchObject({ level: 0, muted: false, lastAudibleLevel: 50 });
  });

  test('unmute без level лечит устаревшую строку level=0', () => {
    const { service } = setup();
    service.deviceVolumeState.dev1 = {
      level: 0,
      muted: true,
      updatedAt: new Date().toISOString()
    };

    const state = service.applyVolumeCommand('dev1', { muted: false }, { source: 'control' });

    expect(state).toMatchObject({ level: 50, muted: false, lastAudibleLevel: 50 });
  });

  test('level и mute хранятся независимо после mute/unmute', () => {
    const { service } = setup();
    service.applyVolumeCommand('dev1', { level: 70, muted: false }, { source: 'control' });
    service.persistVolumeState(
      'dev1',
      { level: 0, muted: true },
      { source: 'device', reason: 'hardware' }
    );
    service.persistVolumeState(
      'dev1',
      { level: 0, muted: false },
      { source: 'device', reason: 'hardware' }
    );

    const state = service.getVolumeState('dev1');
    expect(state).toMatchObject({ level: 70, muted: false });
  });
});
