import { ipcMain, WebContents } from 'electron';
import settings from 'electron-settings';

import { existsSync } from 'fs';

import { defaultCompilerHost, defaultCompilerPort, defaultRemoteDocHost } from './version';

type ModuleType = 'local' | 'remote';

// FIXME (chekoopa): реализация локального компилятора на macOS
const supportsLocalCompiler = process.platform === 'win32' || process.platform === 'linux';

export type FlasherType = 'multi-basic' | 'multi-pro';

type MetaType =
  | {
      RefBlHw: string; // Описывает физическое окружение контроллера (плату)
      RefBlFw: string; // Указывает на версию прошивки загрузчика
      RefBlUserCode: string; //
      RefBlChip: string; // Указывает на контроллер, здесь то, что нужно для компиляции прошивки
      RefBlProtocol: string; // Описывает возможности протокола загрузчика
      RefCgHw: string; // Указывает на аппаратное исполнение
      RefCgFw: string; // Указывает на версию прошивки кибергена
      RefCgProtocol: string; // Указывает на возможности протокола кибергена
    }
  | undefined;

type AddressBook = {
  name: string;
  address: string;
  type: string;
  meta: MetaType;
};

type StateMachineInfo = {
  name: string;
  platformIdx: string;
};

type RecentFile = {
  name: string;
  path: string;
  stateMachines: StateMachineInfo[];
};

export const defaultSettings = {
  doc: {
    remoteHost: defaultRemoteDocHost,
    localHost: '',
    type: 'local' as ModuleType,
  },
  compiler: {
    localHost: 'localhost',
    localPort: 0,
    remoteHost: defaultCompilerHost,
    remotePort: defaultCompilerPort,
    type: (supportsLocalCompiler ? 'local' : 'remote') as ModuleType,
  },
  interpreter: {
    localHost: '127.0.0.1',
    localPort: 0,
  },
  flasher: {
    host: 'localhost',
    port: 0,
    localPort: 0, //! Это ручками менять нельзя, инициализируется при запуске
    type: 'local' as ModuleType,
  },
  // см. SerialMonitor.tsx в renderer для того, чтобы узнать допустимые значения
  serialmonitor: {
    /**
     * скорость передачи данных
     */
    baudRate: 9600,
    /**
     * символ переноса строки в конце сообщения от клиента на устройство
     */
    lineBreak: 'LF' as 'LF' | 'CR' | 'CRLF' | 'EMPTY',
    /**
     * Если true, то будет автоматическая прокрутка окна с логами
     */
    autoScroll: true,
    textMode: 'text' as 'text' | 'hex',
  },
  platformsPath: '',
  theme: 'light' as 'light' | 'dark',
  canvas: {
    animations: true,
    grid: true,
  },
  /**
   * Записи адресной книги МС-ТЮК.
   */
  addressBookMS: [] as AddressBook[],
  /**
   * Параметры менеджера МС-ТЮК
   */
  managerMS: {
    /**
     * Если true, то будет автоматическая прокрутка окна с логами
     */
    autoScroll: true,
    /**
     * Если true, то будет показываться инструкция по получению адреса
     */
    hideGetAddressModal: false,
    mode: 'simple' as FlasherType,
  },
  autoSave: {
    /**
     * Количество секунд между авто сохранениями.
     */
    interval: 120,
    disabled: false,
  },
  recentFiles: [] as RecentFile[],
};

export type Settings = typeof defaultSettings;
export type SettingsKey = keyof Settings;
const noResetKeys: SettingsKey[] = ['addressBookMS', 'recentFiles'];
const linuxCompilerMigrationKey = 'migrations.localCompilerOnLinuxV1';

/**
 * Удаление недавних файлов, пути которых невозможно отыскать
 */
const checkRecentFiles = () => {
  const key = 'recentFiles' as SettingsKey;
  const files = settings.getSync(key) as RecentFile[];
  settings.setSync(
    key,
    files.filter((file) => existsSync(file.path))
  );
};

/**
 * На Linux мы постепенно добавили локальный компилятор, но выбор режима
 * по умолчанию сразу не реализовали. Поэтому делаем аккуратную миграцию
 * конфигурации в добровольно-принудительном порядке.
 * Со стандартного удаленного на локальный.
 */
const migrateLinuxCompilerSetting = () => {
  if (process.platform !== 'linux' || settings.getSync(linuxCompilerMigrationKey) === true) {
    return;
  }

  const compiler = settings.getSync('compiler') as typeof defaultSettings.compiler;
  if (
    compiler.type === 'remote' &&
    compiler.remoteHost === defaultCompilerHost &&
    compiler.remotePort === defaultCompilerPort
  ) {
    settings.setSync('compiler.type', 'local');
  }
  settings.setSync(linuxCompilerMigrationKey, true);
};

const deepCheck = (path: string, obj: object) => {
  const getNewPath = (key: string) => {
    if (path) return `${path}.${key}`;
    return key;
  };
  for (const key in obj) {
    const newPath = getNewPath(key);
    const curObj = obj[key];
    if (!settings.hasSync(newPath)) {
      settings.setSync(newPath, curObj);
    } else if (curObj !== null && typeof curObj === 'object' && !Array.isArray(curObj)) {
      deepCheck(newPath, curObj);
    }
  }
};

export const initSettings = () => {
  deepCheck('', defaultSettings);
  migrateLinuxCompilerSetting();
  checkRecentFiles();
};

export const initSettingsHandlers = (webContents: WebContents) => {
  ipcMain.handle('settings:get', (_event, key) => {
    return settings.get(key);
  });
  ipcMain.handle('settings:getDefault', (_event, key: SettingsKey) => {
    return structuredClone(defaultSettings[key]);
  });
  ipcMain.handle('settings:set', async (_event, key: SettingsKey, value) => {
    await settingsChange(webContents, key, value);
  });
  ipcMain.handle('settings:reset', async (_event, key: SettingsKey) => {
    await settingsChange(webContents, key, defaultSettings[key]);
  });
  ipcMain.handle('settings:fullReset', async () => {
    for (const key in defaultSettings) {
      if (noResetKeys.findIndex((v) => v === key) === -1) {
        await settingsChange(webContents, key as SettingsKey, defaultSettings[key]);
      }
    }
  });
};

// изменение настройки и отправка сообщения через webContents
async function settingsChange(webContents: WebContents, key: SettingsKey, value) {
  await settings.set(key, structuredClone(value));

  settingsChangeSend(webContents, key, value);
}

// отправка сообщения об изменение настроек через webContents
export function settingsChangeSend(webContents: WebContents, key: SettingsKey, value) {
  webContents.send(`settings:change:${key}`, value);
}
