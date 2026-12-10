/**
 * Wire formats for every deck family in the table.
 *
 * Three families are spoken here:
 *
 *   streamdock   Ajazz and Mirabox: report id 0, then a padded packet that starts
 *                with 00 "CRT" 00 00 and a three letter command.
 *   elgato       Elgato expanded family (MK.2, XL, Plus, Neo, Pedal): report 0x02,
 *                an 8-byte header and a JPEG in 1024-byte writes. Brightness is a
 *                feature report.
 *   elgato-mini  Elgato Mini: a 16-byte header and a BMP in 1024-byte writes.
 *   elgato-original  The 2017 15-key deck: a 16-byte header and a BMP in two
 *                8175-byte parts, 8191 bytes per write.
 *
 * The packet layouts come from the Elgato HID documentation, the
 * python-elgato-streamdeck driver and the Mirabox device SDK. The streamdock
 * numbers were read from the AKP03E on this computer.
 */
import type { DeckModel } from './deck-models.js';

/** One write to the deck: a normal output report or a feature report. */
export type DeckWrite = { kind: 'output' | 'feature'; data: Buffer };

function output(data: Buffer): DeckWrite {
  return { kind: 'output', data };
}

function feature(data: Buffer): DeckWrite {
  return { kind: 'feature', data };
}

// --------------------------------------------------------------- streamdock

const HEAD = [0x00, 0x43, 0x52, 0x54, 0x00, 0x00]; // 00 "CRT" 00 00

/** Report id 0, then the packet padded to the model's packet size. */
function crtReport(model: DeckModel, bytes: number[]): Buffer {
  const buffer = Buffer.alloc(1 + model.packetSize);
  for (let index = 0; index < bytes.length && index < buffer.length; index += 1) {
    buffer[index] = bytes[index] & 0xff;
  }
  return buffer;
}

function crtInit(model: DeckModel): DeckWrite[] {
  return [
    output(crtReport(model, [...HEAD, 0x44, 0x49, 0x53])), // DIS
    output(crtReport(model, [...HEAD, 0x4c, 0x49, 0x47, 0x00, 0x00, 0x00, 0x00])), // LIG
  ];
}

function crtBrightness(model: DeckModel, percent: number): DeckWrite[] {
  const value = Math.max(0, Math.min(100, Math.round(percent)));
  return [output(crtReport(model, [...HEAD, 0x4c, 0x49, 0x47, 0x00, 0x00, value]))];
}

function crtImage(model: DeckModel, key: number, payload: Buffer): DeckWrite[] {
  const writes = [
    output(
      crtReport(model, [
        ...HEAD,
        0x42,
        0x41,
        0x54,
        0x00,
        0x00, // "BAT" 00 00
        (payload.length >> 8) & 0xff,
        payload.length & 0xff,
        key + 1,
      ]),
    ),
  ];
  for (let offset = 0; offset < payload.length; offset += model.packetSize) {
    const part = Buffer.alloc(1 + model.packetSize);
    payload.copy(part, 1, offset, Math.min(offset + model.packetSize, payload.length));
    writes.push(output(part));
  }
  return writes;
}

function crtCommit(model: DeckModel): DeckWrite[] {
  return [output(crtReport(model, [...HEAD, 0x53, 0x54, 0x50]))]; // STP
}

function crtClear(model: DeckModel, key?: number): DeckWrite[] {
  const target = typeof key === 'number' ? key + 1 : 0xff;
  return [
    output(crtReport(model, [...HEAD, 0x43, 0x4c, 0x45, 0x00, 0x00, 0x00, target])),
    ...crtCommit(model),
  ];
}

// ------------------------------------------------------------------- elgato

/** Report 0x02, command 0x07: one key picture, 1016 payload bytes per write. */
function elgatoImage(key: number, payload: Buffer): DeckWrite[] {
  const capacity = 1024 - 8;
  const writes: DeckWrite[] = [];
  for (let offset = 0, page = 0; offset < payload.length; offset += capacity, page += 1) {
    const end = Math.min(offset + capacity, payload.length);
    const data = Buffer.alloc(1024);
    data[0] = 0x02;
    data[1] = 0x07;
    data[2] = key;
    data[3] = end === payload.length ? 0x01 : 0x00;
    data.writeUInt16LE(end - offset, 4);
    data.writeUInt16LE(page, 6);
    payload.copy(data, 8, offset, end);
    writes.push(output(data));
  }
  return writes;
}

/** Feature report 0x03 0x08: backlight brightness. */
function elgatoBrightness(percent: number): DeckWrite[] {
  const data = Buffer.alloc(32);
  data[0] = 0x03;
  data[1] = 0x08;
  data[2] = Math.max(0, Math.min(100, Math.round(percent)));
  return [feature(data)];
}

