/**
 * The few pieces that are genuinely different on Linux. Kept apart from main.ts
 * so the platform branch lives in one place and can be tested without Electron.
 */

export const isWindows = process.platform === 'win32';

/** yt-dlp publishes a separate standalone binary per platform. */
export function ytDlpTarget(): { file: string; url: string } {
  return isWindows
    ? { file: 'yt-dlp.exe', url: 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe' }
    : {
        file: 'yt-dlp_linux',
        url: 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux',
      };
}

export type EspeakVoice = { id: string; name: string; culture: string; gender: string };

/**
 * Parse the table that `espeak-ng --voices` prints:
 * Pty Language Age/Gender VoiceName File Other Languages
 */
export function parseEspeakVoices(output: string): EspeakVoice[] {
  const voices: EspeakVoice[] = [];
  const seen = new Set<string>();
  for (const line of output.split(/\r?\n/)) {
    const fields = line.trim().split(/\s+/);
    if (fields.length < 4 || !/^\d+$/.test(fields[0])) continue;
    const id = fields[1];
    const name = fields[3];
    if (!id || !name || seen.has(id)) continue;
    seen.add(id);
    voices.push({
      id,
      name,
      culture: id,
      gender: fields[2] === 'M' ? 'Male' : fields[2] === 'F' ? 'Female' : '',
    });
  }
  return voices;
}

/** Windows rates run from -10 to 10; espeak-ng takes words per minute (default 175). */
export function espeakRate(rate: number): number {
  return Math.round(175 + Math.max(-10, Math.min(10, rate)) * 10);
}

// ------------------------------------------------------------------- AppImage

/**
 * What the AppImage runtime tells the app about itself. The runtime exports
 * `APPIMAGE` (the file that was started) and `APPDIR` (where its contents are).
 * `APPDIR` is a FUSE mount only when the mount worked; in the extract-and-run
 * fallback it is a plain temporary folder.
 */
export type AppImageRun = {
  /** Absolute path of the AppImage, or '' when the app does not run from one. */
  appImage: string;
  /** Folder the AppImage contents come from, or '' when unknown. */
  appDir: string;
  /** True when the AppImage is mounted with FUSE, false when it runs unpacked. */
  mounted: boolean;
};

/**
 * Read the AppImage state from the environment and the kernel's mount table.
 * The mount table is the only honest answer to "did the mount work": probing
 * `/dev/fuse`, `libfuse.so.2` or `fusermount` says what the system has, not what
 * the AppImage runtime did with it.
 */
export function appImageRun(env: Record<string, string | undefined>, mountTable: string): AppImageRun {
  const appImage = (env.APPIMAGE ?? '').trim();
  const appDir = (env.APPDIR ?? '').trim();
  const mounted =
    Boolean(appImage && appDir) &&
    mountTable
      .split(/\r?\n/)
      .some((line) => line.trim().split(/\s+/)[1] === appDir);
  return { appImage, appDir, mounted };
}

export type LinuxDistro = { id: string; versionId: string; like: string[] };

/** Read the fields of /etc/os-release that change a package name. */
export function parseOsRelease(text: string): LinuxDistro {
  const field = (key: string): string => {
    const match = new RegExp(`^${key}=(.*)$`, 'm').exec(text);
    if (!match) return '';
    return match[1].trim().replace(/^"(.*)"$/, '$1');
  };
  return {
    id: field('ID').toLowerCase(),
    versionId: field('VERSION_ID'),
    like: field('ID_LIKE')
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean),
  };
}

export type FuseInstall = { distro: string; command: string };

/**
 * The package that carries the FUSE 2 library the AppImage runtime loads, for
 * the distro it is asked about. Only distros with a known name get a line; an
 * unknown one gets the documentation link instead of a guess.
 */
