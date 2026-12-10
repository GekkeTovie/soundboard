// One test per model: the grid it draws and the picture it takes. Only the
// AKP03E is marked as tested on real hardware; every other model rests on the
// protocol notes named in its own row.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import test from 'node:test';

const require = createRequire(import.meta.url);
const {
  DECK_MODELS,
  DEFAULT_MODEL_ID,
  defaultModel,
  findDeckModel,
  modelById,
  modelInfo,
} = require('../dist/electron/deck-models.js');
const { imageWrites, initWrites } = require('../dist/electron/deck-protocol.js');
const { shapeOf } = require('../dist/electron/deck-actions.js');
const { createDeck } = require('../dist/electron/deck.js');
const { bmpFromBgra } = require('../dist/electron/deck-image.js');
const { layoutFor, tilesOf } = await import('../dist/renderer/deck-layout.js');

const JPEG = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsL';

test('only the deck that is on this computer is marked as tested', () => {
  const tested = DECK_MODELS.filter((model) => model.tested).map((model) => model.id);
  assert.deepEqual(tested, ['ajazz-akp03e']);
});

test('every model names where its numbers come from', () => {
  for (const model of DECK_MODELS) {
    assert.ok(model.source.length > 10, `${model.name} names a source`);
    assert.ok(model.note.length > 5, `${model.name} has a note for the page`);
    assert.ok(['jpeg', 'bmp', 'none'].includes(model.format), `${model.name} format`);
    assert.ok([0, 90, 180, 270].includes(model.rotation), `${model.name} rotation`);
  }
  assert.equal(defaultModel().id, DEFAULT_MODEL_ID);
  assert.equal(modelById('nope'), null);
  assert.equal(findDeckModel(0x0fd9, 0x0080)?.id, 'elgato-mk2');
});

test('a model with keys fills its whole grid', () => {
  for (const model of DECK_MODELS) {
    if (!model.keys) continue;
    assert.equal(
      model.keys % model.cols,
      0,
      `${model.name}: ${model.keys} keys do not fill ${model.cols} columns`,
    );
    assert.equal(model.keys / model.cols, model.rows, `${model.name} rows`);
  }
});

test('a model with a screen has a picture size, one without has none', () => {
  for (const model of DECK_MODELS) {
    if (model.keys > 0) {
      assert.ok(model.image >= 60 && model.image <= 200, `${model.name} picture ${model.image}`);
      assert.notEqual(model.format, 'none', `${model.name} needs a picture format`);
    } else {
      assert.equal(model.image, 0, `${model.name} has no screen`);
      assert.equal(model.format, 'none');
    }
  }
});

// --------------------------------------------------------- one test per model

