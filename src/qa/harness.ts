// Layout-sweep harness (see qa/layout/README.md). Lets `npm run qa:layout` drive
// the real app in a browser with a real database and a seeded driver, without a
// Supabase login.
//
// Three independent gates, ALL required:
//   1. EXPO_PUBLIC_QA_HARNESS=1 at bundle time — only qa/layout/index.js sets it;
//      eas.json never does (a convention test enforces that).
//   2. Platform.OS === 'web' — native builds can never take these paths.
//   3. `?qa` in the page URL (for the seeded, signed-in states).
import { Platform } from 'react-native';

/** Gate 1 + 2: a web bundle built for the layout sweep. */
export const QA_BUILD =
  Platform.OS === 'web' && process.env.EXPO_PUBLIC_QA_HARNESS === '1';

function search(): string {
  return typeof window !== 'undefined' && window.location ? window.location.search : '';
}

/** All three gates: seed a driver and skip sign-in. */
export function qaSignedIn(): boolean {
  return QA_BUILD && /[?&]qa\b/.test(search());
}

/** `?lang=es` etc. — the language the sweep is testing; null = not preset
 *  (so the first-launch language picker shows). */
export function qaLanguage(): 'en' | 'es' | 'zh' | 'pa' | null {
  const m = search().match(/[?&]lang=(en|es|zh|pa)\b/);
  return (m?.[1] as 'en' | 'es' | 'zh' | 'pa') ?? null;
}
