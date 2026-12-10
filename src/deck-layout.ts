/**
 * Where each control sits on the drawing of the deck.
 *
 * The drawing follows the model table: the screen keys fill their own rows and
 * columns, the buttons beside the keys form a column on the left, and the
 * encoders, the touch strip and the pedals take a row each under the keys. The
 * numbers here are row and column on that drawing, so the page can place every
 * tile without a second description.
 */
import type { DeckModelInfo } from './types.js';

export type DeckControlKind = 'key' | 'side' | 'encoder' | 'strip' | 'pedal';

/** Where a control is drawn: one group per band of the drawing. */
export type DeckSection = 'side' | 'keys' | 'encoders' | 'strip' | 'pedals';

export type DeckTile = {
  kind: DeckControlKind;
  index: number;
  section: DeckSection;
  /** Row on the drawing, from the top. */
  row: number;
  /** Column on the drawing; the side buttons sit one column left of the keys. */
  column: number;
  /** The name the page and the deck state share, for example `key-3`. */
  control: string;
  /** What the tile and the list row are called. */
  label: string;
  /** The short mark on a control without a screen. */
  icon: string;
};

export const SIDE_LABELS = ['Side key ↑', 'Side key ⌂', 'Side key ↓'];
export const SIDE_ICONS = ['↑', '⌂', '↓'];
const SIDE_JOBS = ['points at the previous slot', 'stops every sound', 'points at the next slot'];
const ENCODER_JOBS = ['mutes the sounds volume', 'plays the pointed slot', 'mutes the master volume'];
const ENCODER_ICONS = ['①', '②', '③', '④'];

/** The same name the deck layer uses, so a tile and its row never drift apart. */
export function controlId(kind: DeckControlKind, index: number): string {
  return `${kind}-${index}`;
}

/** The picker of this control, in the list view below the drawing. */
export function pickerSelector(tile: DeckTile): string {
  return `[data-control="${tile.control}"]`;
}

export function tileLabel(kind: DeckControlKind, index: number): string {
  if (kind === 'key') return `Key ${index + 1}`;
  if (kind === 'side') return SIDE_LABELS[index] ?? `Side key ${index + 1}`;
  if (kind === 'encoder') return `Encoder ${index + 1} press`;
  if (kind === 'strip') return `Strip ${index + 1}`;
  return `Pedal ${index + 1}`;
}

export function tileIcon(kind: DeckControlKind, index: number): string {
  if (kind === 'side') return SIDE_ICONS[index] ?? '•';
  if (kind === 'encoder') return ENCODER_ICONS[index] ?? '◍';
  if (kind === 'strip') return '≡';
  if (kind === 'pedal') return '⏻';
  return '';
}

/** What a control does when it carries no sound. Empty when it has no other job. */
export function tileJob(kind: DeckControlKind, index: number): string {
  if (kind === 'side') return SIDE_JOBS[index] ?? '';
  if (kind === 'encoder') return ENCODER_JOBS[index] ?? '';
  return '';
}

/** The drawing for one model, in reading order: side, keys, encoders, strip, pedals. */
export function layoutFor(model: DeckModelInfo): DeckTile[] {
  const tiles: DeckTile[] = [];
  const cols = Math.max(1, model.cols);
  const rows = model.keys ? Math.max(1, model.rows) : 0;

  for (let index = 0; index < model.side; index += 1) {
    tiles.push({
      kind: 'side',
      index,
      section: 'side',
      row: index,
      column: -1,
      control: controlId('side', index),
      label: tileLabel('side', index),
      icon: tileIcon('side', index),
    });
  }

  for (let index = 0; index < model.keys; index += 1) {
    tiles.push({
      kind: 'key',
      index,
      section: 'keys',
      row: Math.floor(index / cols),
      column: index % cols,
      control: controlId('key', index),
      label: tileLabel('key', index),
      icon: '',
    });
  }

  for (let index = 0; index < model.encoders; index += 1) {
    tiles.push({
      kind: 'encoder',
      index,
      section: 'encoders',
      row: rows,
      column: index,
      control: controlId('encoder', index),
      label: tileLabel('encoder', index),
      icon: tileIcon('encoder', index),
    });
  }

  for (let index = 0; index < model.strip; index += 1) {
    tiles.push({
      kind: 'strip',
      index,
      section: 'strip',
      row: rows + 1,
      column: index,
      control: controlId('strip', index),
      label: tileLabel('strip', index),
      icon: tileIcon('strip', index),
    });
  }

  for (let index = 0; index < model.pedals; index += 1) {
    tiles.push({
      kind: 'pedal',
      index,
      section: 'pedals',
      row: rows + 2,
      column: index,
      control: controlId('pedal', index),
      label: tileLabel('pedal', index),
      icon: tileIcon('pedal', index),
    });
  }

  return tiles;
}

export function tilesOf(tiles: DeckTile[], kind: DeckControlKind): DeckTile[] {
  return tiles.filter((tile) => tile.kind === kind);
}
