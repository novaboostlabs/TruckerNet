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

describe('layout conventions', () => {
  it('Text / TextInput come from src/ui/Text (capped Dynamic Type), never straight from react-native', () => {
    const offenders = [...sources(path.join(root, 'src')), path.join(root, 'App.tsx')]
      .filter((f) => !f.includes(`${path.sep}ui${path.sep}`))
      .filter((f) => /import\s*\{[^}]*\b(Text|TextInput)\b[^}]*\}\s*from\s*'react-native'/m.test(readFileSync(f, 'utf8')))
      .map((f) => path.relative(root, f));
    expect(offenders).toEqual([]);
  });
});