/** Mini: report 0x02, command 0x01, a 16-byte header and a BMP. */
function miniImage(key: number, payload: Buffer): DeckWrite[] {
  const capacity = 1024 - 16;
  const writes: DeckWrite[] = [];
  for (let offset = 0, page = 0; offset < payload.length; offset += capacity, page += 1) {
    const end = Math.min(offset + capacity, payload.length);
    const data = Buffer.alloc(1024);
    data[0] = 0x02;
    data[1] = 0x01;
    data[2] = page;
    data[3] = 0x00;
    data[4] = end === payload.length ? 0x01 : 0x00;
    data[5] = key;
    payload.copy(data, 16, offset, end);
    writes.push(output(data));
  }
  return writes;
}

/** Mini brightness is a feature report of its own shape. */
function miniBrightness(percent: number): DeckWrite[] {
  const data = Buffer.alloc(17);
  data[0] = 0x05;
  data[1] = 0x55;
  data[2] = 0xaa;
  data[3] = 0xd1;
  data[4] = 0x01;
  data[5] = Math.max(0, Math.min(100, Math.round(percent)));
  return [feature(data)];
}

/** The 2017 deck: 8191-byte writes, two parts per key, 8175 payload bytes each. */
function originalImage(key: number, payload: Buffer): DeckWrite[] {
  const capacity = 8191 - 16;
  const writes: DeckWrite[] = [];
  for (let offset = 0, page = 1; offset < payload.length; offset += capacity, page += 1) {
    const end = Math.min(offset + capacity, payload.length);
    const data = Buffer.alloc(8191);
    data[0] = 0x02;
    data[1] = 0x01;
    data[2] = page;
    data[3] = 0x00;
    data[4] = end === payload.length ? 0x01 : 0x00;
    data[5] = key + 1;
    payload.copy(data, 16, offset, end);
    writes.push(output(data));
  }
  return writes;
}

// --------------------------------------------------------------- public API

function guardKey(model: DeckModel, key: number): void {
  if (!Number.isInteger(key) || key < 0 || key >= model.keys) {
    throw new Error(`key ${key} has no screen on ${model.name}`);
  }
}

export function initWrites(model: DeckModel): DeckWrite[] {
  if (model.protocol === 'streamdock') return crtInit(model);
  if (model.protocol === 'elgato') return elgatoBrightness(80);
  if (model.protocol === 'elgato-mini') return miniBrightness(80);
  return [];
}

export function brightnessWrites(model: DeckModel, percent: number): DeckWrite[] {
  if (model.protocol === 'streamdock') return crtBrightness(model, percent);
  if (model.protocol === 'elgato') return elgatoBrightness(percent);
  if (model.protocol === 'elgato-mini') return miniBrightness(percent);
  return [];
}

/**
 * The picture for one key. `payload` is what the model takes on the wire: a JPEG
 * for most models, a BMP where the model asks for one.
 */
export function imageWrites(model: DeckModel, key: number, payload: Buffer): DeckWrite[] {
  guardKey(model, key);
  if (!payload.length) throw new Error('empty image');
  if (payload.length > 0xffff) throw new Error('image is too large for one key');
  if (model.protocol === 'streamdock') return crtImage(model, key, payload);
  if (model.protocol === 'elgato') return elgatoImage(key, payload);
  if (model.protocol === 'elgato-mini') return miniImage(key, payload);
  return originalImage(key, payload);
}

/** Shows the pictures sent since the last commit; only the streamdock family has this. */
export function commitWrites(model: DeckModel): DeckWrite[] {
  return model.protocol === 'streamdock' ? crtCommit(model) : [];
}

/** Blanks every key, or one key. Elgato models get their blank picture from the page. */
export function clearWrites(model: DeckModel, key?: number): DeckWrite[] {
  return model.protocol === 'streamdock' ? crtClear(model, key) : [];
}

// ------------------------------------------------------------------- input

export type DeckInput =
  | { type: 'key'; index: number; down: boolean }
  | { type: 'encoderPress'; index: number; down: boolean }
  | { type: 'encoderTwist'; index: number; delta: number }
  | { type: 'stripTap'; index: number }
  | { type: 'pedal'; index: number; down: boolean };

