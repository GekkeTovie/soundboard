// The drawing on the Deck page: every control in its real place for every model,
// and a click on a tile that leads to the picker of that same control.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';

const require = createRequire(import.meta.url);
const { DECK_MODELS } = require('../dist/electron/deck-models.js');
const {
  controlId,
  layoutFor,
  pickerSelector,
  tileJob,
  tileLabel,
  tilesOf,
} = await import('../dist/renderer/deck-layout.js');

const info = (id) => DECK_MODELS.find((model) => model.id === id);
const akp = info('ajazz-akp03e');
const xl = info('elgato-xl');
const plus = info('elgato-plus');
const pedal = info('elgato-pedal');

test('the drawing carries every control of the AKP03E exactly once', () => {
  const tiles = layoutFor(akp);
  assert.equal(tiles.length, 12, 'six keys, three side keys and three encoders');
  assert.equal(new Set(tiles.map((tile) => tile.control)).size, 12, 'no control is drawn twice');
  assert.deepEqual(tilesOf(tiles, 'key').map((tile) => tile.index), [0, 1, 2, 3, 4, 5]);
  assert.deepEqual(tilesOf(tiles, 'side').map((tile) => tile.index), [0, 1, 2]);
  assert.deepEqual(tilesOf(tiles, 'encoder').map((tile) => tile.index), [0, 1, 2]);
});

test('the six screen keys sit in two rows of three', () => {
  assert.deepEqual(
    tilesOf(layoutFor(akp), 'key').map((tile) => [tile.row, tile.column]),
    [
      [0, 0],
      [0, 1],
      [0, 2],
      [1, 0],
      [1, 1],
      [1, 2],
    ],
  );
});

test('the side keys are a column on the left and the encoders sit under the keys', () => {
  const tiles = layoutFor(akp);
  assert.deepEqual(
    tilesOf(tiles, 'side').map((tile) => [tile.row, tile.column]),
    [
      [0, -1],
      [1, -1],
      [2, -1],
    ],
  );
  assert.deepEqual(
    tilesOf(tiles, 'encoder').map((tile) => [tile.row, tile.column]),
    [
      [2, 0],
      [2, 1],
      [2, 2],
    ],
  );
});

test('an XL draws 32 keys in eight columns', () => {
  const keys = tilesOf(layoutFor(xl), 'key');
  assert.equal(keys.length, 32);
  assert.equal(keys[0].row, 0);
  assert.equal(keys[0].column, 0);
  assert.equal(keys[7].row, 0);
  assert.equal(keys[7].column, 7);
  assert.equal(keys[8].row, 1);
  assert.equal(keys[31].row, 3);
  assert.equal(keys[31].column, 7);
});

test('a Plus draws four dials and a strip in four parts', () => {
  const tiles = layoutFor(plus);
  assert.equal(tilesOf(tiles, 'key').length, 8);
  assert.deepEqual(tilesOf(tiles, 'encoder').map((tile) => tile.column), [0, 1, 2, 3]);
  assert.deepEqual(tilesOf(tiles, 'strip').map((tile) => tile.column), [0, 1, 2, 3]);
  assert.equal(tilesOf(tiles, 'strip')[0].row, 3, 'the strip sits under the keys and the dials');
  assert.equal(tileLabel('strip', 2), 'Strip 3');
});

test('a Pedal draws three pedals and no keys', () => {
  const tiles = layoutFor(pedal);
  assert.equal(tilesOf(tiles, 'key').length, 0);
  assert.deepEqual(tilesOf(tiles, 'pedal').map((tile) => tile.label), ['Pedal 1', 'Pedal 2', 'Pedal 3']);
});

test('every model fits its own grid', () => {
  for (const model of DECK_MODELS) {
    const tiles = layoutFor(model);
    const total = model.keys + model.side + model.encoders + model.strip + model.pedals;
    assert.equal(tiles.length, total, `${model.name} draws every control`);
    for (const tile of tilesOf(tiles, 'key')) {
      assert.ok(tile.row >= 0 && tile.row < Math.max(1, model.rows), `${model.name} key row`);
      assert.ok(tile.column >= 0 && tile.column < Math.max(1, model.cols), `${model.name} key column`);
    }
  }
});

test('a tile is called the same as its list row', () => {
  assert.equal(controlId('key', 3), 'key-3');
  assert.equal(controlId('side', 1), 'side-1');
  assert.equal(controlId('encoder', 2), 'encoder-2');
  assert.equal(tileLabel('key', 4), 'Key 5');
  assert.equal(tileLabel('side', 1), 'Side key ⌂');
  assert.equal(tileLabel('encoder', 0), 'Encoder 1 press');
  assert.equal(tileLabel('pedal', 1), 'Pedal 2');
  assert.equal(tileJob('side', 1), 'stops every sound');
  assert.equal(tileJob('key', 0), '', 'a key has no other job');
});

test('a click on a tile points at the picker of that same control', () => {
  const tile = tilesOf(layoutFor(akp), 'key')[3];
  assert.equal(pickerSelector(tile), '[data-control="key-3"]');

  // The page and the list agree on the name.
  const source = readFileSync(new URL('../src/deck.ts', import.meta.url), 'utf8');
  assert.match(source, /pick\.dataset\.control = controlId\(kind, index\)/);
  assert.match(source, /root\.querySelector<HTMLSelectElement>\(pickerSelector\(tile\)\)/);
});

test('the built page draws the deck the model reports and lights up what plays', () => {
  const deck = readFileSync(new URL('../dist/renderer/deck.js', import.meta.url), 'utf8');
  for (const part of ['deckMap', 'deckMapKeys', 'deckMapSide', 'deckMapEncoders', 'deckTilePlaying']) {
    assert.ok(deck.includes(part), `${part} is in the built page`);
  }
  assert.ok(deck.includes('showPicker'), 'a click opens the real picker');
  assert.ok(deck.includes('contextmenu'), 'a right-click clears the assignment');
  assert.ok(deck.includes('The deck in front of you'), 'the drawing has its own heading');
  assert.ok(deck.includes('setDeckModel'), 'the page can show another model');
});
