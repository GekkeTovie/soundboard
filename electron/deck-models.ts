/**
 * Every deck Sidetone can drive, in one table.
 *
 * One entry per model: the USB ids, the wire protocol, the number of controls,
 * the grid, the size of one key picture and the turn that picture needs before
 * it goes out. The page draws its picture of the deck from the same entry, so the
 * drawing and the hardware never disagree.
 *
 * Where a fact comes from is named per model in `source`. Only the Ajazz AKP03E
 * was tested on real hardware (`tested: true`); every other entry rests on the
 * protocol notes or the open-source driver named there.
 */

/** The wire format a model speaks. */
export type DeckProtocol =
  /** Ajazz / Mirabox "CRT" packets: report id 0, then a padded packet. */
  | 'streamdock'
  /** Elgato expanded family: report 0x02, 8-byte header, JPEG, 1024 bytes. */
  | 'elgato'
  /** Elgato Mini: report 0x02, 16-byte header, BMP, 1024 bytes. */
  | 'elgato-mini'
  /** Elgato 2017 15-key: report 0x02, 16-byte header, BMP, 8191 bytes. */
  | 'elgato-original';

export type DeckRotation = 0 | 90 | 180 | 270;

export type DeckModel = {
  /** Stable name for the page, the picker and deck.json. */
  id: string;
  name: string;
  vendorId: number;
  productId: number;
  protocol: DeckProtocol;
  /** Bytes per write, report id not counted. */
  packetSize: number;
  /** Screen keys, in reading order. */
  keys: number;
  /** Screen keys per row and the number of rows, as the deck lies in front of you. */
  cols: number;
  rows: number;
  /** Buttons without a screen, on the left of the keys. */
  side: number;
  /** Pressable dials. */
  encoders: number;
  /** Touch strip segments. */
  strip: number;
  /** Foot pedals. */
  pedals: number;
  /** Pixels per key picture; 0 when the model has no screen. */
  image: number;
  /** Turn for the picture on its way out; the page always draws it upright. */
  rotation: DeckRotation;
  /** What the picture has to be on the wire. */
  format: 'jpeg' | 'bmp' | 'none';
  /** The HID interface that takes commands, when the device offers more than one. */
  control: { usagePage: number; usage: number } | null;
  /** True only when this model was tried on the real device. */
  tested: boolean;
  /** Where the numbers come from. */
  source: string;
  /** One line for the page. */
  note: string;
};

const AJAZZ_SOURCE = 'Measured on the device that is in this app (serial C771C7782A27).';
const MIRABOX_SOURCE = 'Mirabox Stream Dock device SDK and the OpenDeck device plugins.';
const ELGATO_SOURCE = 'Elgato HID documentation and the python-elgato-streamdeck driver.';

