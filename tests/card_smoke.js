// Run with: node tests/card_smoke.js
// Stubs the few DOM pieces the card touches and checks its logic. It does not
// replace looking at the card in a browser.
const fs = require('fs');
const path = require('path');

class FakeRoot {
  constructor() { this.innerHTML = ''; }
  addEventListener() {}
  querySelector() { return null; }
  getElementById() { return { appendChild() {} }; }
}
class HTMLElement {
  attachShadow() { this.shadowRoot = new FakeRoot(); return this.shadowRoot; }
  dispatchEvent() {}
  remove() {}
}
const defs = {};
global.HTMLElement = HTMLElement;
global.customElements = { get: (n) => defs[n], define: (n, c) => { defs[n] = c; } };
global.window = {};
global.document = { createElement: () => new HTMLElement(), addEventListener() {}, removeEventListener() {}, body: { appendChild() {} } };
global.CustomEvent = class {};
const src = fs.readFileSync(path.join(__dirname, '..', 'custom_components', 'habit_tracker', 'frontend', 'habit-tracker-card.js'), 'utf8');
const { htStore, htKey, htToday, htAddDays } = eval(`${src}; ({ htStore, htKey, htToday, htAddDays })`);

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const ok = (cond, msg) => { if (!cond) { console.error('FAIL:', msg); process.exit(1); } };
const today = htToday();
const day = (n) => htKey(htAddDays(today, n));

function makeHass({ admin = true, fail = false } = {}) {
  const sent = [];
  let push;
  const hass = {
    user: { is_admin: admin },
    connection: {
      subscribeMessage: (cb, msg) => {
        sent.push(msg.type);
        if (fail) return Promise.reject(new Error('Unknown command.'));
        push = cb;
        return Promise.resolve(() => {});
      },
    },
    callWS: (msg) => { sent.push(msg); return Promise.resolve({}); },
  };
  return { hass, sent, push: (snap) => push(snap) };
}
const snapshot = () => ({
  today: day(0),
  habits: [
    { id: 'piano', name: 'Piano Practice', days: { [day(0)]: 2, [day(-1)]: 3, [day(-2)]: 1, [day(-40)]: 2 } },
    { id: 'read', name: 'Read', days: {} },
  ],
});
const tapButton = (card, act) =>
  card._onClick({ target: { closest: (s) => (s === 'button' ? { dataset: { act } } : null) }, stopPropagation() {} });
const mount = (config, hass) => {
  const card = new defs['habit-tracker-card']();
  card.isConnected = true;
  card.setConfig(config);
  card.connectedCallback();
  card.hass = hass;
  return card;
};

