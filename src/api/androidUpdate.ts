// Updates for the Android app. An APK can't replace itself, so this looks up the latest GitHub release
// and offers its APK; Android's installer takes it from there (same signing key, so it installs over
// this version and keeps your data).
import { useEffect, useState } from 'react';
import { APP_VERSION, isAndroid } from '../platform';

const RELEASES = 'https://api.github.com/repos/BakuretsuBaka/matinee/releases/latest';

export interface AndroidUpdate {
  version: string;
  apkUrl: string;
}

const newer = (a: string, b: string) => {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) > (pb[i] ?? 0);
  }
  return false;
};

let check: Promise<AndroidUpdate | null> | undefined;
/** The newer release with an APK, or null (up to date, or the check failed). Checked once per launch. */
export function checkAndroidUpdate(force = false): Promise<AndroidUpdate | null> {
  if (!isAndroid) return Promise.resolve(null);
  if (!check || force) {
    check = fetch(RELEASES, { headers: { Accept: 'application/vnd.github+json' } })
      .then((r) => (r.ok ? r.json() : null))
      .then((rel: { tag_name?: string; assets?: { name: string; browser_download_url: string }[] } | null) => {
        const version = rel?.tag_name?.replace(/^v/, '');
        const apk = rel?.assets?.find((a) => a.name.endsWith('.apk'));
        return version && apk && newer(version, APP_VERSION) ? { version, apkUrl: apk.browser_download_url } : null;
      })
      .catch(() => null);
  }
  return check;
}

export function useAndroidUpdate(): { update: AndroidUpdate | null; checking: boolean; recheck: () => void } {
  const [state, setState] = useState<{ update: AndroidUpdate | null; checking: boolean }>({ update: null, checking: isAndroid });
  const run = (force: boolean) => {
    setState((s) => ({ ...s, checking: true }));
    checkAndroidUpdate(force).then((update) => setState({ update, checking: false }));
  };
  useEffect(() => {
    if (isAndroid) run(false);
  }, []);
  return { ...state, recheck: () => run(true) };
}
