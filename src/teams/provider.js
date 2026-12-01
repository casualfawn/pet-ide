// Teams data provider.
//
// The UI only talks to this interface, so the mock can later be swapped for a real
// Microsoft Graph-backed provider (see docs/teams-integration.md) without UI changes:
//
//   isSynced()                -> boolean (has a local cache)
//   sync(onProgress)          -> Promise; pulls all conversations + recent messages into the cache
//   me()                      -> person
//   person(id)                -> person
//   conversations()           -> [{ id, kind: 'chat'|'group'|'channel', title, members, teamId, last, unread }]
//   teams()                   -> [{ id, name, channels: [conversationId] }]
//   messages(convId)          -> [{ id, convId, from, text, ts }]
//   send(convId, text)        -> Promise
//   markRead(convId)
//   typing(convId)            -> personId currently typing, or null
//   setActive(convId|null)    -> which conversation is on screen (incoming messages there count as read)
//   unreadTotal()             -> number
//   subscribe(fn)             -> unsubscribe; fn({ type: 'change' | 'incoming', ... })
//
// Alert rules (same for mock and real providers):
//   isVip(personId) / toggleVip(personId)     -> alert on any message from this person
//   isWatched(convId) / toggleWatch(convId)   -> alert on any message in this chat/channel
//   @mentions of me always alert.
//   'incoming' events carry alert: 'mention' | 'vip' | 'watched' | null.
//   requestOpen(convId) / takeOpenRequest()   -> jump to a conversation (e.g. from a notification click)

import { ME_ID, PEOPLE, REPLIES, SEED } from './mockData.js';

const STORE_KEY = 'pet.teams.cache.v1';
const PREFS_KEY = 'pet.teams.alerts.v1';
const DEFAULT_PREFS = { people: ['lena'], convs: [] }; // demo: your manager is a VIP out of the box

