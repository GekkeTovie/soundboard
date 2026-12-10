/**
 * The Deck page, the drawing of the deck and the little pictures the deck shows.
 *
 * Sidetone draws every key itself: the emoji the sound already has, its name in
 * the app's own colours, and a green bar while the sound plays. The picture is
 * drawn at the size and the turn the model asks for; the picture on this page
 * stays upright.
 *
 * The drawing follows the model that the main process reports: the screen keys in
 * their own rows and columns, the buttons beside them, the encoders, the touch
 * strip and the pedals. With no deck on the cable the page still shows a model,
 * so every model can be set up and looked at without the hardware.
 */
import { DeckHolds } from './deck-hold.js';
import {
  controlId,
  layoutFor,
  pickerSelector,
  tileIcon,
  tileJob,
  tileLabel,
  type DeckControlKind,
  type DeckTile,
} from './deck-layout.js';
import type { DeckAction, DeckModelInfo, DeckSnapshot, Sound } from './types.js';

const VOLUME_STEP = 0.02;
const VOLUME_MAX = 1.5;
const OFF = '#0d0f14';
/** The design is drawn at 64 pixels and scaled to the size the model wants. */
const DESIGN = 64;

const DEFAULT_MODEL: DeckModelInfo = {
  id: 'ajazz-akp03e',
  name: 'Ajazz Stream Dock AKP03E',
  protocol: 'streamdock',
  keys: 6,
  cols: 3,
  rows: 2,
  side: 3,
  encoders: 3,
  strip: 0,
  pedals: 0,
  image: 64,
  rotation: 90,
  tested: true,
  source: 'Measured on this deck.',
  note: 'The deck this app was built for.',
};

const ENCODER_TWIST =
  'Turning encoder 1 sets the sounds volume, encoder 2 picks a slot, and encoder 3 sets the master volume.';

export type DeckContext = {
  sounds(): Sound[];
  isPlaying(id: string): boolean;
  /** One more copy of a sound, with nothing cut off and no toggle. */
  repeat(sound: Sound): void;
  /** Stops every copy of one sound. */
  stop(soundId: string): void;
  stopAll(): void;
  volume(target: 'sounds' | 'master'): number;
  setVolume(target: 'sounds' | 'master', value: number): void;
  toast(message: string, bad?: boolean): void;
};

export type DeckPanel = {
  /** Redraws the page from the current library and deck state. */
  render(): void;
  /** Sends new key pictures to the deck; unchanged keys are not sent again. */
  sync(): void;
  applyState(state: DeckSnapshot): void;
};

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function blanks(count: number): string[] {
  return Array.from({ length: Math.max(0, count) }, () => '');
}

const EMPTY_SNAPSHOT: DeckSnapshot = {
  enabled: false,
  status: 'off',
  message: 'The deck is off.',
  device: null,
  model: DEFAULT_MODEL,
  models: [DEFAULT_MODEL],
  chosen: true,
  slots: blanks(DEFAULT_MODEL.keys),
  side: blanks(DEFAULT_MODEL.side),
  encoders: blanks(DEFAULT_MODEL.encoders),
  strip: blanks(DEFAULT_MODEL.strip),
  pedals: blanks(DEFAULT_MODEL.pedals),
  selected: 0,
  repeatMs: 150,
};

/** One canvas is reused: keys are drawn often, and this stays cheap. */
let scratch: HTMLCanvasElement | null = null;

function canvasContext(size: number): CanvasRenderingContext2D | null {
  if (!scratch) scratch = document.createElement('canvas');
  if (scratch.width !== size || scratch.height !== size) {
    scratch.width = size;
    scratch.height = size;
  }
  return scratch.getContext('2d') ?? null;
}

/** Two short lines fit a key; the rest gets an ellipsis. */
function wrapName(
  name: string,
  ctx: CanvasRenderingContext2D,
  maxWidth: number,
  size: number,
): string[] {
  const scale = size / DESIGN;
  ctx.font = `600 ${Math.round(10 * scale)}px Segoe UI, sans-serif`;
  const words = name.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = '';
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (ctx.measureText(next).width <= maxWidth || !line) {
      line = next;
      continue;
    }
    lines.push(line);
    line = word;
    if (lines.length === 2) break;
  }
  if (lines.length < 2 && line) lines.push(line);
  return lines.slice(0, 2).map((entry, index, all) => {
    if (index !== all.length - 1) return entry;
    let text = entry;
    while (text.length > 1 && ctx.measureText(text).width > maxWidth) text = text.slice(0, -1);
    return text.length < entry.length ? `${text.slice(0, -1)}…` : text;
  });
}

