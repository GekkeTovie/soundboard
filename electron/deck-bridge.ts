/**
 * Local dock bridge for companion apps (SideTone Camera FX).
 *
 * SideTone stays the only owner of the deck HID. This bridge listens on
 * 127.0.0.1 with a per-run token and tells a connected companion when a deck
 * key with a sound is pressed. The companion may accept the press (it also
 * plays a camera effect), decline it as unbound/unavailable (SideTone plays
 * the sound as usual), or block it (no effect available; no sound is played).
 *
 * A release that arrives while the companion is still deciding cancels the
 * press, so a held-then-released key can never leave a press behind and make
 * the renderer repeat a sound forever.
 */
import { randomBytes, timingSafeEqual } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as http from 'node:http';
import { WebSocketServer, WebSocket } from 'ws';

export type BridgeAction = {
  type?: unknown;
  control?: unknown;
  soundId?: unknown;
};

export type DeckBridgeOptions = {
  /** SideTone's data folder, where deck-bridge.json is written. */
  userData: string;
  log?: (message: string) => void;
  /** The companion asked SideTone to play a sound (test button). */
  onPlaySound?: (soundId: string) => void;
  /** A companion asked SideTone to stop camera effects; optional. */
  onPanic?: () => void;
  /** How long SideTone waits for the companion's answer. Default 800 ms. */
  cueTimeoutMs?: number;
  /** Fixed port for tests; 0 picks a free port. */
  port?: number;
  /** Fixed token for tests; random when omitted. */
  token?: string;
};

export type DeckBridge = {
  start(): Promise<{ port: number; token: string }>;
  close(): void;
  /**
   * Handles one deck action. Calls `forward` only when the action should reach
   * the renderer (which plays the sound or runs the navigation job).
   */
  handleDeckAction(action: BridgeAction, forward: () => void): void;
  /** Tells every companion to clear its camera overlay right now. */
  broadcastPanic(): void;
  connectedClients(): number;
  tokenPath(): string;
};

type PendingCue = {
  id: string;
  control: string;
  soundId: string;
  forward: () => void;
  timer: NodeJS.Timeout;
};

type CompanionMessage = {
  type?: unknown;
  id?: unknown;
  accepted?: unknown;
  reason?: unknown;
  soundId?: unknown;
};

const PROTOCOL_VERSION = 1;

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