export const DECK_MODELS: DeckModel[] = [
  // ------------------------------------------------------------- Ajazz
  {
    id: 'ajazz-akp03e',
    name: 'Ajazz Stream Dock AKP03E',
    vendorId: 0x0300,
    productId: 0x3002,
    protocol: 'streamdock',
    packetSize: 1024,
    keys: 6,
    cols: 3,
    rows: 2,
    side: 3,
    encoders: 3,
    strip: 0,
    pedals: 0,
    image: 64,
    rotation: 90,
    format: 'jpeg',
    control: { usagePage: 65440, usage: 1 },
    tested: true,
    source: AJAZZ_SOURCE,
    note: 'The deck this app was built for.',
  },
  {
    id: 'ajazz-akp03',
    name: 'Ajazz AKP03',
    vendorId: 0x0300,
    productId: 0x3001,
    protocol: 'streamdock',
    packetSize: 1024,
    keys: 6,
    cols: 3,
    rows: 2,
    side: 3,
    encoders: 3,
    strip: 0,
    pedals: 0,
    image: 60,
    rotation: 0,
    format: 'jpeg',
    control: null,
    tested: false,
    source: MIRABOX_SOURCE,
    note: 'Same shape as the AKP03E, with a smaller picture.',
  },
  {
    id: 'ajazz-akp03r',
    name: 'Ajazz AKP03R',
    vendorId: 0x0300,
    productId: 0x3003,
    protocol: 'streamdock',
    packetSize: 1024,
    keys: 6,
    cols: 3,
    rows: 2,
    side: 3,
    encoders: 3,
    strip: 0,
    pedals: 0,
    image: 64,
    rotation: 90,
    format: 'jpeg',
    control: null,
    tested: false,
    source: MIRABOX_SOURCE,
    note: 'Revision 2 of the AKP03 with a 64 pixel picture.',
  },
  {
    id: 'ajazz-akp153',
    name: 'Ajazz AKP153',
    vendorId: 0x5548,
    productId: 0x6674,
    protocol: 'streamdock',
    packetSize: 512,
    keys: 15,
    cols: 5,
    rows: 3,
    side: 0,
    encoders: 0,
    strip: 0,
    pedals: 0,
    image: 85,
    rotation: 90,
    format: 'jpeg',
    control: null,
    tested: false,
    source: MIRABOX_SOURCE,
    note: 'Fifteen keys, no dials, 512-byte packets.',
  },
  {
    id: 'ajazz-akp153e',
    name: 'Ajazz AKP153E',
    vendorId: 0x0300,
    productId: 0x1010,
    protocol: 'streamdock',
    packetSize: 512,
    keys: 15,
    cols: 5,
    rows: 3,
    side: 0,
    encoders: 0,
    strip: 0,
    pedals: 0,
    image: 85,
    rotation: 90,
    format: 'jpeg',
    control: null,
    tested: false,
    source: MIRABOX_SOURCE,
    note: 'The keyboard-style version of the AKP153.',
  },
  {
    id: 'mirabox-293',
    name: 'Mirabox Stream Dock 293',
    vendorId: 0x5500,
    productId: 0x1001,
    protocol: 'streamdock',
    packetSize: 512,
    keys: 15,
    cols: 5,
    rows: 3,
    side: 0,
    encoders: 0,
    strip: 0,
    pedals: 0,
    image: 100,
    rotation: 180,
    format: 'jpeg',
    control: null,
    tested: false,
    source: MIRABOX_SOURCE,
    note: 'Fifteen keys, picture upside down on the wire.',
  },
  {
    id: 'mirabox-293v3',
    name: 'Mirabox Stream Dock 293 V3',
    vendorId: 0x6603,
    productId: 0x1005,
    protocol: 'streamdock',
    packetSize: 1024,
    keys: 15,
    cols: 5,
    rows: 3,
    side: 0,
    encoders: 0,
    strip: 0,
    pedals: 0,
    image: 112,
    rotation: 180,
    format: 'jpeg',
    control: null,
    tested: false,
    source: MIRABOX_SOURCE,
    note: 'The V3 firmware, with 1024-byte packets.',
  },
  {
    id: 'mirabox-n3',
    name: 'Mirabox Stream Dock N3',
    vendorId: 0x6602,
    productId: 0x1000,
    protocol: 'streamdock',
    packetSize: 1024,
    keys: 6,
    cols: 3,
    rows: 2,
    side: 3,
    encoders: 3,
    strip: 0,
    pedals: 0,
    image: 60,
    rotation: 0,
    format: 'jpeg',
    control: null,
    tested: false,
    source: MIRABOX_SOURCE,
    note: 'Six keys, three buttons and three dials, like the AKP03E.',
  },

  // ------------------------------------------------------------- Elgato
  {
    id: 'elgato-mk2',
    name: 'Elgato Stream Deck MK.2',
    vendorId: 0x0fd9,
    productId: 0x0080,
    protocol: 'elgato',
    packetSize: 1024,
    keys: 15,
    cols: 5,
    rows: 3,
    side: 0,
    encoders: 0,
    strip: 0,
    pedals: 0,
    image: 72,
    rotation: 180,
    format: 'jpeg',
    control: { usagePage: 65440, usage: 1 },
    tested: false,
    source: ELGATO_SOURCE,
    note: 'Fifteen keys; the picture goes out turned upside down.',
  },
  {
    id: 'elgato-xl',
    name: 'Elgato Stream Deck XL',
    vendorId: 0x0fd9,
    productId: 0x006c,
    protocol: 'elgato',
    packetSize: 1024,
    keys: 32,
    cols: 8,
    rows: 4,
    side: 0,
    encoders: 0,
    strip: 0,
    pedals: 0,
    image: 96,
    rotation: 180,
    format: 'jpeg',
    control: { usagePage: 65440, usage: 1 },
    tested: false,
    source: ELGATO_SOURCE,
    note: 'Thirty-two keys in eight columns.',
  },
  {
    id: 'elgato-plus',
    name: 'Elgato Stream Deck Plus',
    vendorId: 0x0fd9,
    productId: 0x0084,
    protocol: 'elgato',
    packetSize: 1024,
    keys: 8,
    cols: 4,
    rows: 2,
    side: 0,
    encoders: 4,
    strip: 4,
    pedals: 0,
    image: 120,
    rotation: 0,
    format: 'jpeg',
    control: { usagePage: 65440, usage: 1 },
    tested: false,
    source: ELGATO_SOURCE,
    note: 'Eight keys, four dials and a touch strip in four parts.',
  },
  {
    id: 'elgato-neo',
    name: 'Elgato Stream Deck Neo',
    vendorId: 0x0fd9,
    productId: 0x009a,
    protocol: 'elgato',
    packetSize: 1024,
    keys: 8,
    cols: 4,
    rows: 2,
    side: 0,
    encoders: 0,
    strip: 2,
    pedals: 0,
    image: 96,
    rotation: 180,
    format: 'jpeg',
    control: { usagePage: 65440, usage: 1 },
    tested: false,
    source: ELGATO_SOURCE,
    note: 'Eight keys and two touch points beside the info bar.',
  },
  {
    id: 'elgato-mini',
    name: 'Elgato Stream Deck Mini',
    vendorId: 0x0fd9,
    productId: 0x0063,
    protocol: 'elgato-mini',
    packetSize: 1024,
    keys: 6,
    cols: 3,
    rows: 2,
    side: 0,
    encoders: 0,
    strip: 0,
    pedals: 0,
    image: 80,
    rotation: 90,
    format: 'bmp',
    control: { usagePage: 65440, usage: 1 },
    tested: false,
    source: ELGATO_SOURCE,
    note: 'Six keys; this one wants a BMP picture turned a quarter turn.',
  },
  {
    id: 'elgato-mini-mk2',
    name: 'Elgato Stream Deck Mini (2022)',
    vendorId: 0x0fd9,
    productId: 0x0090,
    protocol: 'elgato-mini',
    packetSize: 1024,
    keys: 6,
    cols: 3,
    rows: 2,
    side: 0,
    encoders: 0,
    strip: 0,
    pedals: 0,
    image: 80,
    rotation: 90,
    format: 'bmp',
    control: { usagePage: 65440, usage: 1 },
    tested: false,
    source: ELGATO_SOURCE,
    note: 'Same protocol as the first Mini.',
  },
  {
    id: 'elgato-original',
    name: 'Elgato Stream Deck (2017)',
    vendorId: 0x0fd9,
    productId: 0x0060,
    protocol: 'elgato-original',
    packetSize: 8191,
    keys: 15,
    cols: 5,
    rows: 3,
    side: 0,
    encoders: 0,
    strip: 0,
    pedals: 0,
    image: 72,
    rotation: 0,
    format: 'bmp',
    control: { usagePage: 65440, usage: 1 },
    tested: false,
    source: ELGATO_SOURCE,
    note: 'The first 15-key deck: a BMP picture in two parts.',
  },
  {
    id: 'elgato-pedal',
    name: 'Elgato Stream Deck Pedal',
    vendorId: 0x0fd9,
    productId: 0x0086,
    protocol: 'elgato',
    packetSize: 1024,
    keys: 0,
    cols: 0,
    rows: 0,
    side: 0,
    encoders: 0,
    strip: 0,
    pedals: 3,
    image: 0,
    rotation: 0,
    format: 'none',
    control: { usagePage: 65440, usage: 1 },
    tested: false,
    source: ELGATO_SOURCE,
    note: 'Three pedals, no screen.',
  },
];