/** One report from an Ajazz or Mirabox deck: "ACK", then a code and its state. */
function decodeStreamdock(data: Buffer | Uint8Array): DeckInput | null {
  if (data.length < 11) return null;
  if (data[0] !== 0x41 || data[1] !== 0x43 || data[2] !== 0x4b) return null; // "ACK"

  const code = data[9];
  const down = data[10] !== 0;
  if (code >= 1 && code <= 15) return { type: 'key', index: code - 1, down };
  if (code === 0x25) return { type: 'key', index: 6, down };
  if (code === 0x30) return { type: 'key', index: 7, down };
  if (code === 0x31) return { type: 'key', index: 8, down };
  if (code === 0x33) return { type: 'encoderPress', index: 0, down };
  if (code === 0x35) return { type: 'encoderPress', index: 1, down };
  if (code === 0x34) return { type: 'encoderPress', index: 2, down };
  if (code === 0x90) return { type: 'encoderTwist', index: 0, delta: -1 };
  if (code === 0x91) return { type: 'encoderTwist', index: 0, delta: 1 };
  if (code === 0x50) return { type: 'encoderTwist', index: 1, delta: -1 };
  if (code === 0x51) return { type: 'encoderTwist', index: 1, delta: 1 };
  if (code === 0x60) return { type: 'encoderTwist', index: 2, delta: -1 };
  if (code === 0x61) return { type: 'encoderTwist', index: 2, delta: 1 };
  return null;
}

/** The button that changed in a state report, or null when nothing changed. */
function changed(states: number[], previous: number[]): Array<{ index: number; down: boolean }> {
  const events: Array<{ index: number; down: boolean }> = [];
  for (let index = 0; index < states.length; index += 1) {
    const down = states[index] === 1;
    const was = previous[index] === 1;
    if (down !== was) events.push({ index, down });
  }
  return events;
}

/**
 * Reads one report from an Elgato deck. A report can carry several buttons at
 * once, so the caller gets every button that reports its state; the deck layer
 * drops the repeats.
 */
function decodeElgato(model: DeckModel, data: Buffer | Uint8Array): DeckInput[] {
  if (data.length < 4 || data[0] !== 0x01) return [];
  const command = data[1];

  if (model.protocol === 'elgato-mini') {
    const count = Math.min(model.keys, data.length - 1);
    const states = Array.from({ length: count }, (_, index) => data[1 + index] ?? 0);
    return changed(states, new Array(count).fill(0)).map((event) => ({
      type: 'key' as const,
      index: event.index,
      down: event.down,
    }));
  }

  if (command === 0x00) {
    const length = data[2] | (data[3] << 8);
    const count = Math.min(length, data.length - 4);
    const states = Array.from({ length: count }, (_, index) => data[4 + index] ?? 0);
    const events: DeckInput[] = [];
    if (model.pedals > 0) {
      for (let index = 0; index < model.pedals && index < count; index += 1) {
        if (states[index] !== 0 && states[index] !== 1) continue;
        events.push({ type: 'pedal', index, down: states[index] === 1 });
      }
      return events;
    }
    const buttons = Math.min(model.keys + model.side, count);
    for (let index = 0; index < buttons; index += 1) {
      if (states[index] !== 0 && states[index] !== 1) continue;
      events.push({ type: 'key', index, down: states[index] === 1 });
    }
    // Neo has two touch points right after the keys.
    for (let point = 0; point < model.strip; point += 1) {
      const index = model.keys + model.side + point;
      if (index < count && states[index] === 1) events.push({ type: 'stripTap', index: point });
    }
    return events;
  }

  if (command === 0x02 && model.strip > 0) {
    // Touch strip: a tap carries the x position on the strip.
    const kind = data[4];
    if (kind !== 0x01 && kind !== 0x02) return [];
    const x = data[6] | (data[7] << 8);
    const width = 800;
    const segment = Math.max(0, Math.min(model.strip - 1, Math.floor((x / width) * model.strip)));
    return [{ type: 'stripTap', index: segment }];
  }

  if (command === 0x03 && model.encoders > 0) {
    const kind = data[4];
    const values = Array.from({ length: model.encoders }, (_, index) => data[5 + index] ?? 0);
    if (kind === 0x00) {
      return values.map((value, index) => ({
        type: 'encoderPress' as const,
        index,
        down: value === 1,
      }));
    }
    if (kind === 0x01) {
      const turns: DeckInput[] = [];
      values.forEach((value, index) => {
        if (value === 0) return;
        turns.push({ type: 'encoderTwist', index, delta: value > 127 ? value - 256 : value });
      });
      return turns;
    }
  }
  return [];
}

/** Reads one report. Everything that is not a full button report gives an empty list. */
export function decodeDeckReports(model: DeckModel, data: Buffer | Uint8Array): DeckInput[] {
  if (!data || !data.length) return [];
  if (model.protocol === 'streamdock') {
    const input = decodeStreamdock(data);
    return input ? [input] : [];
  }
  return decodeElgato(model, data);
}

/** One report, when the model sends one button per report. */
export function decodeDeckReport(model: DeckModel, data: Buffer | Uint8Array): DeckInput | null {
  return decodeDeckReports(model, data)[0] ?? null;
}
