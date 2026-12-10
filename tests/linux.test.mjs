import test from 'node:test';
import assert from 'node:assert/strict';
import {
  appImageRun,
  autostartEntry,
  autostartEntryEnabled,
  desktopExec,
  espeakRate,
  fuseStatus,
  loginCommand,
  parseEspeakVoices,
  ytDlpTarget,
} from '../dist/electron/linux.js';

test('the yt-dlp download matches the platform', () => {
  const target = ytDlpTarget();
  assert.equal(target.file, process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp_linux');
  assert.ok(target.url.endsWith(`/${target.file}`));
});

test('the espeak-ng rate keeps the Windows range inside words per minute', () => {
  assert.equal(espeakRate(0), 175);
  assert.equal(espeakRate(-10), 75);
  assert.equal(espeakRate(10), 275);
  assert.equal(espeakRate(99), 275);
});

// The mount table as the kernel prints it: device, mount point, type, options.
const MOUNTED = [
  '/dev/nvme0n1p2 / ext4 rw,relatime 0 0',
  'tmpfs /tmp tmpfs rw,nosuid,nodev 0 0',
  'Sidetone-1.0.7.AppImage /tmp/.mount_SidetQ2x9Kd fuse.squashfuse_ll ro,nosuid,nodev 0 0',
].join('\n');
const UNPACKED = ['/dev/nvme0n1p2 / ext4 rw,relatime 0 0', 'tmpfs /tmp tmpfs rw,nosuid,nodev 0 0'].join('\n');
const UBUNTU = 'NAME="Ubuntu"\nID=ubuntu\nID_LIKE=debian\nVERSION_ID="24.04"\n';
const DEBIAN12 = 'NAME="Debian GNU/Linux"\nID=debian\nVERSION_ID="12"\n';
const DEBIAN13 = 'NAME="Debian GNU/Linux"\nID=debian\nVERSION_ID="13"\n';
const ARCH = 'NAME="Arch Linux"\nID=arch\nBUILD_ID=rolling\n';
const GENTOO = 'NAME=Gentoo\nID=gentoo\n';
const RUN = { appImage: '/home/tester/Sidetone-1.0.7.AppImage', appDir: '/tmp/.mount_SidetQ2x9Kd' };

const appImageEnv = (appDir) => ({ APPIMAGE: RUN.appImage, APPDIR: appDir });

test('a mounted AppImage is seen in the mount table', () => {
  assert.deepEqual(appImageRun(appImageEnv(RUN.appDir), MOUNTED), { ...RUN, mounted: true });
});

test('an AppImage that runs unpacked is not mounted', () => {
  const run = appImageRun(appImageEnv('/tmp/appimage_extracted_9a1c2b3d/Sidetone-1.0.7.AppImage'), UNPACKED);
  assert.equal(run.mounted, false);
  assert.equal(run.appImage, RUN.appImage);
});

test('a run outside an AppImage has no AppImage at all', () => {
  assert.deepEqual(appImageRun({}, MOUNTED), { appImage: '', appDir: '', mounted: false });
});

test('a source run and a mounted AppImage show no FUSE banner', () => {
  assert.deepEqual(fuseStatus(appImageRun({}, UNPACKED), UBUNTU), { present: true, hint: '' });
  assert.deepEqual(fuseStatus(appImageRun(appImageEnv(RUN.appDir), MOUNTED), UBUNTU), {
    present: true,
    hint: '',
  });
});

test('the banner names only the package of the distro it is on', () => {
  const unpacked = () => appImageRun(appImageEnv('/tmp/appimage_extracted_9a1c2b3d/app'), UNPACKED);
  const ubuntu = fuseStatus(unpacked(), UBUNTU);
  assert.equal(ubuntu.present, false);
  assert.match(ubuntu.hint, /Install it: Ubuntu 24\.04 → sudo apt install libfuse2t64\./);
  assert.match(ubuntu.hint, /APPIMAGE_EXTRACT_AND_RUN=1 \.\/Sidetone-1\.0\.7\.AppImage/);
  assert.doesNotMatch(ubuntu.hint, /pacman|Debian|fuse-libs/);

  const debian12 = fuseStatus(unpacked(), DEBIAN12).hint;
  assert.match(debian12, /Install it: Debian 12 → sudo apt install libfuse2\./);
  assert.doesNotMatch(debian12, /libfuse2t64|pacman/);

  const debian13 = fuseStatus(unpacked(), DEBIAN13).hint;
  assert.match(debian13, /Install it: Debian 13 → sudo apt install libfuse2t64\./);

  const arch = fuseStatus(unpacked(), ARCH).hint;
  assert.match(arch, /Install it: Arch Linux → sudo pacman -S fuse2\./);
  assert.doesNotMatch(arch, /apt install/);

  const gentoo = fuseStatus(unpacked(), GENTOO).hint;
  assert.match(gentoo, /docs\.appimage\.org/);
  assert.doesNotMatch(gentoo, /apt install|pacman|dnf/);
});

test('the login entry runs the AppImage that is running now', () => {
  assert.deepEqual(
    loginCommand({ env: { APPIMAGE: '/home/tester/Apps/Sidetone-1.0.7.AppImage' }, execPath: '/tmp/.mount_x/sidetone', appPath: '/tmp/.mount_x/resources/app.asar', packaged: true }),
    { program: '/home/tester/Apps/Sidetone-1.0.7.AppImage', args: [] },
  );
  assert.deepEqual(
    loginCommand({ env: {}, execPath: '/usr/bin/sidetone', appPath: '/usr/lib/sidetone/app.asar', packaged: true }),
    { program: '/usr/bin/sidetone', args: [] },
  );
  assert.deepEqual(
    loginCommand({ env: {}, execPath: '/work/node_modules/electron/dist/electron', appPath: '/work', packaged: false }),
    { program: '/work/node_modules/electron/dist/electron', args: ['/work'] },
  );
});

test('the desktop entry quotes a path with spaces', () => {
  assert.equal(desktopExec('/home/tester/My Apps/Sidetone.AppImage', []), '"/home/tester/My Apps/Sidetone.AppImage"');
  assert.equal(desktopExec('/home/tester/Sidetone.AppImage', []), '/home/tester/Sidetone.AppImage');
  assert.equal(desktopExec('/bin/echo', ['100%']), '/bin/echo 100%%');
  assert.equal(desktopExec('/bin/echo', ['a$b']), '/bin/echo "a\\$b"');
});

test('the autostart entry is a valid XDG desktop entry for the AppImage', () => {
  const entry = autostartEntry({ program: '/home/tester/My Apps/Sidetone-1.0.7.AppImage', args: [] });
  assert.match(entry, /^\[Desktop Entry\]\n/);
  assert.match(entry, /^Type=Application$/m);
  assert.match(entry, /^Name=Sidetone$/m);
  assert.match(entry, /^Exec="\/home\/tester\/My Apps\/Sidetone-1\.0\.7\.AppImage"$/m);
  assert.match(entry, /^Terminal=false$/m);
  assert.equal(entry.endsWith('\n'), true);
  assert.equal(autostartEntryEnabled(entry), true);
});

test('a desktop that turned the entry off counts as off', () => {
  const entry = autostartEntry({ program: '/home/tester/Sidetone.AppImage', args: [] });
  assert.equal(autostartEntryEnabled(entry.replace('X-GNOME-Autostart-enabled=true', 'Hidden=true')), false);
  assert.equal(
    autostartEntryEnabled(entry.replace('X-GNOME-Autostart-enabled=true', 'X-GNOME-Autostart-enabled=false')),
    false,
  );
  assert.equal(autostartEntryEnabled(entry.replace('X-GNOME-Autostart-enabled=true', 'Hidden=false')), true);
});

test('espeak-ng voices are read from the table columns', () => {
  const output = [
    'Pty Language Age/Gender VoiceName          File          Other Languages',
    '  5  af             M  afrikaans            af            (af)',
    '  5  en-us          M  english-us           en/en-us      (en-us 2)',
    '  2  nl             F  dutch                nl            (nl 2)',
  ].join('\n');
  assert.deepEqual(parseEspeakVoices(output), [
    { id: 'af', name: 'afrikaans', culture: 'af', gender: 'Male' },
    { id: 'en-us', name: 'english-us', culture: 'en-us', gender: 'Male' },
    { id: 'nl', name: 'dutch', culture: 'nl', gender: 'Female' },
  ]);
});