(async () => {
  // Before data arrives.
  let env = makeHass();
  let card = mount({ name: 'piano practice', view: 'week', goal: 2 }, env.hass);
  ok(card.shadowRoot.innerHTML.includes('Loading'), 'loading state');
  ok(env.sent.filter((t) => t === 'habit_tracker/subscribe').length === 1, 'one subscription');
  const second = mount({ habit: 'read', view: 'compact' }, env.hass);
  ok(env.sent.filter((t) => t === 'habit_tracker/subscribe').length === 1, 'subscription is shared');

  // Week view, linked by name (case and spacing ignored).
  env.push(snapshot());
  let html = card.shadowRoot.innerHTML;
  ok(html.includes('Today: 2') && html.includes('6× in 7 days'), 'week totals');
  ok((html.match(/class="cell/g) || []).length === 7, 'seven cells');
  ok(!html.includes(' disabled>'), 'buttons enabled');
  tapButton(card, 'done');
  tapButton(card, 'undo');
  const calls = env.sent.filter((m) => typeof m === 'object');
  ok(calls[0].type === 'habit_tracker/done' && calls[0].habit_id === 'piano' && calls[0].date === day(0) && !('limit' in calls[0]), 'done call');
  ok(calls[1].type === 'habit_tracker/undo' && calls[1].date === day(0), 'undo call');

  // Daily limit: Done is blocked once reached, and the limit is sent to the server.
  card.setConfig({ habit: 'piano', view: 'month', limit: 2 });
  html = card.shadowRoot.innerHTML;
  ok(html.includes('Today: 2 of 2') && /data-act="done"[^>]* disabled>/.test(html), 'limit disables Done');
  ok((html.match(/class="cell/g) || []).length === 35, 'month cells');
  tapButton(card, 'done');
  ok(env.sent.filter((m) => typeof m === 'object').length === 2, 'no call at the limit');
  card.setConfig({ habit: 'piano', view: 'week', limit: 5 });
  tapButton(card, 'done');
  ok(env.sent[env.sent.length - 1].limit === 5, 'limit passed to server');

  // Compact view and gestures.
  ok(second.shadowRoot.innerHTML.includes('class="ready compact"') && second.shadowRoot.innerHTML.includes('>0</div>'), 'compact render');
  let opened = 0;
  second._openDialog = () => { opened += 1; };
  const press = () => ({ target: { closest: (s) => (s === 'ha-card.compact' ? {} : null) }, clientX: 0, clientY: 0, button: 0 });
  const before = env.sent.length;
  second._onDown(press()); second._onUp(); await wait(300);
  ok(env.sent.length === before + 1 && env.sent[before].type === 'habit_tracker/done' && env.sent[before].habit_id === 'read', 'tap = done');
  second._onDown(press()); second._onUp(); await wait(80); second._onDown(press()); second._onUp(); await wait(300);
  ok(opened === 1 && env.sent.length === before + 1, 'double tap = year view');
  second._onDown(press()); await wait(560); second._onUp(); await wait(300);
  ok(env.sent.length === before + 1, 'hold at zero does nothing');
  second._onDown(press()); second._onMove({ clientX: 40, clientY: 0 }); await wait(560); second._onUp(); await wait(300);
  ok(env.sent.length === before + 1, 'scrolling does nothing');

  // Year view: stats and correcting a past day.
  card.setConfig({ habit: 'piano', view: 'week' });
  card._dialog = { shadowRoot: new FakeRoot(), remove() {} };
  card._sel = day(-1);
  card._renderDialog(true);
  const dlg = card._dialog.shadowRoot.innerHTML;
  ok(/<div class="v">8<\/div><div class="l">times/.test(dlg), 'year total');
  ok(/<div class="v">3<\/div><div class="l">current streak/.test(dlg), 'current streak');
  ok((dlg.match(/<rect /g) || []).length >= 365 && dlg.includes(`data-date="${day(-1)}"`), 'year cells');
  ok(dlg.includes('<div class="n">3</div>') && dlg.includes('Delete habit'), 'selected day and admin delete');
  card._openedAt = 0;
  card._onDialogClick({ target: { closest: (s) => (s === '[data-step]' ? { getAttribute: () => '-1' } : null) } });
  const set = env.sent[env.sent.length - 1];
  ok(set.type === 'habit_tracker/set' && set.date === day(-1) && set.count === 2, 'correct a past day');
  card._onDialogClick({ target: { closest: (s) => (s === '[data-del]' ? {} : null) } });
  ok(env.sent[env.sent.length - 1].type === 'habit_tracker/set', 'first delete tap only arms');
  card._onDialogClick({ target: { closest: (s) => (s === '[data-del]' ? {} : null) } });
  ok(env.sent[env.sent.length - 1].type === 'habit_tracker/delete' && card._dialog === null, 'second tap deletes');

  // A new name creates the habit: not in preview, only once, admin only.
  const fresh = mount({ name: 'Swim' }, env.hass);
  fresh.preview = true;
  fresh._onData();
  await wait(1700);
  ok(!env.sent.some((m) => m.type === 'habit_tracker/ensure') && fresh.shadowRoot.innerHTML.includes('Setting up'), 'nothing created in preview');
  fresh.preview = false;
  const twin = mount({ name: ' swim ' }, env.hass);
  fresh._onData();
  twin._onData();
  await wait(1700);
  const ensures = env.sent.filter((m) => m.type === 'habit_tracker/ensure');
  ok(ensures.length === 1 && ensures[0].name.toLowerCase() === 'swim', `created once: ${ensures.length} ${ensures[0] && ensures[0].name}`);
  const withSwim = snapshot();
  withSwim.habits.push({ id: 'swim', name: 'Swim', days: {} });
  env.push(withSwim);
  ok(fresh.shadowRoot.innerHTML.includes('✓ Done') && twin.shadowRoot.innerHTML.includes('✓ Done'), 'both cards use the new habit');

  // A habit id that no longer exists is reported and never recreated.
  const gone = mount({ habit: 'deleted', name: 'Old' }, env.hass);
  await wait(1700);
  ok(gone.shadowRoot.innerHTML.includes('no longer exists'), 'missing habit message');
  ok(env.sent.filter((m) => m.type === 'habit_tracker/ensure').length === 1, 'missing id is not recreated');

  // Non-admin cannot create.
  htStore.cards.clear();
  const user = makeHass({ admin: false });
  const guest = mount({ name: 'Yoga' }, user.hass);
  guest._onData();
  await wait(1700);
  ok(!user.sent.some((m) => m.type === 'habit_tracker/ensure') && guest.shadowRoot.innerHTML.includes('admin'), 'non-admin message');

  // Integration missing.
  htStore.cards.clear(); htStore.snap = null; htStore.conn = null;
  const broken = makeHass({ fail: true });
  const lost = mount({ name: 'Piano' }, broken.hass);
  await wait(20);
  ok(lost.shadowRoot.innerHTML.includes('not available'), 'integration missing message');
  console.log('card OK');
})();
