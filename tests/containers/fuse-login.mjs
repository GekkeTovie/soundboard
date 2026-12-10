// Reads the FUSE banner and flips the "Start at login" switch through the app's
// own window, over the DevTools protocol. No test hooks in the app itself.
// Usage: node fuse-login.mjs read|on|off [port]
import { connect } from './cdp.mjs';

const step = process.argv[2] ?? 'read';
const port = Number(process.argv[3] ?? 9222);

const cdp = await connect(port, { timeout: 120000 });

async function read() {
  const fuse = await cdp.evaluate('window.api.fuseStatus()');
  const banner = await cdp.evaluate(`(() => {
    const element = document.getElementById('fuseWarning');
    return { hidden: element.hidden, text: (element.textContent || '').trim() };
  })()`);
  const switchOn = await cdp.evaluate(`document.getElementById('chkOpenAtLogin').checked`);
  const saved = await cdp.evaluate('window.api.getLibrary().then((library) => library.settings.openAtLogin)');
  const version = await cdp.evaluate(`document.querySelector('.appVersion').textContent`);
  return { step: 'state', version, fuse, banner, switchOn, saved };
}

async function setSwitch(want) {
  const before = await cdp.evaluate(`document.getElementById('chkOpenAtLogin').checked`);
  if (before === want) {
    const state = await read();
    return { ...state, click: 'not needed' };
  }
  await cdp.evaluate(`document.getElementById('chkOpenAtLogin').click()`);
  await new Promise((resolve) => setTimeout(resolve, 1500));
  const state = await read();
  return { ...state, click: want ? 'turned on' : 'turned off' };
}

let result;
if (step === 'on') result = await setSwitch(true);
else if (step === 'off') result = await setSwitch(false);
else result = await read();

process.stdout.write(`${JSON.stringify(result)}\n`);
cdp.close();
