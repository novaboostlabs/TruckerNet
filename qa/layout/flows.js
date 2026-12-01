// Every screen / sheet the sweep visits, as navigation steps. Labels come from
// the app's own translation files, so the same flows work in every language.
const path = require('path');

function translator(lang) {
  const tree = require(path.join(__dirname, '../../src/translations', `${lang}.json`));
  return (key) => {
    const v = key.split('.').reduce((o, k) => (o ? o[k] : undefined), tree);
    if (typeof v !== 'string') throw new Error(`missing translation ${lang}:${key}`);
    return v;
  };
}

const LONG = {
  pay: '12345', miles: '2770', deadhead: '150', addr: '1200 Industrial Parkway Bldg C, Salt Lake City, UT',
  broker: 'C.H. Robinson Worldwide Logistics Inc.',
};

module.exports = function flows(lang) {
  const t = translator(lang);
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const click = (label, { exact = true } = {}) => async (p) => {
    await p.getByText(label, { exact }).first().click({ timeout: 6000 });
  };
  const tab = (key) => async (p) => { await p.getByText(t(key), { exact: true }).last().click({ timeout: 6000 }); };
  const fill = (values) => async (p) => {
    const inputs = await p.locator('input:visible, textarea:visible').all();
    for (let i = 0; i < inputs.length && i < values.length; i++) {
      if (values[i] != null) { try { await inputs[i].fill(values[i], { timeout: 3000 }); } catch { /* read-only */ } }
    }
  };
  const openFab = async (p) => { const vp = p.viewportSize(); await p.mouse.click(vp.width - 40, vp.height - 130); };
  // Speed-dial items: the label isn't tappable, the round button to its right is.
  const fabItem = (key) => async (p) => {
    const b = await p.getByText(t(key), { exact: true }).last().boundingBox();
    await p.mouse.click(b.x + b.width + 38, b.y + b.height / 2);
  };
  const openSettings = async (p) => { const vp = p.viewportSize(); await p.mouse.click(vp.width - 48, 125); };
  // Onboarding: fill whatever is empty, then press this screen's forward button.
  const forward = new RegExp('^(' + ['common.next', 'common.continue', 'onboarding.result.startTracking',
    'common.save', 'onboarding.goals.skip', 'common.skip'].map((k) => esc(t(k))).join('|') + ')');
  const advance = async (p) => {
    for (const el of await p.locator('input:visible').all()) {
      try { if (!(await el.inputValue())) await el.fill('450', { timeout: 2000 }); } catch { /* skip */ }
    }
    await p.getByText(forward).last().click({ timeout: 6000 });
  };
  const next = click(t('common.next'));
  const skip = click(t('walkthrough.skip'));

  return {
    // ── first launch (no account) ──
    'language':        { signedIn: false, presetLanguage: false, steps: [] },
    'walkthrough-1':   { signedIn: false, steps: [] },
    'walkthrough-2':   { signedIn: false, steps: [next] },
    'walkthrough-3':   { signedIn: false, steps: [next, next] },
    'walkthrough-4':   { signedIn: false, steps: [next, next, next] },
    'sign-in':         { signedIn: false, steps: [next, next, next, click(t('walkthrough.signIn'))] },
    'sign-up':         { signedIn: false, steps: [next, next, next, click(t('walkthrough.signIn')), click(t('auth.createOne'))] },
    'onboarding-1':    { signedIn: false, steps: [skip] },
    'onboarding-2':    { signedIn: false, steps: [skip, advance] },
    'onboarding-3':    { signedIn: false, steps: [skip, advance, advance] },
    'onboarding-4':    { signedIn: false, steps: [skip, advance, advance, advance] },
    'onboarding-5':    { signedIn: false, steps: [skip, advance, advance, advance, advance] },
    'onboarding-6':    { signedIn: false, steps: [skip, advance, advance, advance, advance, advance] },
    // ── signed in, seeded driver ──
    'home':            { steps: [] },
    'check-load':      { steps: [click(t('dashboard.checkLoadBtn')), fill([LONG.pay, LONG.addr, LONG.addr, LONG.miles, LONG.deadhead, LONG.broker])] },
    'add-load':        { steps: [openFab, fabItem('dashboard.fabAddLoad'), fill([LONG.addr, LONG.addr, LONG.miles, LONG.deadhead, LONG.pay])] },
    'add-expense':     { steps: [openFab, fabItem('dashboard.fabAddExpense'), fill(['1385.75', 'Front brake job and rotors at roadside service'])] },
    'fuel':            { steps: [tab('tabs.fuel')] },
    'fuel-entry':      { steps: [tab('tabs.fuel'), click(t('fuel.logFillup'), { exact: false }), fill(['1234.56', '312.45', '612345'])] },
    'ifta':            { steps: [tab('tabs.ifta')] },
    'expenses':        { steps: [tab('tabs.expenses')] },
    'expense-review':  { steps: [click(t('expenses.reviewBannerTitle'), { exact: false })] },
    'history':         { steps: [tab('tabs.history')] },
    'history-all':     { steps: [tab('tabs.history'), click(t('history.allTime'))] },
    'settings':        { steps: [openSettings] },
    'load-detail':     { steps: [click('Salt Lake City → Oklahoma City')] },
    'paywall':         { steps: [click(t('freeUsage.upgrade'))] },
  };
};
