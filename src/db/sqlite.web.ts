// Web build of the db wrapper. The app is mobile-first: normally web gets an
// in-memory no-op so it renders without crashing (SharedArrayBuffer is
// unavailable in most browsers, so expo-sqlite's sync worker cannot run).
//
// Layout-sweep builds (QA_BUILD, see src/qa/harness.ts) instead get a real
// SQLite via sql.js, so every screen renders with real data. Native builds
// never load this file (they use sqlite.native.ts).
import { QA_BUILD } from '../qa/harness';

type Raw = {
  exec(sql: string): void;
  run(sql: string, params: unknown[]): void;
  getRowsModified(): number;
  prepare(sql: string): {
    bind(params: unknown[]): void; step(): boolean; getAsObject(): Record<string, unknown>; free(): void;
  };
};
let raw: Raw | null = null;

/** Resolves once the database can be used (immediately for the no-op stub). */
export const dbReady: Promise<void> = QA_BUILD
  ? // eslint-disable-next-line @typescript-eslint/no-require-imports
    (require('sql.js/dist/sql-asm.js') as () => Promise<{ Database: new () => Raw }>)()
      .then((SQL) => { raw = new SQL.Database(); })
  : Promise.resolve();

const bind = (p?: unknown[]) =>
  (p ?? []).map((v) => (v === undefined ? null : typeof v === 'boolean' ? (v ? 1 : 0) : v));

const noop = () => {};
export const db = {
  execSync: (sql: string): void => { if (raw) raw.exec(sql); else noop(); },
  runSync: (sql: string, params?: unknown[]) => {
    if (!raw) return;
    raw.run(sql, bind(params));
    return { changes: raw.getRowsModified() };
  },
  getFirstSync: <T>(sql: string, params?: unknown[]): T | null => {
    if (!raw) return null;
    const st = raw.prepare(sql); st.bind(bind(params));
    const row = st.step() ? st.getAsObject() : null; st.free();
    return row as T | null;
  },
  getAllSync: <T>(sql: string, params?: unknown[]): T[] => {
    if (!raw) return [];
    const st = raw.prepare(sql); st.bind(bind(params)); const out: unknown[] = [];
    while (st.step()) out.push(st.getAsObject());
    st.free();
    return out as T[];
  },
  // saveLoad/deleteLoad wrap their statements in a transaction; without this
  // the web build throws mid-save and the failure is invisible (Alert is a
  // native no-op on web).
  withTransactionSync: (fn: () => void): void => {
    if (!raw) { fn(); return; }
    raw.exec('BEGIN');
    try { fn(); raw.exec('COMMIT'); } catch (e) { raw.exec('ROLLBACK'); throw e; }
  },
};
