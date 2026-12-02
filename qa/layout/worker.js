// One sweep worker: drives one browser through its share of (language, flow)
// jobs. Each flow is navigated once, then measured at every device size by
// resizing in place (or reloaded per device with --fresh), at every scroll
// position of the visible scroller. Usage: node worker.js <job-file.json>
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const auditPage = require('./audit');
const allFlows = require('./flows');

const job = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const { baseUrl, outDir, devices, tasks, fresh, chromiumPath, shotDevices } = job;

async function measureScroller(page) {
  return page.evaluate(() => {
    const W = innerWidth, H = innerHeight;
    const els = [...document.querySelectorAll('div')].filter((d) => {
      const s = getComputedStyle(d), r = d.getBoundingClientRect();
      return /(auto|scroll)/.test(s.overflowY) && d.scrollHeight > d.clientHeight + 4
        && r.height > H * 0.3 && r.width > W * 0.8 && r.top < H && r.bottom > 0;
    });
    const hit = document.elementsFromPoint(W / 2, H / 2);
    const top = els.filter((e) => hit.includes(e)).sort((a, b) => hit.indexOf(a) - hit.indexOf(b))[0] || els[els.length - 1];
    window.__qaScroller = top || null;
    if (top) top.scrollTop = 0;
    return top ? Math.min(10, Math.ceil((top.scrollHeight - top.clientHeight) / (top.clientHeight * 0.75))) : 0;
  });
}

async function open(browser, lang, flowName, flow, device) {
  const ctx = await browser.newContext({
    viewport: { width: device.w, height: device.h }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
  });
  const page = await ctx.newPage();
  const params = new URLSearchParams();
  if (flow.signedIn !== false) params.set('qa', '1');
  if (flow.presetLanguage !== false) params.set('lang', lang);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message.slice(0, 200)));
  await page.goto(`${baseUrl}/?${params}`, { waitUntil: 'networkidle', timeout: 300000 });
  // Native TextInputs have no intrinsic minimum width; browsers give <input>
  // ~20ch, which would falsely push flex rows past the edge. Emulate native.
  await page.addStyleTag({ content: 'input, textarea { min-width: 0 !important; }' });
  await page.waitForTimeout(flow.signedIn === false ? 5500 : 3500); // splash
  const stepErrors = [];
  for (const [i, step] of flow.steps.entries()) {
    try { await step(page); await page.waitForTimeout(1600); }
    catch (e) { stepErrors.push(`step ${i + 1}: ${e.message.split('\n')[0].slice(0, 140)}`); }
  }
  await page.waitForTimeout(600);
  return { ctx, page, stepErrors, errors };
}

async function measure(page, lang, flowName, device) {
  const findings = [], shots = [];
  const n = await measureScroller(page);
  await page.waitForTimeout(250);
  for (let k = 0; k <= n; k++) {
    if (k > 0) {
      await page.evaluate((k) => { window.__qaScroller.scrollTop = window.__qaScroller.clientHeight * 0.75 * k; }, k);
      await page.waitForTimeout(350);
    }
    const f = await page.evaluate(auditPage);
    for (const x of f) findings.push({ ...x, scroll: k });
    if ((k === 0 && shotDevices.includes(device.id)) || (f.length && shots.length < 3)) {
      const shot = path.join(outDir, 'shots', `${lang}__${flowName}__${device.id}__${k}.png`);
      await page.screenshot({ path: shot });
      shots.push(path.relative(outDir, shot));
    }
  }
  return { findings, shots, scrollPositions: n + 1 };
}

(async () => {
  fs.mkdirSync(path.join(outDir, 'shots'), { recursive: true });
  const browser = await chromium.launch(chromiumPath ? { executablePath: chromiumPath } : {});
  const results = [];
  for (const { lang, flow: flowName } of tasks) {
    const flow = allFlows(lang)[flowName];
    const started = Date.now();
    let session = null;
    for (const device of devices) {
      const rec = { lang, flow: flowName, device: device.id, findings: [], shots: [], stepErrors: [], pageErrors: [] };
      try {
        if (fresh || !session) {
          if (session) await session.ctx.close();
          session = await open(browser, lang, flowName, flow, device);
          rec.stepErrors = session.stepErrors; rec.pageErrors = session.errors;
        } else {
          await session.page.setViewportSize({ width: device.w, height: device.h });
          await session.page.waitForTimeout(700);
        }
        Object.assign(rec, await measure(session.page, lang, flowName, device));
      } catch (e) {
        rec.stepErrors.push('fatal: ' + e.message.split('\n')[0].slice(0, 160));
      }
      results.push(rec);
    }
    if (session) await session.ctx.close();
    const n = results.filter((r) => r.lang === lang && r.flow === flowName).reduce((s, r) => s + r.findings.length, 0);
    process.stdout.write(`${lang} ${flowName}: ${n} findings across ${devices.length} devices (${Math.round((Date.now() - started) / 1000)}s)\n`);
  }
  fs.writeFileSync(job.resultFile, JSON.stringify(results));
  await browser.close();
})().catch((e) => { console.error(e); process.exit(2); });