export function createDeckBridge(options: DeckBridgeOptions): DeckBridge {
  const log = (message: string): void => options.log?.(message);
  const cueTimeoutMs = Math.max(50, Math.trunc(options.cueTimeoutMs ?? 800));
  const token = options.token ?? randomBytes(24).toString('hex');
  const file = path.join(options.userData, 'deck-bridge.json');
  const pending = new Map<string, PendingCue>();
  /** Controls whose press was blocked; the matching release is dropped too. */
  const suppressed = new Set<string>();
  const clients = new Set<WebSocket>();
  let httpServer: http.Server | null = null;
  let wss: WebSocketServer | null = null;
  let started = false;

  function send(client: WebSocket, message: unknown): void {
    if (client.readyState !== WebSocket.OPEN) return;
    try {
      client.send(JSON.stringify(message));
    } catch (error) {
      log(`[bridge] could not send to companion: ${(error as Error).message}`);
    }
  }

  function broadcast(message: unknown): void {
    for (const client of clients) send(client, message);
  }

  function forwardSafely(forward: () => void): void {
    try {
      forward();
    } catch (error) {
      log(`[bridge] forward failed: ${(error as Error).message}`);
    }
  }

  function finishPending(id: string): PendingCue | null {
    const entry = pending.get(id);
    if (!entry) return null;
    clearTimeout(entry.timer);
    pending.delete(id);
    return entry;
  }

  function pendingForControl(control: string): PendingCue[] {
    const found: PendingCue[] = [];
    for (const entry of pending.values()) {
      if (entry.control === control) found.push(entry);
    }
    return found;
  }

  function handleMessage(client: WebSocket, raw: string): void {
    let message: CompanionMessage;
    try {
      const parsed: unknown = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return;
      message = parsed as CompanionMessage;
    } catch {
      log('[bridge] ignored a malformed message from a companion');
      return;
    }

    if (message.type === 'cue-result') {
      if (typeof message.id !== 'string') return;
      const entry = finishPending(message.id);
      if (!entry) return;
      if (message.accepted === true) {
        forwardSafely(entry.forward);
        broadcast({ type: 'deck-go', id: entry.id });
        log(`[bridge] cue accepted for ${entry.soundId}`);
        return;
      }
      if (message.reason === 'blocked') {
        suppressed.add(entry.control);
        log(`[bridge] cue blocked for ${entry.soundId}`);
        return;
      }
      // unbound, unavailable or a missing reason: normal SideTone behaviour.
      forwardSafely(entry.forward);
      log(`[bridge] no camera cue for ${entry.soundId}; sound plays normally`);
      return;
    }

    if (message.type === 'play-sound') {
      if (typeof message.soundId !== 'string' || !message.soundId.trim()) return;
      log(`[bridge] companion asked to play ${message.soundId}`);
      try {
        options.onPlaySound?.(message.soundId.trim());
      } catch (error) {
        log(`[bridge] play-sound failed: ${(error as Error).message}`);
      }
      return;
    }

    if (message.type === 'panic') {
      try {
        options.onPanic?.();
      } catch (error) {
        log(`[bridge] panic callback failed: ${(error as Error).message}`);
      }
      return;
    }

    if (message.type === 'request-state') {
      send(client, { type: 'welcome', version: PROTOCOL_VERSION, app: 'sidetone' });
      return;
    }
  }

  function rejectUpgrade(socket: import('node:stream').Duplex, status: number, text: string): void {
    try {
      socket.write(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
    } catch {
      /* the socket is already gone */
    }
    socket.destroy();
  }

  function onUpgrade(req: http.IncomingMessage, socket: import('node:stream').Duplex, head: Buffer): void {
    let url: URL;
    try {
      url = new URL(req.url ?? '/', 'http://127.0.0.1');
    } catch {
      rejectUpgrade(socket, 400, 'Bad Request');
      return;
    }
    if (url.pathname !== '/' && url.pathname !== '/ws') {
      rejectUpgrade(socket, 404, 'Not Found');
      return;
    }
    const asked = url.searchParams.get('token') ?? '';
    if (!asked || !safeEqual(asked, token)) {
      rejectUpgrade(socket, 401, 'Unauthorized');
      return;
    }
    if (!wss) {
      rejectUpgrade(socket, 503, 'Unavailable');
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss?.emit('connection', ws, req);
    });
  }

  async function start(): Promise<{ port: number; token: string }> {
    if (started) {
      const address = httpServer?.address();
      const port = address && typeof address === 'object' ? address.port : 0;
      return { port, token };
    }
    fs.mkdirSync(options.userData, { recursive: true });
    const envPort = Number(process.env.SIDETONE_DECK_BRIDGE_PORT);
    const wantedPort =
      typeof options.port === 'number' && Number.isInteger(options.port) && options.port >= 0
        ? options.port
        : Number.isInteger(envPort) && envPort >= 0
          ? envPort
          : 0;

    wss = new WebSocketServer({ noServer: true });
    wss.on('connection', (client) => {
      clients.add(client);
      log(`[bridge] companion connected (${clients.size} online)`);
      send(client, { type: 'welcome', version: PROTOCOL_VERSION, app: 'sidetone' });
      client.on('message', (data) => {
        try {
          handleMessage(client, data.toString());
        } catch (error) {
          log(`[bridge] message failed: ${(error as Error).message}`);
        }
      });
      const gone = (): void => {
        if (!clients.delete(client)) return;
        log(`[bridge] companion disconnected (${clients.size} online)`);
      };
      client.on('close', gone);
      client.on('error', (error) => {
        log(`[bridge] companion error: ${error.message}`);
        gone();
      });
    });

    const server = http.createServer((_req, res) => {
      res.writeHead(404, { 'content-type': 'text/plain' });
      res.end('SideTone deck bridge');
    });
    server.on('upgrade', onUpgrade);
    httpServer = server;

    const port = await new Promise<number>((resolve, reject) => {
      server.once('error', reject);
      server.listen(wantedPort, '127.0.0.1', () => {
        server.off('error', reject);
        const address = server.address();
        resolve(address && typeof address === 'object' ? address.port : 0);
      });
    });

    const temp = `${file}.tmp`;
    fs.writeFileSync(temp, JSON.stringify({ port, token, pid: process.pid }, null, 2), {
      encoding: 'utf8',
      mode: 0o600,
    });
    try {
      fs.chmodSync(temp, 0o600);
    } catch {
      /* Windows best effort */
    }
    fs.renameSync(temp, file);
    try {
      fs.chmodSync(file, 0o600);
    } catch {
      /* Windows best effort */
    }
    started = true;
    log(`[bridge] listening on 127.0.0.1:${port}`);
    return { port, token };
  }

  function close(): void {
    for (const [, entry] of pending) clearTimeout(entry.timer);
    pending.clear();
    suppressed.clear();
    for (const client of [...clients]) {
      try {
        client.close(1001, 'SideTone is closing');
      } catch {
        /* already gone */
      }
    }
    clients.clear();
    try {
      wss?.close();
    } catch {
      /* ignore */
    }
    wss = null;
    const server = httpServer;
    httpServer = null;
    if (server) {
      try {
        server.close();
      } catch {
        /* ignore */
      }
    }
    if (started) {
      try {
        const current = JSON.parse(fs.readFileSync(file, 'utf8')) as { token?: unknown };
        if (current.token === token) fs.unlinkSync(file);
      } catch {
        /* the file is already gone */
      }
      log('[bridge] stopped');
    }
    started = false;
  }

  function handleDeckAction(action: BridgeAction, forward: () => void): void {
    if (!action || typeof action !== 'object') {
      forwardSafely(forward);
      return;
    }

    if (action.type === 'release') {
      const control = typeof action.control === 'string' ? action.control : '';
      if (control) {
        const waiting = pendingForControl(control);
        if (waiting.length) {
          for (const entry of waiting) {
            finishPending(entry.id);
            broadcast({ type: 'deck-cancel', id: entry.id });
          }
          log(`[bridge] press cancelled by release on ${control}`);
          return;
        }
        if (suppressed.delete(control)) {
          log(`[bridge] release dropped for blocked control ${control}`);
          return;
        }
      }
      forwardSafely(forward);
      return;
    }

    if (action.type === 'stopAll') {
      forwardSafely(forward);
      broadcastPanic();
      return;
    }

    if (action.type !== 'press') {
      forwardSafely(forward);
      return;
    }

    const control = typeof action.control === 'string' ? action.control : '';
    const soundId = typeof action.soundId === 'string' ? action.soundId : '';
    if (control) suppressed.delete(control);

    const online = [...clients].filter((client) => client.readyState === WebSocket.OPEN);
    if (!soundId || !online.length) {
      forwardSafely(forward);
      return;
    }

    const id = randomBytes(12).toString('hex');
    const timer = setTimeout(() => {
      const entry = finishPending(id);
      if (!entry) return;
      forwardSafely(entry.forward);
      log(`[bridge] cue timeout for ${entry.soundId}; sound plays normally`);
    }, cueTimeoutMs);
    timer.unref?.();
    pending.set(id, { id, control, soundId, forward, timer });
    for (const client of online) {
      send(client, { type: 'deck-cue', id, soundId, control, at: Date.now() });
    }
    log(`[bridge] deck press ${control} (${soundId}) sent to companion`);
  }

  function broadcastPanic(): void {
    broadcast({ type: 'panic' });
  }

  return {
    start,
    close,
    handleDeckAction,
    broadcastPanic,
    connectedClients: () => [...clients].filter((client) => client.readyState === WebSocket.OPEN).length,
    tokenPath: () => file,
  };
}
