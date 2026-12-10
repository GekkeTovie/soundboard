// The wire formats: one family per protocol, each with its own packet shape.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';

const require = createRequire(import.meta.url);
const {
  clearWrites,
  commitWrites,
  decodeDeckReport,
  decodeDeckReports,
  imageWrites,
  initWrites,
  brightnessWrites,
} = require('../dist/electron/deck-protocol.js');
const { DECK_MODELS, findDeckModel, modelById } = require('../dist/electron/deck-models.js');

const akp = modelById('ajazz-akp03e');
const mk2 = modelById('elgato-mk2');
const plus = modelById('elgato-plus');
const mini = modelById('elgato-mini');
const original = modelById('elgato-original');
const pedal = modelById('elgato-pedal');

const text = (buffer, from, to) => buffer.subarray(from, to).toString('latin1');

test('the AKP03E is the model for 0300:3002', () => {
  const found = findDeckModel(0x0300, 0x3002);
  assert.equal(found?.id, 'ajazz-akp03e');
  assert.equal(found.keys, 6);
  assert.equal(found.side, 3);
  assert.equal(found.encoders, 3);
  assert.equal(found.packetSize, 1024);
  assert.equal(found.rotation, 90);
  assert.equal(findDeckModel(0x1234, 0x5678), null);
});

test('the table has no double ids, except where two models really share one', () => {
  const seen = new Map();
  for (const model of DECK_MODELS) {
    const key = `${model.vendorId}:${model.productId}`;
    const other = seen.get(key);
    assert.equal(other, undefined, `${model.name} and ${other} claim ${key}`);
    seen.set(key, model.name);
  }
});

// ------------------------------------------------------------- streamdock

test('a streamdock write is report id 0 plus the padded packet', () => {
  assert.equal(akp.packetSize, 1024);
  for (const write of [...initWrites(akp), ...brightnessWrites(akp, 50), ...commitWrites(akp)]) {
    assert.equal(write.kind, 'output');
    assert.equal(write.data.length, 1025);
    assert.equal(write.data[0], 0);
    assert.equal(text(write.data, 1, 4), 'CRT');
  }
  assert.equal(brightnessWrites(akp, 80)[0].data[11], 80);
  assert.equal(brightnessWrites(akp, 480)[0].data[11], 100, 'clamped to 100');
});

test('a streamdock image is one header plus 1024-byte parts, then a commit', () => {
  const writes = imageWrites(akp, 2, Buffer.alloc(1021, 7));
  assert.equal(writes.length, 2, 'header and one part');
  assert.equal(text(writes[0].data, 6, 9), 'BAT');
  assert.equal((writes[0].data[11] << 8) | writes[0].data[12], 1021);
  assert.equal(writes[0].data[13], 3, 'the key is sent as key + 1');
  assert.equal(writes[1].data.length, 1025);
  assert.equal(commitWrites(akp)[0].data.subarray(6, 9).toString('latin1'), 'STP');

  const big = imageWrites(akp, 0, Buffer.alloc(3000, 1));
  assert.equal(big.length, 4, 'header and three parts');
  assert.equal(clearWrites(akp, 4)[0].data[12], 5, 'a clear names the key');
  assert.equal(clearWrites(akp)[0].data[12], 0xff, 'or the whole panel');
});

// ----------------------------------------------------------------- elgato

test('an Elgato image write is report 0x02 with an 8-byte header', () => {
  const writes = imageWrites(mk2, 7, Buffer.alloc(900, 3));
  assert.equal(writes.length, 1);
  const data = writes[0].data;
  assert.equal(data.length, 1024, 'one full report, report id included');
  assert.equal(data[0], 0x02);
  assert.equal(data[1], 0x07, 'key image command');
  assert.equal(data[2], 7, 'key index');
  assert.equal(data[3], 1, 'the last chunk is marked');
  assert.equal(data.readUInt16LE(4), 900, 'chunk size');
  assert.equal(data.readUInt16LE(6), 0, 'chunk number');
  assert.equal(data[8], 3, 'the picture starts right after the header');

  const two = imageWrites(mk2, 0, Buffer.alloc(1500, 1));
  assert.equal(two.length, 2, '1500 bytes do not fit one write');
  assert.equal(two[0].data[3], 0, 'the first part is not the last');
  assert.equal(two[1].data.readUInt16LE(6), 1, 'the second part is numbered');
  assert.equal(two[1].data.readUInt16LE(4), 484);
});

test('Elgato brightness is a feature report of 32 bytes', () => {
  const [write] = brightnessWrites(mk2, 80);
  assert.equal(write.kind, 'feature');
  assert.equal(write.data.length, 32);
  assert.deepEqual([...write.data.subarray(0, 3)], [0x03, 0x08, 80]);
});

test('an Elgato model needs no commit and no clear command', () => {
  assert.deepEqual(commitWrites(mk2), []);
  assert.deepEqual(clearWrites(mk2), []);
});

test('a Mini picture is a BMP behind a 16-byte header', () => {
  const writes = imageWrites(mini, 1, Buffer.alloc(1008, 9));
  assert.equal(writes.length, 1);
  const data = writes[0].data;
  assert.equal(data.length, 1024);
  assert.equal(data[0], 0x02);
  assert.equal(data[1], 0x01);
  assert.equal(data[4], 1, 'show this picture now');
  assert.equal(data[5], 1, 'key index');
  assert.equal(data[16], 9, 'the picture starts at byte 16');

  const [brightness] = brightnessWrites(mini, 40);
  assert.equal(brightness.kind, 'feature');
  assert.deepEqual([...brightness.data.subarray(0, 6)], [0x05, 0x55, 0xaa, 0xd1, 0x01, 40]);
});

