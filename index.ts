import { registerRootComponent } from 'expo';

import App from './App';
import { QA_BUILD, qaSignedIn, qaLanguage } from './src/qa/harness';
import { dbReady } from './src/db/sqlite'; // platform-resolved: never pulls the web DB into native

// registerRootComponent calls AppRegistry.registerComponent('main', () => App);
// It also ensures that whether you load the app in Expo Go or in a native build,
// the environment is set up appropriately
if (QA_BUILD) {
  // Layout-sweep web build only (never native, never a store build): wait for
  // the in-browser SQLite, seed a driver for `?qa` URLs, then start the app.
  dbReady.then(() => {
    const lang = qaLanguage();
    if (lang) {
      try { window.localStorage.setItem('truckernet_language', lang); } catch { /* storage blocked */ }
    }
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    if (qaSignedIn()) require('./src/qa/seed').seedQA(lang ?? 'en');
    registerRootComponent(App);
  });
} else {
  registerRootComponent(App);
}
