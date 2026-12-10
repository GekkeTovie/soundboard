/**
 * What a press on the deck does. Kept apart from the hardware and from
 * Electron, so both can be tested on their own.
 *
 * Every control can carry a sound: the screen keys, the buttons beside them, the
 * encoder presses, the touch strip parts and the pedals. A control with no sound
 * keeps its normal job (pointing at a slot, stopping everything, the volume).
 *
 * Which controls exist comes from the model table, so an XL has 32 key slots and
 * a Pedal has three pedals and nothing else.
 */
import { defaultModel, type DeckModel } from './deck-models.js';
import type { DeckInput } from './deck-protocol.js';

export type DeckVolumeTarget = 'sounds' | 'master';

export type DeckControlKind = 'key' | 'side' | 'encoder' | 'strip' | 'pedal';

/** How many controls of each kind the deck in hand has. */
export type DeckShape = {
  keys: number;
  side: number;
  encoders: number;
  strip: number;
  pedals: number;
};

export function shapeOf(model: DeckModel): DeckShape {
  return {
    keys: model.keys,
    side: model.side,
    encoders: model.encoders,
    strip: model.strip,
    pedals: model.pedals,
  };
}

export type DeckAction =
  | { type: 'press'; control: string; soundId: string }
  | { type: 'release'; control: string }
  /** One short play, for a touch on the strip: no hold, no repeat. */
  | { type: 'tap'; control: string; soundId: string }
  | { type: 'stopAll' }
  | { type: 'volume'; target: DeckVolumeTarget; delta: number }
  | { type: 'mute'; target: DeckVolumeTarget }
  | { type: 'select'; slot: number };

export type DeckState = {
  version: number;
  /** The user switched the deck on for Sidetone. */
  enabled: boolean;
  /** The model the page shows and the deck talks to, by id. */
  model: string;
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
  /** The slot the side buttons and the middle encoder point at. */
  selected: number;
  /** How often a held control starts its sound again, in milliseconds. */
  repeatMs: number;
};

export const DECK_STATE_VERSION = 4;
export const DECK_REPEAT_MS = 150;
export const MIN_REPEAT_MS = 80;
export const MAX_REPEAT_MS = 1000;

const CONTROL_FIELD: Record<DeckControlKind, 'slots' | 'side' | 'encoders' | 'strip' | 'pedals'> = {
  key: 'slots',
  side: 'side',
  encoder: 'encoders',
  strip: 'strip',
  pedal: 'pedals',
};

function blanks(count: number): string[] {
  return Array.from({ length: Math.max(0, count) }, () => '');
}

/** A repeat tempo from the file or from the page, kept in a usable range. */
export function clampRepeatMs(value: unknown): number {
  const ms = Math.trunc(Number(value));
  if (!Number.isFinite(ms)) return DECK_REPEAT_MS;
  return Math.min(MAX_REPEAT_MS, Math.max(MIN_REPEAT_MS, ms));
}

export function defaultDeckState(model: DeckModel = defaultModel()): DeckState {
  return {
    version: DECK_STATE_VERSION,
    enabled: false,
    model: model.id,
    slots: blanks(model.keys),
    side: blanks(model.side),
    encoders: blanks(model.encoders),
    strip: blanks(model.strip),
    pedals: blanks(model.pedals),
    selected: 0,
    repeatMs: DECK_REPEAT_MS,
  };
}

function readList(value: unknown, count: number): string[] {
  return Array.from({ length: count }, (_, index) => {
    const entry = Array.isArray(value) ? value[index] : undefined;
    return typeof entry === 'string' ? entry.trim() : '';
  });
}

/** Gives every list the length the model asks for, and keeps what still fits. */
export function resizeState(state: DeckState, shape: DeckShape): DeckState {
  return {
    ...state,
    slots: readList(state.slots, shape.keys),
    side: readList(state.side, shape.side),
    encoders: readList(state.encoders, shape.encoders),
    strip: readList(state.strip, shape.strip),
    pedals: readList(state.pedals, shape.pedals),
    selected: Math.min(Math.max(0, shape.keys - 1), Math.max(0, Math.trunc(state.selected))),
  };
}

/**
 * Never trusts the file: a broken or older deck.json still gives every control.
 * A version 3 file has no model name; its six keys, three side keys and three
 * encoders move into the default model unchanged.
 */
export function normalizeDeckState(input: unknown, fallback: DeckModel = defaultModel()): DeckState {
  const value = (input ?? {}) as Partial<DeckState>;
  const modelId = typeof value.model === 'string' ? value.model : fallback.id;
  const selected = Math.trunc(Number(value.selected));
  const keys = (list: unknown, count: number) => readList(list, count);
  return {
    version: DECK_STATE_VERSION,
    enabled: value.enabled === true,
    model: modelId,
    slots: keys(value.slots, fallback.keys),
    side: keys(value.side, fallback.side),
    encoders: keys(value.encoders, fallback.encoders),
    strip: keys(value.strip, fallback.strip),
    pedals: keys(value.pedals, fallback.pedals),
    selected: Number.isFinite(selected)
      ? Math.min(Math.max(0, fallback.keys - 1), Math.max(0, selected))
      : 0,
    repeatMs: clampRepeatMs(value.repeatMs),
  };
}

export function isControlKind(value: unknown): value is DeckControlKind {
  return (
    value === 'key' ||
    value === 'side' ||
    value === 'encoder' ||
    value === 'strip' ||
    value === 'pedal'
  );
}

