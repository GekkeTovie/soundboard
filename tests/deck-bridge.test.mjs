import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import test from 'node:test';
import { WebSocket } from 'ws';

const require = createRequire(import.meta.url);
const { createDeckBridge } = require('../dist/electron/deck-bridge.js');

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function setup(options = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sidetone-bridge-'));
  const logs = [];
  const plays = [];
  const panics = [];
  const bridge = createDeckBridge({
    userData: root,
    log: (line) => logs.push(line),
    onPlaySound: (soundId) => plays.push(soundId),
    onPanic: () => panics.push(true),
    cueTimeoutMs: options.cueTimeoutMs ?? 150,
    ...options.extra,
  });
  return {
    root,
    bridge,
    logs,
    plays,
    panics,
    done: () => {
      bridge.close();
      fs.rmSync(root, { recursive: true, force: true });
    },
  };
}

function companion(url) {
  const ws = new WebSocket(url);
  const messages = [];
  const waiters = [];
  let cursor = 0;
  const flush = () => {
    for (let index = waiters.length - 1; index >= 0; index -= 1) {
      const waiter = waiters[index];
      const found = messages.slice(cursor).find(waiter.pred);
      if (!found) continue;
      cursor = messages.indexOf(found) + 1;
      waiters.splice(index, 1);
      clearTimeout(waiter.timer);
      waiter.resolve(found);
    }
  };
  ws.on('message', (data) => {
    try {
      messages.push(JSON.parse(data.toString()));
    } catch {
      /* ignore junk */
    }
    flush();
  });
  const opened = new Promise((resolve, reject) => {
    ws.once('open', resolve);
    ws.once('error', reject);
    ws.once('unexpected-response', (_req, res) => {
      reject(new Error(`HTTP ${res.statusCode}`));
    });
  });
  const next = (pred, ms = 1500) =>
    new Promise((resolve, reject) => {
      const waiter = { pred, resolve, reject, timer: null };
      waiter.timer = setTimeout(() => {
        const index = waiters.indexOf(waiter);
        if (index >= 0) waiters.splice(index, 1);
        reject(new Error(`timed out waiting for message; saw ${JSON.stringify(messages)}`));
      }, ms);
      waiters.push(waiter);
      flush();
    });
  return {
    ws,
    messages,
    opened,
    next,
    send: (message) => ws.send(JSON.stringify(message)),
    close: () => {
      try {
        ws.terminate();
      } catch {
        /* already gone */
      }
    },
  };
}

test('start writes the token file and rejects a wrong token', async () => {
  const { root, bridge, done } = setup();
  const { port, token } = await bridge.start();
  const file = path.join(root, 'deck-bridge.json');
  assert.ok(fs.existsSync(file), 'token file is written');
  const info = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(info.port, port);
  assert.equal(info.token, token);
  assert.equal(bridge.tokenPath(), file);

  const bad = companion(`ws://127.0.0.1:${port}/?token=wrong&role=camera-fx`);
  await assert.rejects(bad.opened, /HTTP 401/);
  bad.close();

  const good = companion(`ws://127.0.0.1:${port}/?token=${token}&role=camera-fx`);
  await good.opened;
  const welcome = await good.next((message) => message.type === 'welcome');
  assert.equal(welcome.version, 1);
  assert.equal(bridge.connectedClients(), 1);
  good.close();
  await delay(20);
  assert.equal(bridge.connectedClients(), 0);

  bridge.close();
  assert.equal(fs.existsSync(file), false, 'close removes the token file');
  done();
});

test('a press without a companion forwards immediately', async () => {
  const { bridge, done } = setup();
  await bridge.start();
  let calls = 0;
  bridge.handleDeckAction({ type: 'press', control: 'key-0', soundId: 'airhorn' }, () => {
    calls += 1;
  });
  assert.equal(calls, 1);
  done();
});

test('a press with a companion waits; unbound still lets the sound play', async () => {
  const { bridge, done } = setup();
  const { port, token } = await bridge.start();
  const client = companion(`ws://127.0.0.1:${port}/?token=${token}&role=camera-fx`);
  await client.opened;
  await client.next((message) => message.type === 'welcome');

  let calls = 0;
  bridge.handleDeckAction({ type: 'press', control: 'key-1', soundId: 'ding' }, () => {
    calls += 1;
  });
  const cue = await client.next((message) => message.type === 'deck-cue');
  assert.equal(cue.soundId, 'ding');
  assert.equal(cue.control, 'key-1');
  assert.equal(calls, 0, 'the press waits for the companion');

  client.send({ type: 'cue-result', id: cue.id, accepted: false, reason: 'unbound' });
  await delay(20);
  assert.equal(calls, 1, 'unbound plays normally');
  assert.equal(
    client.messages.some((message) => message.type === 'deck-go'),
    false,
  );
  client.close();
  done();
});

test('an accepted cue forwards once and sends deck-go', async () => {
  const { bridge, done } = setup();
  const { port, token } = await bridge.start();
  const client = companion(`ws://127.0.0.1:${port}/?token=${token}&role=camera-fx`);
  await client.opened;
  await client.next((message) => message.type === 'welcome');

  let calls = 0;
  bridge.handleDeckAction({ type: 'press', control: 'key-2', soundId: 'flash' }, () => {
    calls += 1;
  });
  const cue = await client.next((message) => message.type === 'deck-cue');
  client.send({ type: 'cue-result', id: cue.id, accepted: true });
  const go = await client.next((message) => message.type === 'deck-go');
  assert.equal(go.id, cue.id);
  assert.equal(calls, 1);
  client.send({ type: 'cue-result', id: cue.id, accepted: true });
  await delay(20);
  assert.equal(calls, 1, 'a duplicate answer cannot forward twice');
  client.close();
  done();
});