export type DrawKeyOptions = {
  /** Pixels of the picture the model takes. */
  size: number;
  /** Turn the panel needs; 0 for the page itself. */
  rotation: 0 | 90 | 180 | 270;
  playing?: boolean;
  selected?: boolean;
};

/**
 * One key picture as a data URL.
 * `sound` is null for a free slot. The turn is what the deck needs; the picture
 * on the page is drawn upright.
 */
export function drawKey(sound: Sound | null, options: DrawKeyOptions): string {
  const size = Math.max(8, Math.round(options.size));
  const scale = size / DESIGN;
  const ctx = canvasContext(size);
  if (!ctx) return '';

  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, size, size);
  if (options.rotation) {
    ctx.translate(size / 2, size / 2);
    ctx.rotate((options.rotation * Math.PI) / 180);
    ctx.translate(-size / 2, -size / 2);
  }

  ctx.fillStyle = OFF;
  ctx.fillRect(0, 0, size, size);

  const dataUrl = (): string => (scratch?.toDataURL('image/jpeg', 0.88) ?? '');

  if (!sound) {
    ctx.strokeStyle = 'rgba(255,255,255,0.22)';
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 3]);
    ctx.strokeRect(2.5, 2.5, size - 5, size - 5);
    ctx.setLineDash([]);
    ctx.fillStyle = 'rgba(255,255,255,0.45)';
    ctx.font = `600 ${Math.round(22 * scale)}px Segoe UI, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('+', size / 2, size / 2 - 5 * scale);
    ctx.font = `600 ${Math.max(6, Math.round(8 * scale))}px Segoe UI, sans-serif`;
    ctx.fillText('EMPTY', size / 2, size / 2 + 15 * scale);
    return dataUrl();
  }

  const gradient = ctx.createLinearGradient(0, 0, 0, size);
  gradient.addColorStop(0, sound.color || '#7c5cff');
  gradient.addColorStop(1, OFF);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, size, size);

  ctx.fillStyle = 'rgba(0,0,0,0.28)';
  ctx.fillRect(0, 0, size, size);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `${Math.round(26 * scale)}px "Segoe UI Emoji", "Apple Color Emoji", sans-serif`;
  ctx.fillText(sound.emoji || '🔊', size / 2, 24 * scale);

  ctx.fillStyle = '#ffffff';
  wrapName(sound.name || 'Sound', ctx, size - 8 * scale, size).forEach((line, index) => {
    ctx.font = `600 ${Math.round(10 * scale)}px Segoe UI, sans-serif`;
    ctx.fillText(line, size / 2, 44 * scale + index * 11 * scale);
  });

  ctx.fillStyle = options.playing ? '#2ee6a8' : 'rgba(255,255,255,0.18)';
  ctx.fillRect(6 * scale, size - 4 * scale, size - 12 * scale, options.playing ? 3 * scale : 1);

  if (options.selected) {
    ctx.strokeStyle = '#fbbf24';
    ctx.lineWidth = 2;
    ctx.strokeRect(1, 1, size - 2, size - 2);
  }

  return dataUrl();
}

type Row = {
  kind: DeckControlKind;
  index: number;
  row: HTMLDivElement;
  preview: HTMLImageElement | null;
  pick: HTMLSelectElement;
  clear: HTMLButtonElement;
  badge: HTMLElement | null;
  job: HTMLElement | null;
};

type TileView = {
  tile: DeckTile;
  node: HTMLElement;
  img: HTMLImageElement | null;
  name: HTMLElement;
  clear: HTMLElement;
};

export function mountDeck(root: HTMLElement, ctx: DeckContext): DeckPanel {
  let snapshot: DeckSnapshot = EMPTY_SNAPSHOT;
  let optionSignature = '';
  const shown = new Map<number, string>();
  let rows: Row[] = [];
  let tiles: TileView[] = [];
  const tilePaint = new Map<string, { sig: string; data: string }>();

  const holds = new DeckHolds({
    isPlaying: (id) => ctx.isPlaying(id),
    start: (id) => {
      const sound = soundFor(id);
      if (sound) ctx.repeat(sound);
    },
    stop: (id) => ctx.stop(id),
    every: (callback, ms) => window.setInterval(callback, ms),
    cancel: (timer) => window.clearInterval(timer as number),
  });

  const pill = document.getElementById('deckPill');
  const pillText = document.getElementById('deckPillText');
  const navState = document.getElementById('deckNavState');
  const summary = document.getElementById('deckSummary');

  function soundFor(id: string): Sound | null {
    return id ? ctx.sounds().find((sound) => sound.id === id) ?? null : null;
  }

  function soundIdFor(kind: DeckControlKind, index: number): string {
    if (kind === 'key') return snapshot.slots[index] ?? '';
    if (kind === 'side') return snapshot.side[index] ?? '';
    if (kind === 'encoder') return snapshot.encoders[index] ?? '';
    if (kind === 'strip') return snapshot.strip[index] ?? '';
    return snapshot.pedals[index] ?? '';
  }

  function fillOptions(pick: HTMLSelectElement, chosen: string): void {
    const sounds = ctx.sounds();
    const empty = element('option', '', sounds.length ? 'No sound' : 'No sounds yet');
    empty.value = '';
    pick.textContent = '';
    pick.append(empty);
    for (const entry of sounds) {
      const option = element('option', '', `${entry.emoji} ${entry.name}`);
      option.value = entry.id;
      pick.append(option);
    }
    pick.value = chosen;
  }

  // One short word in the page head; the full sentence goes on its own line, so a
  // long message can never run over the switch.
  const SHORT: Record<DeckSnapshot['status'], string> = {
    off: 'Off',
    busy: 'In use',
    missing: 'No deck',
    connected: 'Ready',
    error: 'Error',
  };
  const NAV: Record<DeckSnapshot['status'], string> = {
    off: 'Off · turn it on',
    busy: 'In use',
    missing: 'No deck',
    connected: 'Ready',
    error: 'Error',
  };

  // ------------------------------------------------------------------ build
  // Everything below is rebuilt when the model changes: another model means other
  // controls, another grid and another picture size.
  let toggle: HTMLInputElement;
  let info: HTMLElement;
  let tryAgain: HTMLButtonElement;
  let modelPicker: HTMLSelectElement;
  let modelNote: HTMLElement;
  let map: HTMLElement;
  let ruleHint: HTMLElement;
  let twistHint: HTMLElement;
  let statusLine: HTMLElement;
  let mapHead: HTMLElement;

  function buildRow(kind: DeckControlKind, index: number): Row {
    const row = element('div', 'deckSlot');
    const model = snapshot.model;
    let preview: HTMLImageElement | null = null;
    if (kind === 'key' && model.image > 0) {
      preview = element('img', 'deckSlotImg');
      preview.alt = '';
      preview.width = 48;
      preview.height = 48;
      row.append(preview);
    } else if (kind !== 'key') {
      row.append(element('span', 'deckSlotIcon', tileIcon(kind, index)));
    }

    const copy = element('div', 'deckSlotCopy');
    const title = element('span', 'deckSlotTitle');
    const label = tileLabel(kind, index);
    title.append(element('strong', '', label));
    let badge: HTMLElement | null = null;
    if (kind === 'key') {
      badge = element('em', '', 'pointed at');
      badge.hidden = true;
      title.append(badge);
    }

    const pick = element('select', 'deckSlotPick');
    pick.setAttribute('aria-label', `Sound for ${label.toLowerCase()}`);
    // The drawing finds this picker by the same name the deck uses.
    pick.dataset.control = controlId(kind, index);

    const jobText = tileJob(kind, index);
    const job = jobText ? element('small', 'deckSlotJob', `No sound: ${jobText}`) : null;

    const clear = element('button', 'deckSlotClear', '✕');
    clear.type = 'button';
    clear.title = 'Remove this assignment';

    copy.append(title, pick);
    if (job) copy.append(job);
    row.append(copy, clear);

    if (kind === 'key') {
      row.addEventListener('click', (event) => {
        if (event.target === pick || event.target === clear) return;
        void window.api.selectDeckSlot(index).then(applyState);
      });
    }

    pick.addEventListener('change', () => {
      void window.api.setDeckControl(kind, index, pick.value).then(applyState);
    });
    clear.addEventListener('click', () => {
      void window.api.setDeckControl(kind, index, '').then(applyState);
    });

    return { kind, index, row, preview, pick, clear, badge, job };
  }

  function pickerFor(tile: DeckTile): HTMLSelectElement | null {
    return root.querySelector<HTMLSelectElement>(pickerSelector(tile));
  }

  function openPicker(tile: DeckTile): void {
    const pick = pickerFor(tile);
    if (!pick) return;
    pick.focus();
    const show = (pick as HTMLSelectElement & { showPicker?: () => void }).showPicker;
    if (typeof show === 'function') {
      try {
        show.call(pick);
        return;
      } catch {
        /* an engine without it falls through to a plain click */
      }
    }
    pick.click();
  }

  function clearControl(tile: DeckTile): void {
    void window.api.setDeckControl(tile.kind, tile.index, '').then(applyState);
  }

  function buildTile(tile: DeckTile, target: HTMLElement): TileView {
    const model = snapshot.model;
    const node = element('div', `deckTile deckTile-${tile.kind}`);
    node.dataset.control = tile.control;
    node.setAttribute('role', 'button');
    node.tabIndex = 0;
    node.title = `${tile.label}: click to pick a sound, right-click to clear it`;

    let img: HTMLImageElement | null = null;
    if (tile.kind === 'key' && model.image > 0) {
      img = element('img', 'deckTileImg');
      img.alt = '';
      img.width = DESIGN;
      img.height = DESIGN;
      node.append(img);
    } else {
      node.append(element('span', 'deckTileIcon', tile.icon));
    }
    const name = element('span', 'deckTileName', 'Empty');
    const clear = element('span', 'deckTileClear', '✕');
    clear.setAttribute('role', 'button');
    clear.setAttribute('aria-label', `Clear ${tile.label}`);
    node.append(name, clear);

    node.addEventListener('click', (event) => {
      if (event.target === clear) {
        clearControl(tile);
        return;
      }
      openPicker(tile);
    });
    node.addEventListener('contextmenu', (event) => {
      event.preventDefault();
      clearControl(tile);
    });
    node.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      openPicker(tile);
    });

    target.append(node);
    return { tile, node, img, name, clear };
  }

  /** A card with a title and one list of controls. */
  function group(title: string, hintText: string): HTMLDivElement {
    const section = element('section', 'card');
    const head = element('div', 'cardHead');
    const titleWrap = element('div', 'cardTitle');
    titleWrap.append(element('h3', '', title));
    head.append(titleWrap, element('span', 'hint', hintText));
    const list = element('div', 'deckSlots');
    section.append(head, list);
    root.append(section);
    return list;
  }

  /** Key size that fits the window: the drawing never needs a scroll area. */
  function sizeMap(): void {
    if (!map) return;
    const model = snapshot.model;
    const width = map.clientWidth || root.clientWidth || 720;
    const sideRoom = model.side > 0 ? 0.55 : 0;
    const columns = Math.max(1, model.cols || model.encoders || model.strip || model.pedals || 1);
    const gap = 8;
    const room = width - 32 - gap * (columns - 1);
    const perColumn = room / (columns + sideRoom);
    const size = Math.max(26, Math.min(86, Math.floor(perColumn)));
    map.style.setProperty('--deckKey', `${size}px`);
  }

  function build(): void {
    root.textContent = '';
    rows = [];
    tiles = [];
    tilePaint.clear();
    const model = snapshot.model;
    const layout = layoutFor(model);

    // ------------------------------------------------------------ status card
    const statusCard = element('section', 'card');
    const statusHead = element('div', 'cardHead');
    const statusTitle = element('div', 'cardTitle');
    statusTitle.append(element('span', 'cardIcon', '▦'), element('h3', '', 'Deck'));
    statusLine = element('span', 'deckState');
    statusHead.append(statusTitle, statusLine);

    toggle = element('input', 'switch');
    toggle.type = 'checkbox';
    toggle.id = 'chkDeck';
    const switchRow = element('label', 'switchRow');
    const switchCopy = element('span');
    switchCopy.append(
      element('strong', '', 'Use my deck with Sidetone'),
      element('small', '', 'Sidetone takes the deck while the Stream Dock or Stream Deck app stays closed.'),
    );
    switchRow.append(switchCopy, toggle);

    info = element('p', 'hint deckInfo');
    tryAgain = element('button', 'btn ghost small', 'Check again');
    tryAgain.hidden = true;

    const modelRow = element('div', 'deckModelRow');
    const modelLabel = element('label', 'deckModelLabel', 'Model');
    modelLabel.htmlFor = 'deckModelPick';
    modelPicker = element('select', 'deckSlotPick deckModelPick');
    modelPicker.id = 'deckModelPick';
    for (const entry of snapshot.models.length ? snapshot.models : [DEFAULT_MODEL]) {
      const option = element('option', '', `${entry.name}${entry.tested ? '' : ' · not tested'}`);
      option.value = entry.id;
      modelPicker.append(option);
    }
    modelPicker.value = model.id;
    modelPicker.addEventListener('change', () => {
      void window.api.setDeckModel(modelPicker.value).then(applyState);
    });
    modelRow.append(modelLabel, modelPicker);
    modelNote = element('p', 'hint deckModelNote');

    statusCard.append(statusHead, switchRow, info, modelRow, modelNote, tryAgain);

    // --------------------------------------------------------------- drawing
    const mapCard = element('section', 'card deckMapCard');
    mapHead = element('div', 'cardHead');
    const mapTitle = element('div', 'cardTitle');
    mapTitle.append(element('h3', '', 'The deck in front of you'));
    mapHead.append(mapTitle, element('span', 'hint', 'click a key to pick its sound'));
    map = element('div', 'deckMap');
    const sideCol = element('div', 'deckMapSide');
    const mainCol = element('div', 'deckMapMain');
    const keyGrid = element('div', 'deckMapKeys');
    keyGrid.style.setProperty('--deckCols', String(Math.max(1, model.cols)));
    const encoderRow = element('div', 'deckMapEncoders');
    encoderRow.style.setProperty('--deckCols', String(Math.max(1, model.encoders)));
    const stripRow = element('div', 'deckMapStrip');
    stripRow.style.setProperty('--deckCols', String(Math.max(1, model.strip)));
    const pedalRow = element('div', 'deckMapPedals');
    pedalRow.style.setProperty('--deckCols', String(Math.max(1, model.pedals)));
    mainCol.append(keyGrid);
    if (model.encoders) mainCol.append(encoderRow);
    if (model.strip) mainCol.append(stripRow);
    if (model.pedals) mainCol.append(pedalRow);
    if (model.side) map.append(sideCol);
    map.append(mainCol);
    mapCard.append(mapHead, map);
    root.append(mapCard);
    root.append(statusCard);

    const sectionNode: Record<string, HTMLElement> = {
      side: sideCol,
      keys: keyGrid,
      encoders: encoderRow,
      strip: stripRow,
      pedals: pedalRow,
    };
    for (const tile of layout) tiles.push(buildTile(tile, sectionNode[tile.section] ?? keyGrid));

    // ---------------------------------------------------------------- lists
    const sections: { kind: DeckControlKind; title: string; hint: string; count: number }[] = [
      { kind: 'key', title: 'Screen keys', hint: `${model.keys} keys, one sound each`, count: model.keys },
      { kind: 'side', title: 'Side keys', hint: 'a sound, or their normal job', count: model.side },
      { kind: 'encoder', title: 'Encoders', hint: 'the press can play a sound', count: model.encoders },
      { kind: 'strip', title: 'Touch strip', hint: 'one sound per part', count: model.strip },
      { kind: 'pedal', title: 'Pedals', hint: 'one sound each', count: model.pedals },
    ];
    for (const section of sections) {
      if (!section.count) continue;
      const list = group(section.title, section.hint);
      for (let index = 0; index < section.count; index += 1) {
        const row = buildRow(section.kind, index);
        rows.push(row);
        list.append(row.row);
      }
    }

    twistHint = element('p', 'hint deckKeys', ENCODER_TWIST);
    twistHint.hidden = !model.encoders;
    // The rule for a held control, in Dutch because the owner asked for it in his
    // own words. The tempo comes from deck.json.
    ruleHint = element('p', 'hint deckRule');
    root.append(ruleHint, twistHint);

    toggle.addEventListener('change', () => {
      void window.api.setDeckEnabled(toggle.checked).then(applyState);
    });
    tryAgain.addEventListener('click', () => {
      void window.api.setDeckEnabled(true).then(applyState);
    });

    sizeMap();
  }

  // ------------------------------------------------------------------ paints
  function tileImage(key: string, sound: Sound | null, playing: boolean): string {
    const model = snapshot.model;
    const sig = sound
      ? `${sound.id}|${sound.name}|${sound.emoji}|${sound.color ?? ''}|${playing}`
      : `empty|${playing}`;
    const held = tilePaint.get(key);
    if (held && held.sig === sig) return held.data;
    const data = drawKey(sound, { size: model.image, rotation: 0, playing });
    tilePaint.set(key, { sig, data });
    return data;
  }

  function paintTiles(): void {
    const model = snapshot.model;
    for (const view of tiles) {
      const sound = soundFor(soundIdFor(view.tile.kind, view.tile.index));
      const playing = sound ? ctx.isPlaying(sound.id) : false;
      view.node.classList.toggle('deckTilePlaying', playing);
      view.node.classList.toggle('deckTileEmpty', !sound);
      view.node.classList.toggle('deckTileOff', !snapshot.enabled);
      view.name.textContent = sound ? sound.name : 'Empty';
      view.clear.hidden = !sound;
      if (view.img && model.image > 0) {
        const data = tileImage(view.tile.control, sound, playing);
        if (data && view.img.getAttribute('src') !== data) view.img.setAttribute('src', data);
      }
    }
  }

  function renderStatus(): void {
    toggle.checked = snapshot.enabled;
    holds.setRepeatMs(snapshot.repeatMs);
    ruleHint.textContent =
      `Vasthouden herhaalt: houd een toets vast en het geluid start elke ${snapshot.repeatMs} ms opnieuw, ` +
      'zonder de vorige weergave af te kappen. Nog een druk op dezelfde knop stopt het geluid; ' +
      'is het al afgelopen, dan start de volgende druk weer.';
    statusLine.textContent = SHORT[snapshot.status] ?? '';
    statusLine.classList.toggle('bad', snapshot.status === 'error');
    statusLine.classList.toggle('ok', snapshot.status === 'connected');
    const model = snapshot.model;
    info.textContent = snapshot.enabled
      ? snapshot.message
      : 'The deck is off. Switch it on to let Sidetone use it.';
    tryAgain.hidden = !snapshot.enabled || (snapshot.status === 'connected' && !snapshot.chosen);
    for (const row of rows) row.row.classList.toggle('deckSlotsOff', !snapshot.enabled);

    modelPicker.value = model.id;
    // A deck on the cable names its own model; the picker is for looking at a
    // model without the hardware, so switch the deck off to use it.
    modelPicker.disabled = snapshot.status === 'connected';
    modelPicker.title = modelPicker.disabled
      ? 'The deck on the cable decides its own model. Switch the deck off to look at another model.'
      : 'Show another model, with or without a deck.';
    const where =
      snapshot.status === 'connected'
        ? 'Found on this computer; switch the deck off to look at another model.'
        : snapshot.chosen
          ? 'No deck driving the page, so the drawing shows this model. Plug it in and Sidetone switches to it.'
          : 'Not plugged in right now.';
    modelNote.textContent = model.tested
      ? `${where} Tested on the real device: ${model.note}`
      : `${where} Not tested on a real device; from the protocol notes: ${model.source} ${model.note}`;
    modelNote.classList.toggle('bad', !model.tested);

    if (mapHead) {
      const hint = mapHead.querySelector('.hint');
      if (hint) hint.textContent = `click a key to pick its sound · ${model.keys ? `${model.cols} × ${model.rows}` : 'no keys'}`;
    }

    if (pillText) pillText.textContent = SHORT[snapshot.status] ?? '';
    pill?.classList.toggle('ok', snapshot.status === 'connected');
    if (navState) navState.textContent = NAV[snapshot.status] ?? 'Off';
    if (summary) {
      summary.textContent = snapshot.enabled
        ? snapshot.device
          ? `${snapshot.device.name} · ${snapshot.device.serial}`
          : snapshot.message
        : 'No deck is linked. Turn the deck on below.';
    }
  }

  function renderRows(): void {
    const signature = ctx.sounds().map((sound) => `${sound.id}:${sound.name}:${sound.emoji}`).join('|');
    const rebuild = signature !== optionSignature;
    optionSignature = signature;

    for (const row of rows) {
      const id = soundIdFor(row.kind, row.index);
      const sound = soundFor(id);
      const selected = row.kind === 'key' && row.index === snapshot.selected;

      // Names are prefixed: a bare `empty` or `selected` already means
      // something else in this app's stylesheet.
      row.row.classList.toggle('deckSlotSelected', selected);
      row.row.classList.toggle('deckSlotFree', !sound);
      if (row.badge) row.badge.hidden = !selected;
      if (row.job) row.job.hidden = Boolean(sound);
      row.clear.disabled = !id;

      if (row.preview) {
        const data = drawKey(sound, {
          size: snapshot.model.image,
          rotation: 0,
          playing: sound ? ctx.isPlaying(sound.id) : false,
          selected,
        });
        if (data && row.preview.getAttribute('src') !== data) row.preview.setAttribute('src', data);
      }
      if (rebuild || row.pick.value !== (sound ? id : '')) fillOptions(row.pick, sound ? id : '');
    }
    paintTiles();
  }

  function sync(): void {
    if (snapshot.status !== 'connected' || snapshot.model.image <= 0) {
      paintTiles();
      return;
    }
    const images: { slot: number; data: string }[] = [];
    for (let slot = 0; slot < snapshot.model.keys; slot += 1) {
      const sound = soundFor(snapshot.slots[slot] ?? '');
      const playing = sound ? ctx.isPlaying(sound.id) : false;
      const data = drawKey(sound, {
        size: snapshot.model.image,
        rotation: snapshot.model.rotation,
        playing,
        selected: slot === snapshot.selected,
      });
      if (!data) continue;
      if (shown.get(slot) === data) continue;
      shown.set(slot, data);
      images.push({ slot, data });
    }
    if (images.length) void window.api.setDeckImages(images);
    paintTiles();
  }

  function refresh(): void {
    renderStatus();
    renderRows();
    sync();
  }

  function applyState(next: DeckSnapshot): void {
    const modelChanged = next.model.id !== snapshot.model.id;
    const sizeChanged = next.model.image !== snapshot.model.image;
    if (modelChanged || sizeChanged) shown.clear();
    if (next.model.id !== snapshot.model.id) tilePaint.clear();
    const wasConnected = snapshot.status === 'connected';
    snapshot = next;
    if (!wasConnected && snapshot.status === 'connected') shown.clear();
    if (!snapshot.enabled) holds.clear();
    if (modelChanged) {
      build();
      refresh();
      return;
    }
    refresh();
  }

  const muted = { sounds: false, master: false };
  const beforeMute = { sounds: 1, master: 1 };

  function setVolume(target: 'sounds' | 'master', value: number): void {
    const next = Math.min(VOLUME_MAX, Math.max(0, Math.round(value * 100) / 100));
    ctx.setVolume(target, next);
    if (next > 0) muted[target] = false;
  }

  function handleAction(action: DeckAction): void {
    switch (action.type) {
      case 'press': {
        const sound = soundFor(action.soundId);
        if (!sound) {
          ctx.toast('That deck control points at a sound that is gone. Pick another one on the Deck page.', true);
          return;
        }
        holds.press(action.control, sound.id);
        window.setTimeout(sync, 150);
        return;
      }
      case 'release':
        holds.release(action.control);
        return;
      case 'tap': {
        const sound = soundFor(action.soundId);
        if (sound) ctx.repeat(sound);
        return;
      }
      case 'stopAll':
        ctx.stopAll();
        window.setTimeout(sync, 150);
        return;
      case 'select':
        snapshot = { ...snapshot, selected: action.slot };
        renderRows();
        sync();
        return;
      case 'volume':
        setVolume(action.target, ctx.volume(action.target) + action.delta * VOLUME_STEP);
        return;
      case 'mute': {
        const target = action.target;
        if (muted[target]) {
          muted[target] = false;
          setVolume(target, beforeMute[target] || 1);
        } else {
          beforeMute[target] = ctx.volume(target) || 1;
          muted[target] = true;
          setVolume(target, 0);
        }
        return;
      }
    }
  }

  window.api.onDeckState((next) => applyState(next));
  window.api.onDeckAction((action) => handleAction(action));
  window.addEventListener('resize', sizeMap);

  build();
  refresh();
  void window.api.getDeck().then(applyState);

  return {
    render(): void {
      refresh();
    },
    sync,
    applyState,
  };
}