test('the 2017 deck takes a two-part write of 8191 bytes', () => {
  const writes = imageWrites(original, 3, Buffer.alloc(16000, 1));
  assert.equal(writes.length, 2);
  assert.equal(writes[0].data.length, 8191);
  assert.equal(writes[0].data[2], 1, 'part one');
  assert.equal(writes[1].data[2], 2, 'part two');
  assert.equal(writes[0].data[5], 4, 'the key is sent as key + 1');
  assert.equal(writes[1].data[4], 1, 'the last part says so');
});

test('a key without a screen is refused, and an empty picture too', () => {
  assert.throws(() => imageWrites(akp, 6, Buffer.from([1, 2, 3])), /no screen/);
  assert.throws(() => imageWrites(akp, 0, Buffer.alloc(0)), /empty/);
  assert.throws(() => imageWrites(pedal, 0, Buffer.from([1])), /no screen/, 'a pedal has no picture');
});

// ------------------------------------------------------------------ input

/** One "ACK" report from a streamdock deck. */
function ack(code, state = 1) {
  const data = Buffer.alloc(12);
  data[0] = 0x41;
  data[1] = 0x43;
  data[2] = 0x4b;
  data[9] = code;
  data[10] = state;
  return data;
}

/** One key-state report from an Elgato deck. */
function states(model, pressed) {
  const data = Buffer.alloc(4 + pressed.length);
  data[0] = 0x01;
  data[1] = 0x00;
  data.writeUInt16LE(pressed.length, 2);
  pressed.forEach((value, index) => {
    data[4 + index] = value ? 1 : 0;
  });
  return data;
}

test('the six screen keys, side keys and encoders of the AKP03E decode', () => {
  assert.deepEqual(decodeDeckReport(akp, ack(1)), { type: 'key', index: 0, down: true });
  assert.deepEqual(decodeDeckReport(akp, ack(6, 0)), { type: 'key', index: 5, down: false });
  assert.deepEqual(decodeDeckReport(akp, ack(0x25)), { type: 'key', index: 6, down: true });
  assert.deepEqual(decodeDeckReport(akp, ack(0x31)), { type: 'key', index: 8, down: true });
  assert.deepEqual(decodeDeckReport(akp, ack(0x33)), { type: 'encoderPress', index: 0, down: true });
  assert.deepEqual(decodeDeckReport(akp, ack(0x91)), { type: 'encoderTwist', index: 0, delta: 1 });
  assert.equal(decodeDeckReport(akp, ack(0x77)), null, 'unknown control');
  assert.equal(decodeDeckReport(akp, Buffer.alloc(12)), null, 'no ACK');
});

test('an Elgato key report gives every key that is down', () => {
  const fifteen = Array.from({ length: 15 }, (_, index) => index === 2 || index === 4);
  const events = decodeDeckReports(mk2, states(mk2, fifteen));
  assert.deepEqual(
    events.filter((event) => event.down),
    [
      { type: 'key', index: 2, down: true },
      { type: 'key', index: 4, down: true },
    ],
    'the deck sends its whole key state, so the deck layer drops the repeats',
  );
  assert.deepEqual(
    events.filter((event) => event.index === 2),
    [{ type: 'key', index: 2, down: true }],
    'a key that is not down reports nothing new',
  );

  const none = decodeDeckReports(mk2, states(mk2, new Array(15).fill(0)));
  assert.ok(none.every((event) => !event.down), 'every key is up');
});

test('a Plus dial presses, turns and taps the strip', () => {
  const dial = Buffer.alloc(14);
  dial[0] = 0x01;
  dial[1] = 0x03;
  dial[4] = 0x00; // button
  dial[5] = 0;
  dial[6] = 1;
  dial[7] = 0;
  dial[8] = 0;
  assert.deepEqual(
    decodeDeckReports(plus, dial).filter((event) => event.type === 'encoderPress' && event.down),
    [{ type: 'encoderPress', index: 1, down: true }],
  );

  const turn = Buffer.alloc(14);
  turn[0] = 0x01;
  turn[1] = 0x03;
  turn[4] = 0x01; // rotate
  turn[5] = 0xff; // one tick back
  turn[6] = 0x03; // three ticks on
  assert.deepEqual(decodeDeckReports(plus, turn), [
    { type: 'encoderTwist', index: 0, delta: -1 },
    { type: 'encoderTwist', index: 1, delta: 3 },
  ]);

  const tap = Buffer.alloc(14);
  tap[0] = 0x01;
  tap[1] = 0x02;
  tap[4] = 0x01; // tap
  tap.writeUInt16LE(430, 6);
  assert.deepEqual(decodeDeckReports(plus, tap), [{ type: 'stripTap', index: 2 }]);
});

test('a Mini report counts from the first byte after the report id', () => {
  const data = Buffer.alloc(65);
  data[0] = 0x01;
  data[1 + 3] = 1;
  assert.deepEqual(decodeDeckReports(mini, data), [{ type: 'key', index: 3, down: true }]);
});

test('a Pedal report gives the three pedals', () => {
  const data = Buffer.alloc(7);
  data[0] = 0x01;
  data[1] = 0x00;
  data.writeUInt16LE(3, 2);
  data[4] = 0;
  data[5] = 1;
  data[6] = 0;
  assert.deepEqual(
    decodeDeckReports(pedal, data).filter((event) => event.down),
    [{ type: 'pedal', index: 1, down: true }],
  );
});

test('a run of junk never becomes a press', () => {
  assert.deepEqual(decodeDeckReports(akp, Buffer.alloc(0)), []);
  assert.deepEqual(decodeDeckReports(akp, Buffer.from('hello there, not a report')), []);
  assert.deepEqual(decodeDeckReports(mk2, Buffer.from([0x02, 0x07, 0, 0])), []);
});
