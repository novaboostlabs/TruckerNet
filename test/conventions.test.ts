import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const root = path.resolve(__dirname, '..');
function sources(dir: string, out: string[] = []): string[] {
  for (const f of readdirSync(dir)) {
    const p = path.join(dir, f);
    if (statSync(p).isDirectory()) sources(p, out);
    else if (/\.tsx?$/.test(f)) out.push(p);
  }
  return out;
}

const read = (f: string) => readFileSync(f, 'utf8');
const appFiles = () => [...sources(path.join(root, 'src')), path.join(root, 'App.tsx'), path.join(root, 'index.ts')];
const rel = (f: string) => path.relative(root, f);

describe('layout conventions', () => {
  it('Text / TextInput come from src/ui/Text (capped Dynamic Type), never straight from react-native', () => {
    const offenders = [...sources(path.join(root, 'src')), path.join(root, 'App.tsx')]
      .filter((f) => !f.includes(`${path.sep}ui${path.sep}`))
      .filter((f) => /import\s*\{[^}]*\b(Text|TextInput)\b[^}]*\}\s*from\s*'react-native'/m.test(readFileSync(f, 'utf8')))
      .map((f) => path.relative(root, f));
    expect(offenders).toEqual([]);
  });

  // Screen size read once (module load / first render) goes stale when it
  // changes — Display Zoom, split view, rotation — and mis-sizes layouts.
  it('screen size is read live with useWindowDimensions, never Dimensions.get', () => {
    const offenders = appFiles().filter((f) => /\bDimensions\.get\(|import\s*\{[^}]*\bDimensions\b[^}]*\}\s*from\s*'react-native'/.test(read(f))).map(rel);
    expect(offenders).toEqual([]);
  });

  // A fixed width of 300+ pt can't fit a 320-pt Display Zoom screen once
  // padding is added. Use flex, percentages, or maxWidth instead.
  it('no fixed width / minWidth of 300 pt or more', () => {
    const offenders: string[] = [];
    // UI files only — image-processing code in src/lib legitimately resizes photos to 1200+ px.
    for (const f of appFiles().filter((x) => x.endsWith('.tsx'))) {
      read(f).split('\n').forEach((line, i) => {
        if (/(^|[\s{,])(width|minWidth)\s*:\s*([3-9]\d\d|\d{4,})\b/.test(line)) offenders.push(`${rel(f)}:${i + 1}: ${line.trim()}`);
      });
    }
    expect(offenders).toEqual([]);
  });
});

describe('layout-sweep harness safety (src/qa)', () => {
  it('the sign-in bypass can only ever run in a QA web build', () => {
    const harness = read(path.join(root, 'src/qa/harness.ts'));
    expect(harness).toMatch(/Platform\.OS === 'web'/);
    expect(harness).toMatch(/process\.env\.EXPO_PUBLIC_QA_HARNESS === '1'/);
  });

  it('no build profile turns the harness on', () => {
    expect(read(path.join(root, 'eas.json'))).not.toMatch(/EXPO_PUBLIC_QA_HARNESS/);
    expect(read(path.join(root, 'app.json'))).not.toMatch(/EXPO_PUBLIC_QA_HARNESS/);
  });

  it('seed data is only reachable from the gated entry point', () => {
    const importers = appFiles()
      .filter((f) => !f.includes(`${path.sep}qa${path.sep}`))
      .filter((f) => /qa\/seed/.test(read(f)))
      .map(rel);
    expect(importers).toEqual(['index.ts']);
  });
});