const DEMO_TEXT = {
  mention: [
    '@You can you take a look at the failing build on main?',
    '@You quick review on my PR when you have a sec?',
    'Heads up @You — prod deploy is waiting on your sign-off.',
  ],
  vip: ['Do you have 5 minutes? Want to sync on the roadmap.', 'Can you send me a status update before EOD?', 'Great job on the demo today!'],
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rand = (a, b) => a + Math.random() * (b - a);
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
let msgSeq = 0;
const newId = () => `m${Date.now().toString(36)}${(++msgSeq).toString(36)}`;

function load() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

class MockTeamsProvider {
  constructor() {
    this.state = load(); // { teams, convs: {id: conv}, messages: {convId: [msg]} }
    this.listeners = new Set();
    this.typingBy = {}; // convId -> personId
    this.activeConv = null;
    this.ambientTimer = null;
    this.openRequest = null;
    try {
      this.prefs = { ...DEFAULT_PREFS, ...JSON.parse(localStorage.getItem(PREFS_KEY) || '{}') };
    } catch {
      this.prefs = { ...DEFAULT_PREFS };
    }
    if (this.state) this.startAmbient();
  }

  // ---- alert rules ----------------------------------------------------------
  savePrefs() {
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(this.prefs));
    } catch { /* ignore */ }
    this.emit();
  }
  isVip(personId) {
    return this.prefs.people.includes(personId);
  }
  toggleVip(personId) {
    const s = new Set(this.prefs.people);
    if (s.has(personId)) s.delete(personId);
    else s.add(personId);
    this.prefs = { ...this.prefs, people: [...s] };
    this.savePrefs();
  }
  isWatched(convId) {
    return this.prefs.convs.includes(convId);
  }
  toggleWatch(convId) {
    const s = new Set(this.prefs.convs);
    if (s.has(convId)) s.delete(convId);
    else s.add(convId);
    this.prefs = { ...this.prefs, convs: [...s] };
    this.savePrefs();
  }
  vips() {
    return this.prefs.people.map((id) => this.person(id));
  }
  watched() {
    return this.prefs.convs.map((id) => this.state?.convs[id]).filter(Boolean).map((c) => ({ ...c, title: this.titleOf(c) }));
  }
  alertReason(convId, msg) {
    if (msg.from === ME_ID) return null;
    if (msg.mentions?.includes(ME_ID)) return 'mention';
    if (this.isVip(msg.from)) return 'vip';
    if (this.isWatched(convId)) return 'watched';
    return null;
  }

  // ---- jump to a conversation ---------------------------------------------------
  requestOpen(convId) {
    this.openRequest = convId;
    this.emit();
  }
  takeOpenRequest() {
    const c = this.openRequest;
    this.openRequest = null;
    return c;
  }

  // ---- events -------------------------------------------------------------
  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  emit(evt = { type: 'change' }) {
    for (const fn of this.listeners) fn(evt);
  }
  persist() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(this.state));
    } catch { /* storage full/unavailable */ }
  }

  // ---- sync ---------------------------------------------------------------
  isSynced() {
    return !!this.state;
  }

  async sync(onProgress) {
    const now = Date.now();
    const total = SEED.conversations.length;
    const state = { teams: SEED.teams, convs: {}, messages: {} };
    onProgress?.({ done: 0, total, label: 'Authenticating…' });
    await sleep(500);
    for (let i = 0; i < total; i++) {
      const c = SEED.conversations[i];
      state.convs[c.id] = { id: c.id, kind: c.kind, title: c.title ?? null, members: c.members, teamId: c.teamId ?? null, lastRead: now - c.readMinsAgo * 60000 };
      state.messages[c.id] = c.messages.map((m) => ({ id: newId(), convId: c.id, from: m.from, text: m.text, ts: now - m.minsAgo * 60000 }));
      onProgress?.({ done: i + 1, total, label: `Pulling ${this.titleOf(state.convs[c.id], state)}…` });
      await sleep(rand(90, 200));
    }
    this.state = state;
    this.persist();
    this.startAmbient();
    this.emit();
  }

  async resync(onProgress) {
    this.state = null;
    this.emit();
    await this.sync(onProgress);
  }

  // ---- reads --------------------------------------------------------------
  me() {
    return PEOPLE[ME_ID];
  }
  person(id) {
    return PEOPLE[id] || { id, name: id, title: '' };
  }

  titleOf(conv, state = this.state) {
    if (conv.kind === 'channel') return conv.title;
    if (conv.title) return conv.title;
    const others = conv.members.filter((m) => m !== ME_ID).map((m) => this.person(m).name);
    return conv.kind === 'chat' ? others[0] : others.map((n) => n.split(' ')[0]).join(', ');
  }

  teams() {
    return this.state?.teams || [];
  }

  conversations() {
    if (!this.state) return [];
    return Object.values(this.state.convs)
      .map((c) => {
        const msgs = this.state.messages[c.id] || [];
        const last = msgs[msgs.length - 1] || null;
        const unread = msgs.filter((m) => m.from !== ME_ID && m.ts > c.lastRead).length;
        return { ...c, title: this.titleOf(c), last, unread };
      })
      .sort((a, b) => (b.last?.ts || 0) - (a.last?.ts || 0));
  }

  conversation(id) {
    return this.conversations().find((c) => c.id === id) || null;
  }

  messages(convId) {
    return this.state?.messages[convId] || [];
  }

  typing(convId) {
    return this.typingBy[convId] || null;
  }

  unreadTotal() {
    return this.conversations().reduce((n, c) => n + c.unread, 0);
  }

  // ---- writes -------------------------------------------------------------
  markRead(convId) {
    const c = this.state?.convs[convId];
    if (!c) return;
    const msgs = this.state.messages[convId] || [];
    const latest = msgs.length ? msgs[msgs.length - 1].ts : Date.now();
    if (c.lastRead >= latest) return;
    c.lastRead = Math.max(Date.now(), latest);
    this.persist();
    this.emit();
  }

  setActive(convId) {
    this.activeConv = convId;
    if (convId) this.markRead(convId);
  }

  async send(convId, text) {
    const body = text.trim();
    if (!body || !this.state?.convs[convId]) return;
    this.state.messages[convId].push({ id: newId(), convId, from: ME_ID, text: body, ts: Date.now() });
    this.state.convs[convId].lastRead = Date.now();
    this.persist();
    this.emit();
    this.scheduleReply(convId);
  }

  // ---- simulation (mock only) -------------------------------------------
  addIncoming(convId, from, text, mentions) {
    const conv = this.state.convs[convId];
    const msg = { id: newId(), convId, from, text, ts: Date.now(), ...(mentions?.length ? { mentions } : {}) };
    this.state.messages[convId].push(msg);
    const seen = this.activeConv === convId && document.visibilityState === 'visible';
    if (seen) conv.lastRead = msg.ts;
    this.persist();
    this.emit({
      type: 'incoming',
      convId,
      kind: conv.kind,
      title: this.titleOf(conv),
      from: this.person(from).name,
      text,
      seen,
      alert: this.alertReason(convId, msg),
    });
    this.emit();
  }

  // Demo: a mention or VIP message arrives in a conversation you're NOT looking at, after a short delay.
  demoAlert(kind, delayMs = 3000) {
    if (!this.state) return null;
    const convs = Object.values(this.state.convs).filter((c) => c.id !== this.activeConv);
    let conv;
    let from;
    if (kind === 'vip') {
      const vip = this.prefs.people[0] || 'lena';
      conv = convs.find((c) => c.kind === 'chat' && c.members.includes(vip)) || convs.find((c) => c.members.includes(vip));
      if (!conv) {
        // VIP has no chat yet: create a 1:1 for the demo
        const id = `c-${vip}`;
        this.state.convs[id] = { id, kind: 'chat', title: null, members: [ME_ID, vip], teamId: null, lastRead: Date.now() };
        this.state.messages[id] = [];
        conv = this.state.convs[id];
      }
      from = vip;
    } else {
      conv = pick(convs.filter((c) => c.kind !== 'chat')) || pick(convs);
      from = pick(conv.members.filter((m) => m !== ME_ID));
    }
    const text = pick(DEMO_TEXT[kind === 'vip' ? 'vip' : 'mention']);
    setTimeout(() => this.addIncoming(conv.id, from, text, kind === 'vip' ? undefined : [ME_ID]), delayMs);
    return { conv: this.titleOf(conv), from: this.person(from).name };
  }

  scheduleReply(convId) {
    const conv = this.state.convs[convId];
    const chance = conv.kind === 'chat' ? 1 : conv.kind === 'group' ? 0.7 : 0.4;
    if (Math.random() > chance) return;
    const candidates = conv.members.filter((m) => m !== ME_ID);
    const who = pick(candidates);
    setTimeout(() => {
      this.typingBy[convId] = who;
      this.emit();
      setTimeout(() => {
        delete this.typingBy[convId];
        this.addIncoming(convId, who, pick(REPLIES[who] || ['👍']));
      }, rand(1500, 3200));
    }, rand(600, 1500));
  }

  // Occasional unprompted messages so notifications/unread badges can be seen working.
  startAmbient() {
    clearTimeout(this.ambientTimer);
    const tick = () => {
      this.ambientTimer = setTimeout(() => {
        if (this.state && document.visibilityState === 'visible') {
          const conv = pick(Object.values(this.state.convs));
          const who = pick(conv.members.filter((m) => m !== ME_ID));
          // ~25% of group/channel chatter mentions you
          if (conv.kind !== 'chat' && Math.random() < 0.25) this.addIncoming(conv.id, who, pick(DEMO_TEXT.mention), [ME_ID]);
          else this.addIncoming(conv.id, who, pick(REPLIES[who] || ['ping']));
        }
        tick();
      }, rand(150000, 300000)); // every 2.5–5 min
    };
    tick();
  }
}

export const teams = new MockTeamsProvider();