for (const model of DECK_MODELS) {
  test(`${model.name}: its grid, its picture size and one image write`, () => {
    const info = modelInfo(model);
    const tiles = layoutFor(info);
    const total = model.keys + model.side + model.encoders + model.strip + model.pedals;
    assert.equal(tiles.length, total, 'every control is drawn');
    assert.equal(tilesOf(tiles, 'key').length, model.keys);
    assert.equal(tilesOf(tiles, 'side').length, model.side);
    assert.equal(tilesOf(tiles, 'encoder').length, model.encoders);
    assert.equal(tilesOf(tiles, 'strip').length, model.strip);
    assert.equal(tilesOf(tiles, 'pedal').length, model.pedals);

    const state = shapeOf(model);
    assert.deepEqual(state, {
      keys: model.keys,
      side: model.side,
      encoders: model.encoders,
      strip: model.strip,
      pedals: model.pedals,
    });

    if (model.keys > 0) {
      const payload = Buffer.alloc(model.format === 'bmp' ? model.image * model.image * 3 : 1500, 4);
      const writes = imageWrites(model, 0, payload);
      assert.ok(writes.length >= 1, 'the picture goes out');
      const expected = model.protocol === 'streamdock' ? model.packetSize + 1 : model.packetSize;
      for (const write of writes) assert.equal(write.data.length, expected, 'one write size');
    }

    // The handshake never throws, and every write has a size the model knows.
    for (const write of initWrites(model)) {
      assert.ok(write.data.length > 0);
      if (model.protocol === 'streamdock') assert.equal(write.data.length, model.packetSize + 1);
    }
  });

  test(`${model.name}: the deck is recognised by its ids`, () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sidetone-model-'));
    const info = {
      vendorId: model.vendorId,
      productId: model.productId,
      usagePage: model.control?.usagePage,
      usage: model.control?.usage,
      path: 'fake',
      serialNumber: 'TEST',
    };
    const writes = [];
    const handle = {
      write(data) {
        writes.push(Buffer.from(data));
        return data.length;
      },
      sendFeatureReport(data) {
        writes.push(Buffer.from(data));
        return data.length;
      },
      close() {},
      on() {},
      removeAllListeners() {},
    };
    const deck = createDeck({
      userData: root,
      log: () => {},
      onState: () => {},
      onAction: () => {},
      hid: {
        devices: () => [info],
        HID: function FakeHid() {
          return handle;
        },
      },
      vendorRunning: () => false,
      encodePicture: () => Buffer.alloc(1024, 2),
    });

    const snapshot = deck.setEnabled(true);
    assert.equal(snapshot.status, 'connected', `${model.name} is recognised`);
    assert.equal(snapshot.model.id, model.id);
    assert.equal(snapshot.model.tested, model.tested);
    assert.equal(snapshot.chosen, false, 'found on the cable, not chosen by hand');
    assert.equal(snapshot.slots.length, model.keys, 'one slot per screen key');
    assert.equal(snapshot.encoders.length, model.encoders);
    assert.equal(snapshot.pedals.length, model.pedals);
    if (model.protocol !== 'elgato-original') assert.ok(writes.length > 0, 'the deck is greeted');

    if (model.keys > 0) {
      deck.pushImage(0, JPEG);
      assert.ok(writes.length > 0, 'a picture goes out');
    }
    deck.shutdown();
    fs.rmSync(root, { recursive: true, force: true });
  });
}

test('a model can be shown without a deck, and the state follows it', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sidetone-model-'));
  const deck = createDeck({
    userData: root,
    log: () => {},
    onState: () => {},
    onAction: () => {},
    hid: { devices: () => [], HID: function FakeHid() {} },
    vendorRunning: () => false,
  });

  deck.setControl('key', 0, 'first');
  const shown = deck.setModel('elgato-xl');
  assert.equal(shown.model.id, 'elgato-xl');
  assert.equal(shown.model.keys, 32);
  assert.equal(shown.slots.length, 32, 'an XL has 32 slots');
  assert.equal(shown.slots[0], 'first', 'an assignment that fits is kept');
  assert.equal(shown.chosen, true, 'chosen by hand, not found');

  deck.setControl('key', 31, 'last');
  assert.equal(deck.snapshot().slots[31], 'last');

  const back = deck.setModel('ajazz-akp03e');
  assert.equal(back.slots.length, 6);
  assert.deepEqual(back.slots, ['first', '', '', '', '', '']);
  deck.shutdown();
  fs.rmSync(root, { recursive: true, force: true });
});

test('a BMP picture is a real BMP, bottom row first', () => {
  const width = 2;
  const height = 2;
  const bgra = Buffer.from([
    1, 2, 3, 255, 4, 5, 6, 255, // top row: blue, green
    7, 8, 9, 255, 10, 11, 12, 255, // bottom row
  ]);
  const bmp = bmpFromBgra(bgra, width, height);
  assert.equal(bmp.subarray(0, 2).toString('latin1'), 'BM');
  assert.equal(bmp.length, 54 + 8 * height, '2 pixels of 3 bytes, padded to four');
  assert.deepEqual([...bmp.subarray(54, 60)], [7, 8, 9, 10, 11, 12], 'the bottom row comes first');
  assert.deepEqual([...bmp.subarray(62, 68)], [1, 2, 3, 4, 5, 6], 'the top row is written last');
  assert.throws(() => bmpFromBgra(Buffer.alloc(4), 0, 1), /positive/);
});