export const DEFAULT_MODEL_ID = 'ajazz-akp03e';

export function modelById(id: unknown): DeckModel | null {
  return DECK_MODELS.find((model) => model.id === id) ?? null;
}

/** The first model in the table that claims these ids. */
export function findDeckModel(vendorId: number, productId: number): DeckModel | null {
  return (
    DECK_MODELS.find((model) => model.vendorId === vendorId && model.productId === productId) ?? null
  );
}

/** The default model, for a fresh file or an unknown id. */
export function defaultModel(): DeckModel {
  return modelById(DEFAULT_MODEL_ID) ?? DECK_MODELS[0];
}

/** What the window needs about a model; nothing about USB or protocols. */
export type DeckModelInfo = {
  id: string;
  name: string;
  protocol: DeckProtocol;
  keys: number;
  cols: number;
  rows: number;
  side: number;
  encoders: number;
  strip: number;
  pedals: number;
  image: number;
  rotation: DeckRotation;
  tested: boolean;
  source: string;
  note: string;
};

export function modelInfo(model: DeckModel): DeckModelInfo {
  return {
    id: model.id,
    name: model.name,
    protocol: model.protocol,
    keys: model.keys,
    cols: model.cols,
    rows: model.rows,
    side: model.side,
    encoders: model.encoders,
    strip: model.strip,
    pedals: model.pedals,
    image: model.image,
    rotation: model.rotation,
    tested: model.tested,
    source: model.source,
    note: model.note,
  };
}

export function allModelInfo(): DeckModelInfo[] {
  return DECK_MODELS.map(modelInfo);
}
