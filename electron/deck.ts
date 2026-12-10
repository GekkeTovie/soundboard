/**
 * The deck, for the main process.
 *
 * Sidetone only takes the deck when the user switches it on. The vendor app
 * ("Stream Dock AJAZZ", "Stream Deck") drives the same hardware, so Sidetone
 * checks for those first and steps back instead of fighting over the device.
 *
 * Every model in `deck-models.ts` is looked for by its USB ids. With no deck on
 * the cable the page still works: it shows the model that is chosen by hand.
 */
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  actionForInput,
  defaultDeckState,
  isControlKind,
  normalizeDeckState,
  resizeState,
  setControlSound,
  shapeOf,
  type DeckAction,
  type DeckControlKind,
  type DeckShape,
  type DeckState,
} from './deck-actions.js';
import { allModelInfo, defaultModel, findDeckModel, modelById, modelInfo } from './deck-models.js';
import type { DeckModel, DeckModelInfo } from './deck-models.js';
import {
  brightnessWrites,
  clearWrites,
  commitWrites,
  decodeDeckReports,
  imageWrites,
  initWrites,
  type DeckWrite,
} from './deck-protocol.js';

export type { DeckModelInfo };

export type DeckStatus = 'off' | 'busy' | 'missing' | 'connected' | 'error';

/** What the window shows about the deck. Small on purpose: it crosses IPC often. */
export type DeckSnapshot = {
  enabled: boolean;
  status: DeckStatus;
  message: string;
  device: { name: string; serial: string } | null;
  /** The model the page draws and the deck talks to. */
  model: DeckModelInfo;
  /** Every model the page can show, so the drawing also works with no deck. */
  models: DeckModelInfo[];
  /** True when the model came from the page or from deck.json, not from a cable. */
  chosen: boolean;
  /** Sound id per screen key, or `''` for a free slot. */
  slots: string[];
  /** Sound id per button beside the keys, or `''` for its normal job. */
  side: string[];
  /** Sound id per encoder press, or `''` for its normal job. */
  encoders: string[];
  /** Sound id per touch strip part. */
  strip: string[];
  /** Sound id per pedal. */
  pedals: string[];
  selected: number;
  /** How often a held control starts its sound again, in milliseconds. */
  repeatMs: number;
};

type HidDeviceInfo = {
  vendorId: number;
  productId: number;
  usagePage?: number;
  usage?: number;
  path?: string;
  serialNumber?: string;
  product?: string;
};

export type HidApi = {
  devices(): HidDeviceInfo[];
  HID: new (path: string) => HidHandle;
};

export type HidHandle = {
  write(data: Buffer): number;
  /** Feature reports, for Elgato brightness. Not every platform offers it. */
  sendFeatureReport?(data: Buffer): number;
  close(): void;
  on(event: 'data', listener: (data: Buffer) => void): void;
  on(event: 'error', listener: (error: Error) => void): void;
  removeAllListeners(): void;
};

/** Programs that drive these decks. Sidetone leaves the deck alone while one runs. */
const VENDOR_PROCESSES = [
  'Stream Dock AJAZZ.exe',
  'StreamDock.exe',
  'StreamDock AJAZZ.exe',
  'StreamDeck.exe',
  'Elgato Stream Deck.exe',
];
const RETRY_MS = 15000;
const BRIGHTNESS = 80;

export type DeckOptions = {
  /** The app's data folder, so deck.json sits beside library.json. */
  userData: string;
  log(message: string): void;
  onState(snapshot: DeckSnapshot): void;
  onAction(action: DeckAction): void;
  /** A test can hand in its own HID module and its own vendor-app check. */
  hid?: HidApi | null;
  vendorRunning?: () => boolean;
  /**
   * Turns one `data:image/…` picture into what the model takes on the wire: a
   * JPEG, or a BMP for the Mini and the 2017 deck. Without it, no picture is sent.
   */
  encodePicture?(model: DeckModel, dataUrl: string): Buffer | null;
};

export type DeckController = {
  snapshot(): DeckSnapshot;
  setEnabled(enabled: boolean): DeckSnapshot;
  /** Points one control at a sound, or at nothing. */
  setControl(kind: DeckControlKind, index: number, soundId: string): DeckSnapshot;
  selectSlot(slot: number): DeckSnapshot;
  /** Shows another model on the page; opens it when that model is on the cable. */
  setModel(id: string): DeckSnapshot;
  /**
   * Feeds one report the way the device would. Only a live check needs this:
   * a finger on the deck is not always there, and the report is decoded by the
   * same code either way.
   */
  receive(data: Buffer): void;
  /** Shows one key image; `data` is a `data:image/jpeg;base64,…` string. */
  pushImage(slot: number, data: string): void;
  /** Drops the cached images, so the next push paints every key again. */
  invalidate(): void;
  shutdown(): void;
};

export function deckStatePath(userData: string): string {
  return path.join(userData, 'deck.json');
}

export function readDeckState(file: string): DeckState {
  try {
    return normalizeDeckState(JSON.parse(fs.readFileSync(file, 'utf8')), defaultModel());
  } catch {
    return defaultDeckState();
  }
}

