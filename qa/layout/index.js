#!/usr/bin/env node
// Layout sweep: every screen × every language × every phone size.
//   npm run qa:layout                       # full sweep
//   npm run qa:layout -- --langs es --devices iphone-se,iphone-13 --flows home,check-load
//   npm run qa:layout -- --fresh            # reload per device instead of resizing in place
// Starts the app's web build with the QA harness (src/qa/harness.ts), runs
// parallel Playwright workers, writes qa/out/<run>/report.md, and exits 1 if
// anything is cut off, squashed, overlapping, unreachable or distorted.
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const DEVICES = require('./devices');
const flows = require('./flows');

const arg = (name, def) => {
  const i = process.argv.indexOf(`--${name}`);
  if (i < 0) return def;
  const v = process.argv[i + 1];
  return v && !v.startsWith('--') ? v : true;
};
const list = (v, all) => (v ? String(v).split(',').map((s) => s.trim()).filter(Boolean) : all);

const ROOT = path.resolve(__dirname, '../..');
const LANGS = list(arg('langs'), ['en', 'es', 'zh', 'pa']);
const FLOWS = list(arg('flows'), Object.keys(flows('en')));
const DEVICE_IDS = list(arg('devices'), DEVICES.map((d) => d.id));
const devices = DEVICES.filter((d) => DEVICE_IDS.includes(d.id));
const WORKERS = Number(arg('workers', Math.max(1, Math.min(4, os.cpus().length))));
const PORT = Number(arg('port', 8099));
const FRESH = !!arg('fresh', false);
const runId = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const OUT = path.resolve(arg('out', path.join(ROOT, 'qa/out', runId)));
// Screenshots of every screen's top at these sizes (plus any spot with a finding).
const SHOT_DEVICES = ['iphone-zoom-320', 'iphone-13', 'iphone-16-pro-max', 'android-small'];

for (const id of DEVICE_IDS) if (!DEVICES.some((d) => d.id === id)) throw new Error(`unknown device ${id}`);
for (const f of FLOWS) if (!(f in flows('en'))) throw new Error(`unknown flow ${f}`);

function chromiumPath() {
  if (process.env.PLAYWRIGHT_CHROMIUM_PATH) return process.env.PLAYWRIGHT_CHROMIUM_PATH;
  try { // Playwright's own browser, when installed (npx playwright install chromium)
    const p = require('playwright').chromium.executablePath();
    if (fs.existsSync(p)) return null;
  } catch { /* fall through */ }
  const base = '/opt/pw-browsers'; // preinstalled browsers (e.g. Claude Code cloud)
  if (fs.existsSync(base)) {
    for (const d of fs.readdirSync(base).filter((x) => /^chromium-\d+$/.test(x)).sort().reverse()) {
      for (const sub of ['chrome-linux64/chrome', 'chrome-linux/chrome']) {
        const p = path.join(base, d, sub);
        if (fs.existsSync(p)) return p;
      }
    }
  }
  return null;
}