/** The shape of the model this app was built for; a caller without a deck gets that. */
export const DEFAULT_SHAPE: DeckShape = shapeOf(defaultModel());

export function controlCount(kind: DeckControlKind, shape: DeckShape = DEFAULT_SHAPE): number {
  if (kind === 'key') return shape.keys;
  if (kind === 'side') return shape.side;
  if (kind === 'encoder') return shape.encoders;
  if (kind === 'strip') return shape.strip;
  return shape.pedals;
}

export function controlSound(
  state: DeckState,
  kind: DeckControlKind,
  index: number,
  shape: DeckShape = DEFAULT_SHAPE,
): string {
  if (!isControlKind(kind)) return '';
  if (!Number.isInteger(index) || index < 0 || index >= controlCount(kind, shape)) return '';
  return state[CONTROL_FIELD[kind]][index] ?? '';
}

/** One control's sound, as a new state. An unknown control changes nothing. */
export function setControlSound(
  state: DeckState,
  kind: DeckControlKind,
  index: number,
  soundId: string,
  shape: DeckShape = DEFAULT_SHAPE,
): DeckState {
  if (!isControlKind(kind)) return state;
  if (!Number.isInteger(index) || index < 0 || index >= controlCount(kind, shape)) return state;
  const field = CONTROL_FIELD[kind];
  const list = [...state[field]];
  list[index] = typeof soundId === 'string' ? soundId.trim() : '';
  return { ...state, [field]: list };
}

export function slotSound(state: DeckState, slot: number): string {
  return state.slots[slot] ?? '';
}

function wrapSlot(slot: number, shape: DeckShape): number {
  const count = Math.max(1, shape.keys);
  return ((slot % count) + count) % count;
}

export function nextSlot(slot: number, delta: number, shape: DeckShape = DEFAULT_SHAPE): number {
  return wrapSlot(slot + delta, shape);
}

/** A stable name for one control, so a release finds its own hold again. */
export function controlName(kind: DeckControlKind, index: number): string {
  return `${kind}-${index}`;
}

function keyAction(
  kind: DeckControlKind,
  index: number,
  state: DeckState,
  shape: DeckShape,
): DeckAction | null {
  const soundId = controlSound(state, kind, index, shape);
  if (soundId) return { type: 'press', control: controlName(kind, index), soundId };
  return null;
}

function keyRelease(kind: DeckControlKind, index: number, state: DeckState, shape: DeckShape): DeckAction | null {
  const soundId = controlSound(state, kind, index, shape);
  return soundId ? { type: 'release', control: controlName(kind, index) } : null;
}

/**
 * The layout, in one place:
 *
 *   screen key n     play the sound on that key, and stop it on the next press
 *   side key 1       its sound, or point at the previous slot
 *   side key 2       its sound, or stop every sound
 *   side key 3       its sound, or point at the next slot
 *   encoder 1 twist  sounds volume
 *   encoder 1 press  its sound, or mute the sounds volume
 *   encoder 2 twist  point at the next or previous slot
 *   encoder 2 press  its sound, or play or stop the slot it points at
 *   encoder 3 twist  master volume
 *   encoder 3 press  its sound, or mute the master volume
 *   strip part n     its sound, played once per touch
 *   pedal n          its sound, held like a key
 *
 * A control with a sound sends a press and a release; the window repeats the
 * sound while the control stays down and stops it on the next press.
 */
export function actionForInput(
  input: DeckInput,
  state: DeckState,
  shape: DeckShape = DEFAULT_SHAPE,
): DeckAction | null {
  if (input.type === 'pedal') {
    return input.down
      ? keyAction('pedal', input.index, state, shape)
      : keyRelease('pedal', input.index, state, shape);
  }

  if (input.type === 'stripTap') {
    const soundId = controlSound(state, 'strip', input.index, shape);
    return soundId ? { type: 'tap', control: controlName('strip', input.index), soundId } : null;
  }

  if (input.type === 'key') {
    const isScreenKey = input.index < shape.keys;
    const sideIndex = input.index - shape.keys;
    const isSide = !isScreenKey && sideIndex < shape.side;
    if (!isScreenKey && !isSide) return null;
    const kind: DeckControlKind = isScreenKey ? 'key' : 'side';
    const index = isScreenKey ? input.index : sideIndex;
    if (!input.down) return keyRelease(kind, index, state, shape);
    const press = keyAction(kind, index, state, shape);
    if (press) return press;
    if (!isSide) return null;
    if (index === 0) return { type: 'select', slot: nextSlot(state.selected, -1, shape) };
    if (index === 1) return { type: 'stopAll' };
    if (index === 2) return { type: 'select', slot: nextSlot(state.selected, 1, shape) };
    return null;
  }

  if (input.type === 'encoderTwist') {
    if (input.index === 0) return { type: 'volume', target: 'sounds', delta: input.delta };
    if (input.index === 1) return { type: 'select', slot: nextSlot(state.selected, input.delta, shape) };
    if (input.index === 2) return { type: 'volume', target: 'master', delta: input.delta };
    return null;
  }

  // The middle encoder falls back to the slot it points at.
  const fallback = input.index === 1 ? slotSound(state, state.selected) : '';
  const soundId = controlSound(state, 'encoder', input.index, shape) || fallback;
  if (!input.down) {
    return soundId ? { type: 'release', control: controlName('encoder', input.index) } : null;
  }
  if (soundId) return { type: 'press', control: controlName('encoder', input.index), soundId };
  if (input.index === 0) return { type: 'mute', target: 'sounds' };
  if (input.index === 2) return { type: 'mute', target: 'master' };
  return null;
}