export function fuseInstall(osRelease: string): FuseInstall | null {
  const { id, versionId, like } = parseOsRelease(osRelease);
  const family = [id, ...like];
  const major = Number.parseInt(versionId, 10);
  const label = (name: string): string => (versionId ? `${name} ${versionId}` : name);

  if (family.includes('ubuntu')) {
    // 24.04 renamed libfuse2 to libfuse2t64 for the 64-bit time_t change.
    if (Number.isFinite(major) && major < 24) {
      return { distro: label('Ubuntu'), command: 'sudo apt install libfuse2' };
    }
    return { distro: label('Ubuntu'), command: 'sudo apt install libfuse2t64' };
  }
  if (family.includes('debian')) {
    if (Number.isFinite(major) && major >= 13) {
      return { distro: label('Debian'), command: 'sudo apt install libfuse2t64' };
    }
    return { distro: label('Debian'), command: 'sudo apt install libfuse2' };
  }
  // A rolling release has a build stamp for a version, so it gets no number.
  if (family.includes('arch') || family.includes('manjaro') || family.includes('endeavouros')) {
    return { distro: 'Arch Linux', command: 'sudo pacman -S fuse2' };
  }
  if (family.includes('fedora')) {
    return { distro: label('Fedora'), command: 'sudo dnf install fuse-libs' };
  }
  if (family.includes('opensuse') || family.includes('suse')) {
    return { distro: label('openSUSE'), command: 'sudo zypper install libfuse2' };
  }
  return null;
}

/**
 * The banner, but only when it is true: the app came from an AppImage and that
 * AppImage did not mount. A source run, a mounted AppImage and a Windows run all
 * get no banner, so a missing FUSE can never look like a broken app.
 */
export function fuseStatus(
  run: AppImageRun,
  osRelease: string,
): { present: boolean; hint: string } {
  if (!run.appImage || run.mounted) return { present: true, hint: '' };
  const file = run.appImage.split('/').pop() || 'Sidetone.AppImage';
  const install = fuseInstall(osRelease);
  const where = install
    ? `Install it: ${install.distro} → ${install.command}.`
    : 'Install FUSE 2 (libfuse.so.2) with your package manager; see ' +
      'https://docs.appimage.org/user-guide/troubleshooting/fuse.html.';
  return {
    present: false,
    hint:
      `FUSE is missing, so ${file} cannot mount itself. It runs unpacked from a temporary folder ` +
      `now, and starts slower. ${where} Without FUSE, start it with ` +
      `APPIMAGE_EXTRACT_AND_RUN=1 ./${file}.`,
  };
}

// ------------------------------------------------------------------- autostart

/**
 * The command the desktop has to run at login. The AppImage is a single file
 * that can live anywhere, so the entry names that file; a source run names the
 * Electron binary and the app folder.
 */
export function loginCommand(input: {
  env: Record<string, string | undefined>;
  execPath: string;
  appPath: string;
  packaged: boolean;
}): { program: string; args: string[] } {
  const appImage = (input.env.APPIMAGE ?? '').trim();
  if (appImage) return { program: appImage, args: [] };
  return input.packaged
    ? { program: input.execPath, args: [] }
    : { program: input.execPath, args: [input.appPath] };
}

/** One Exec argument, quoted and escaped the way the desktop entry spec asks. */
function execArgument(value: string): string {
  // `%` starts a field code in Exec, so a literal one is doubled.
  const text = value.replace(/%/g, '%%');
  if (!/[\s"'\\><~|&;$*?#()`]/.test(text)) return text;
  return `"${text.replace(/[\\"`$]/g, (character) => `\\${character}`)}"`;
}

/** The Exec value for a program and its arguments. */
export function desktopExec(program: string, args: string[]): string {
  return [program, ...args].map(execArgument).join(' ');
}

/**
 * An XDG autostart entry: the standard file every desktop (GNOME, KDE, XFCE,
 * Cinnamon, MATE, LXQt) reads from ~/.config/autostart at login.
 */
export function autostartEntry(input: { program: string; args: string[] }): string {
  return [
    '[Desktop Entry]',
    'Type=Application',
    'Version=1.0',
    'Name=Sidetone',
    'Comment=Soundboard for Linux',
    `Exec=${desktopExec(input.program, input.args)}`,
    'Terminal=false',
    'StartupNotify=false',
    'X-GNOME-Autostart-enabled=true',
    '',
  ].join('\n');
}

/**
 * A desktop turns an entry off by rewriting it with `Hidden=true` or
 * `X-GNOME-Autostart-enabled=false`, so the switch has to read those keys
 * instead of only asking whether the file exists.
 */
export function autostartEntryEnabled(entry: string): boolean {
  const value = (key: string): string => {
    const match = new RegExp(`^${key}=(.*)$`, 'mi').exec(entry);
    return match ? match[1].trim().toLowerCase() : '';
  };
  return value('Hidden') !== 'true' && value('X-GNOME-Autostart-enabled') !== 'false';
}