function writeDeckState(file: string, state: DeckState): void {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const temp = `${file}.tmp`;
    fs.writeFileSync(temp, JSON.stringify(state, null, 2), 'utf8');
    fs.renameSync(temp, file);
  } catch {
    /* a lost deck.json only costs the layout, never the library */
  }
}

function loadHid(): HidApi | null {
  try {
    // Loaded on demand: without the module an app start stays just as fast,
    // and nothing breaks when it is missing.
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    return require('node-hid') as HidApi;
  } catch {
    return null;
  }
}

function vendorRunning(): boolean {
  if (process.platform !== 'win32') return false;
  for (const name of VENDOR_PROCESSES) {
    try {
      const out = execFileSync('tasklist.exe', ['/FI', `IMAGENAME eq ${name}`, '/NH'], {
        encoding: 'utf8',
        timeout: 4000,
        windowsHide: true,
      });
      if (out.toLowerCase().includes(name.toLowerCase())) return true;
    } catch {
      /* no tasklist answer means no match */
    }
  }
  return false;
}

export function createDeck(options: DeckOptions): DeckController {
  const file = deckStatePath(options.userData);
  let state = readDeckState(file);
  let model: DeckModel = modelById(state.model) ?? defaultModel();
  let device: HidHandle | null = null;
  let status: DeckStatus = state.enabled ? 'missing' : 'off';
  let message = state.enabled ? 'Looking for a deck…' : 'The deck is off.';
  let serial = '';
  let chosen = true;
  let retry: NodeJS.Timeout | null = null;
  const shown = new Map<number, string>();
  /** Controls that are down right now, so a doubled report is not a new press. */
  const down = new Set<string>();

  const shape = (): DeckShape => shapeOf(model);

  const snapshot = (): DeckSnapshot => ({
    enabled: state.enabled,
    status,
    message,
    device: model && status === 'connected' ? { name: model.name, serial } : null,
    model: modelInfo(model),
    models: allModelInfo(),
    chosen: chosen && status !== 'connected',
    slots: [...state.slots],
    side: [...state.side],
    encoders: [...state.encoders],
    strip: [...state.strip],
    pedals: [...state.pedals],
    selected: state.selected,
    repeatMs: state.repeatMs,
  });

  function emit(): void {
    options.onState(snapshot());
  }

  function persist(): void {
    writeDeckState(file, state);
  }

  /** Switches to another model, keeping the assignments that still fit. */
  function useModel(next: DeckModel, fromCable: boolean): void {
    if (next.id === model.id) {
      chosen = !fromCable;
      return;
    }
    model = next;
    chosen = !fromCable;
    state = { ...resizeState(state, shapeOf(next)), model: next.id, selected: 0 };
    persist();
    shown.clear();
    down.clear();
    options.log(`[deck] model: ${next.name}${fromCable ? '' : ' (chosen)'}`);
  }

  function scheduleRetry(): void {
    if (retry) clearTimeout(retry);
    if (!state.enabled) return;
    retry = setTimeout(() => {
      retry = null;
      connect();
    }, RETRY_MS);
    retry.unref?.();
  }

  function closeDevice(): void {
    const current = device;
    device = null;
    serial = '';
    shown.clear();
    down.clear();
    if (!current) return;
    try {
      current.removeAllListeners();
      current.close();
    } catch {
      /* the device may already be gone */
    }
  }

  function send(writes: DeckWrite[]): void {
    if (!device) return;
    for (const write of writes) {
      try {
        if (write.kind === 'feature') {
          if (typeof device.sendFeatureReport === 'function') device.sendFeatureReport(write.data);
          continue;
        }
        device.write(write.data);
      } catch (error) {
        options.log(`[deck] write failed: ${(error as Error).message}`);
      }
    }
  }

  function handleInput(data: Buffer): void {
    for (const input of decodeDeckReports(model, data)) {
      const action = actionForInput(input, state, shape());
      if (!action) continue;
      if (action.type === 'press') {
        if (down.has(action.control)) continue;
        down.add(action.control);
        options.log(`[deck] ${action.control} press`);
      } else if (action.type === 'release') {
        if (!down.delete(action.control)) continue;
        options.log(`[deck] ${action.control} release`);
      } else if (action.type === 'tap') {
        options.log(`[deck] ${action.control} tap`);
      }
      if (action.type === 'select') {
        state = { ...state, selected: action.slot };
        persist();
        emit();
        continue;
      }
      if (action.type === 'stopAll') options.log('[deck] stop all');
      options.onAction(action);
    }
  }

  const checkVendor = options.vendorRunning ?? vendorRunning;

  function connect(): void {
    if (retry) {
      clearTimeout(retry);
      retry = null;
    }
    if (!state.enabled) {
      status = 'off';
      message = 'The deck is off.';
      emit();
      return;
    }

    if (checkVendor()) {
      closeDevice();
      status = 'busy';
      message = 'The Stream Dock app is using this deck. Close it and Sidetone takes over.';
      options.log('[deck] busy: the vendor app is running');
      emit();
      scheduleRetry();
      return;
    }

    const hid = options.hid === undefined ? loadHid() : options.hid;
    if (!hid) {
      closeDevice();
      status = 'error';
      message = 'The deck driver did not load. Reinstall Sidetone to fix it.';
      options.log('[deck] node-hid did not load');
      emit();
      return;
    }

    let found: { model: DeckModel; info: HidDeviceInfo } | null = null;
    try {
      for (const info of hid.devices()) {
        const candidate = findDeckModel(info.vendorId, info.productId);
        if (!candidate) continue;
        if (!info.path) continue;
        // A device can offer more than one interface; the vendor page is the
        // one that takes commands. Without a hint, the first one wins.
        if (candidate.control && info.usagePage === undefined) {
          found = { model: candidate, info };
          break;
        }
        if (candidate.control) {
          if (info.usagePage === candidate.control.usagePage && info.usage === candidate.control.usage) {
            found = { model: candidate, info };
            break;
          }
          continue;
        }
        found = { model: candidate, info };
        break;
      }
    } catch {
      found = null;
    }

    if (!found) {
      closeDevice();
      status = 'missing';
      chosen = true;
      message = 'No deck found. The drawing below shows the model you pick, so you can set it up without the deck.';
      emit();
      scheduleRetry();
      return;
    }

    try {
      const handle = new hid.HID(found.info.path ?? '');
      handle.on('error', (error) => {
        options.log(`[deck] device error: ${error.message}`);
        closeDevice();
        status = 'error';
        message = 'The deck stopped answering. Unplug it and plug it back in.';
        emit();
        scheduleRetry();
      });
      handle.on('data', (data) => {
        try {
          handleInput(data);
        } catch (error) {
          options.log(`[deck] input failed: ${(error as Error).message}`);
        }
      });

      useModel(found.model, true);
      device = handle;
      serial = (found.info.serialNumber ?? '').trim();
      send(initWrites(model));
      send(brightnessWrites(model, BRIGHTNESS));
      send(clearWrites(model));
      shown.clear();
      status = 'connected';
      message = `${model.name} is ready.`;
      options.log(`[deck] connected: ${model.name} ${serial}`);
      emit();
    } catch (error) {
      closeDevice();
      status = 'error';
      message = 'The deck could not be opened. Close the Stream Deck app and try again.';
      options.log(`[deck] open failed: ${(error as Error).message}`);
      emit();
    }
  }

  function pushImage(slot: number, data: string): void {
    if (status !== 'connected' || !device) return;
    if (!Number.isInteger(slot) || slot < 0 || slot >= model.keys) return;
    if (shown.get(slot) === data) return;
    if (!options.encodePicture) return;

    let payload: Buffer | null = null;
    try {
      payload = options.encodePicture(model, data);
    } catch {
      payload = null;
    }
    if (!payload || !payload.length) return;

    try {
      send(imageWrites(model, slot, payload));
      send(commitWrites(model));
      shown.set(slot, data);
    } catch (error) {
      options.log(`[deck] image for key ${slot + 1} failed: ${(error as Error).message}`);
    }
  }

  if (state.enabled) {
    // The window is not open yet, so paint on the first chance we get.
    setTimeout(connect, 0);
  }

  return {
    snapshot,
    setEnabled(enabled: boolean): DeckSnapshot {
      if (state.enabled === enabled) {
        // Asking again while it is already on means "look once more".
        if (enabled && status !== 'connected') connect();
        return snapshot();
      }
      state = { ...state, enabled };
      persist();
      options.log(`[deck] ${enabled ? 'enabled' : 'disabled'}`);
      if (enabled) {
        status = 'missing';
        message = 'Looking for a deck…';
        connect();
      } else {
        if (retry) {
          clearTimeout(retry);
          retry = null;
        }
        closeDevice();
        status = 'off';
        message = 'The deck is off.';
        emit();
      }
      return snapshot();
    },
    setControl(kind: DeckControlKind, index: number, soundId: string): DeckSnapshot {
      if (!isControlKind(kind)) return snapshot();
      const next = setControlSound(state, kind, index, soundId, shape());
      if (next === state) return snapshot();
      state = next;
      persist();
      // A screen key only needs a repaint; the other controls show no picture.
      if (kind === 'key') shown.delete(index);
      emit();
      return snapshot();
    },
    setModel(id: string): DeckSnapshot {
      const next = modelById(id);
      if (!next) return snapshot();
      useModel(next, false);
      if (state.enabled) connect();
      else emit();
      return snapshot();
    },
    receive(data: Buffer): void {
      try {
        handleInput(data);
      } catch (error) {
        options.log(`[deck] input failed: ${(error as Error).message}`);
      }
    },
    selectSlot(slot: number): DeckSnapshot {
      const next = Math.min(Math.max(0, shape().keys - 1), Math.max(0, Math.trunc(slot)));
      if (next === state.selected) return snapshot();
      state = { ...state, selected: next };
      persist();
      emit();
      return snapshot();
    },
    pushImage,
    invalidate(): void {
      shown.clear();
    },
    shutdown(): void {
      if (retry) {
        clearTimeout(retry);
        retry = null;
      }
      closeDevice();
    },
  };
}