test('a blocked cue drops the press and its matching release', async () => {
  const { bridge, done } = setup();
  const { port, token } = await bridge.start();
  const client = companion(`ws://127.0.0.1:${port}/?token=${token}&role=camera-fx`);
  await client.opened;
  await client.next((message) => message.type === 'welcome');

  let presses = 0;
  let releases = 0;
  bridge.handleDeckAction({ type: 'press', control: 'key-3', soundId: 'flash' }, () => {
    presses += 1;
  });
  const cue = await client.next((message) => message.type === 'deck-cue');
  client.send({ type: 'cue-result', id: cue.id, accepted: false, reason: 'blocked' });
  await delay(20);
  assert.equal(presses, 0, 'blocked never plays the sound');
  bridge.handleDeckAction({ type: 'release', control: 'key-3' }, () => {
    releases += 1;
  });
  assert.equal(releases, 0, 'the release of the dropped press is dropped too');

  // The control works again on the next press.
  bridge.handleDeckAction({ type: 'press', control: 'key-3', soundId: 'ding' }, () => {
    presses += 1;
  });
  const second = await client.next((message) => message.type === 'deck-cue' && message.id !== cue.id);
  client.send({ type: 'cue-result', id: second.id, accepted: false, reason: 'unbound' });
  await delay(20);
  assert.equal(presses, 1);
  client.close();
  done();
});

test('a release while the cue is pending cancels both and never forwards', async () => {
  const { bridge, done } = setup({ cueTimeoutMs: 120 });
  const { port, token } = await bridge.start();
  const client = companion(`ws://127.0.0.1:${port}/?token=${token}&role=camera-fx`);
  await client.opened;
  await client.next((message) => message.type === 'welcome');

  let calls = 0;
  bridge.handleDeckAction({ type: 'press', control: 'key-4', soundId: 'flash' }, () => {
    calls += 1;
  });
  const cue = await client.next((message) => message.type === 'deck-cue');
  bridge.handleDeckAction({ type: 'release', control: 'key-4' }, () => {
    calls += 1;
  });
  const cancel = await client.next((message) => message.type === 'deck-cancel');
  assert.equal(cancel.id, cue.id);
  client.send({ type: 'cue-result', id: cue.id, accepted: true });
  await delay(180);
  assert.equal(calls, 0, 'neither the press nor the release was forwarded');
  client.close();
  done();
});

test('a cue timeout forwards the press normally', async () => {
  const { bridge, done } = setup({ cueTimeoutMs: 60 });
  const { port, token } = await bridge.start();
  const client = companion(`ws://127.0.0.1:${port}/?token=${token}&role=camera-fx`);
  await client.opened;
  await client.next((message) => message.type === 'welcome');

  let presses = 0;
  let releases = 0;
  bridge.handleDeckAction({ type: 'press', control: 'key-5', soundId: 'slow' }, () => {
    presses += 1;
  });
  await client.next((message) => message.type === 'deck-cue');
  await delay(110);
  assert.equal(presses, 1, 'a silent companion never swallows the sound');
  bridge.handleDeckAction({ type: 'release', control: 'key-5' }, () => {
    releases += 1;
  });
  assert.equal(releases, 1);
  client.close();
  done();
});

test('play-sound reaches the callback and stopAll broadcasts panic', async () => {
  const { bridge, plays, done } = setup();
  const { port, token } = await bridge.start();
  const client = companion(`ws://127.0.0.1:${port}/?token=${token}&role=camera-fx`);
  await client.opened;
  await client.next((message) => message.type === 'welcome');

  client.send({ type: 'play-sound', soundId: 'ding' });
  await delay(20);
  assert.deepEqual(plays, ['ding']);

  let calls = 0;
  bridge.handleDeckAction({ type: 'stopAll' }, () => {
    calls += 1;
  });
  assert.equal(calls, 1, 'stop all still reaches the window');
  const panic = await client.next((message) => message.type === 'panic');
  assert.equal(panic.type, 'panic');

  bridge.broadcastPanic();
  await client.next((message) => message.type === 'panic');
  client.close();
  done();
});

test('malformed messages are ignored without breaking later cues', async () => {
  const { bridge, done } = setup();
  const { port, token } = await bridge.start();
  const client = companion(`ws://127.0.0.1:${port}/?token=${token}&role=camera-fx`);
  await client.opened;
  await client.next((message) => message.type === 'welcome');

  client.ws.send('not json');
  client.send({ type: 'cue-result', id: 'nope', accepted: true });
  let calls = 0;
  bridge.handleDeckAction({ type: 'press', control: 'key-0', soundId: 'ding' }, () => {
    calls += 1;
  });
  const cue = await client.next((message) => message.type === 'deck-cue');
  client.send({ type: 'cue-result', id: cue.id, accepted: true });
  await delay(20);
  assert.equal(calls, 1);
  client.close();
  done();
});