const get = (url) => new Promise((res) => {
  http.get(url, (r) => { r.resume(); res(r.statusCode); }).on('error', () => res(0));
});

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  console.log(`Layout sweep → ${path.relative(ROOT, OUT)}`);
  console.log(`  ${LANGS.length} languages × ${FLOWS.length} screens × ${devices.length} devices, ${WORKERS} workers${FRESH ? ', fresh load per device' : ''}`);

  // 1. App web build with the QA harness. Placeholder Supabase values only if
  //    none are configured — the sweep never talks to the backend.
  const env = {
    ...process.env, EXPO_PUBLIC_QA_HARNESS: '1', CI: '1', EXPO_NO_TELEMETRY: '1', BROWSER: 'none',
    EXPO_PUBLIC_SUPABASE_URL: process.env.EXPO_PUBLIC_SUPABASE_URL || 'http://127.0.0.1:9',
    EXPO_PUBLIC_SUPABASE_ANON_KEY: process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY || 'qa-placeholder',
  };
  const expoLog = fs.openSync(path.join(OUT, 'expo.log'), 'w');
  const expo = spawn('npx', ['expo', 'start', '--web', '--port', String(PORT), '--clear'], {
    cwd: ROOT, env, detached: true, stdio: ['ignore', expoLog, expoLog],
  });
  const stopExpo = () => { try { process.kill(-expo.pid, 'SIGTERM'); } catch { /* gone */ } };
  process.on('exit', stopExpo);
  process.on('SIGINT', () => { stopExpo(); process.exit(130); });

  const baseUrl = `http://localhost:${PORT}`;
  for (let i = 0; ; i++) {
    if ((await get(baseUrl)) === 200) break;
    if (i > 180) { console.error('Expo web server did not start; see expo.log'); process.exit(2); }
    await new Promise((r) => setTimeout(r, 1000));
  }

  // 2. Spread (language, flow) jobs over the workers.
  const tasks = LANGS.flatMap((lang) => FLOWS.map((flow) => ({ lang, flow })));
  const shards = Array.from({ length: Math.min(WORKERS, tasks.length) }, () => []);
  tasks.forEach((t, i) => shards[i % shards.length].push(t));
  const cp = chromiumPath();
  const started = Date.now();
  const resultFiles = await Promise.all(shards.map((shardTasks, i) => new Promise((resolve) => {
    const jobFile = path.join(OUT, `job-${i}.json`);
    const resultFile = path.join(OUT, `result-${i}.json`);
    fs.writeFileSync(jobFile, JSON.stringify({
      baseUrl, outDir: OUT, devices, tasks: shardTasks, fresh: FRESH, chromiumPath: cp, shotDevices: SHOT_DEVICES, resultFile,
    }));
    const w = spawn(process.execPath, [path.join(__dirname, 'worker.js'), jobFile], { stdio: ['ignore', 'pipe', 'inherit'] });
    w.stdout.on('data', (d) => process.stdout.write(`  [w${i}] ${d}`));
    w.on('exit', () => resolve(resultFile));
  })));
  stopExpo();

  // 3. Report.
  const results = resultFiles.filter((f) => fs.existsSync(f)).flatMap((f) => JSON.parse(fs.readFileSync(f, 'utf8')));
  fs.writeFileSync(path.join(OUT, 'results.json'), JSON.stringify(results, null, 1));
  const expected = tasks.length * devices.length;
  const navFailures = results.filter((r) => r.stepErrors.length);
  const byIssue = new Map();
  for (const r of results) for (const f of r.findings) {
    const key = `${r.lang}|${r.flow}|${f.kind}|${f.text ?? ''}`;
    if (!byIssue.has(key)) byIssue.set(key, { lang: r.lang, flow: r.flow, kind: f.kind, text: f.text, devices: new Set(), shot: null });
    const e = byIssue.get(key); e.devices.add(r.device); e.shot = e.shot || r.shots.find((s) => s.includes(`__${r.device}__${f.scroll}`)) || null;
  }
  const issues = [...byIssue.values()];
  const mins = ((Date.now() - started) / 60000).toFixed(1);
  const lines = [
    `# Layout sweep — ${runId}`, '',
    `${LANGS.join(', ')} · ${FLOWS.length} screens · ${devices.length} devices · ${results.length}/${expected} checks · ${mins} min`, '',
    `**${issues.length === 0 && navFailures.length === 0 && results.length === expected ? 'PASS' : 'ISSUES FOUND'}** — ${issues.length} distinct issues, ${navFailures.length} navigation failures`, '',
  ];
  if (navFailures.length) {
    lines.push('## Navigation failures (screen not reached — not measured correctly)', '');
    for (const r of navFailures.slice(0, 60)) lines.push(`- ${r.lang} · ${r.flow} · ${r.device}: ${r.stepErrors.join('; ')}`);
    lines.push('');
  }
  if (issues.length) {
    lines.push('## Issues', '', '| Language | Screen | Problem | Text | Devices | Screenshot |', '|---|---|---|---|---|---|');
    for (const e of issues.sort((a, b) => a.flow.localeCompare(b.flow) || a.lang.localeCompare(b.lang))) {
      const devs = [...e.devices];
      lines.push(`| ${e.lang} | ${e.flow} | ${e.kind} | ${String(e.text ?? '').replace(/\|/g, '\\|').slice(0, 70)} | ${devs.length === devices.length ? 'all' : devs.join(', ')} | ${e.shot ?? ''} |`);
    }
    lines.push('');
  }
  lines.push('## Devices', '', ...devices.map((d) => `- \`${d.id}\` ${d.w}×${d.h} — ${d.note}`));
  fs.writeFileSync(path.join(OUT, 'report.md'), lines.join('\n') + '\n');
  console.log(`\n${lines[4]}\nReport: ${path.relative(ROOT, path.join(OUT, 'report.md'))}`);
  process.exit(issues.length || navFailures.length || results.length !== expected ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
