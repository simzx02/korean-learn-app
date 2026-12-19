/* KorLearn — Review: Anki-style spaced repetition for words and grammar.
   Scheduling follows FSRS-5 (the scheduler Anki uses), with Anki's learning steps, daily limits,
   sibling burying, leech detection, custom study and statistics. Everything stays in localStorage. */
'use strict';

const Review = (() => {
  const KEY = 'hangeoreum.srs.v1';
  const MIN = 60e3, HOUR = 36e5, DAY = 864e5, ROLLOVER = 4;      // a study day starts at 4 am, like Anki
  const LEARN = [1, 10], RELEARN = [10], LEECH = 8, MAX_IVL = 36500, LEARN_AHEAD = 20 * MIN;
  // FSRS-5 default parameters
  const W = [0.40255, 1.18385, 3.173, 15.69105, 7.1949, 0.5345, 1.4604, 0.0046, 1.54575, 0.1192, 1.01925, 1.9395, 0.11, 0.29605, 2.2698, 0.2315, 2.9898, 0.51655, 0.6621];
  const DECAY = -0.5, FACTOR = 19 / 81;
  const GRADES = [[1, 'Again'], [2, 'Hard'], [3, 'Good'], [4, 'Easy']];
  const DEFAULTS = { decks: [1], newPerDay: 20, maxReviews: 200, dirs: { r: true, p: false }, typeP: false, grammar: false, retention: 0.9, audio: false };

  let st = load();
  let sess = null;                 // { mode, fixed?, cur, shown, typed, ok, undo: [] , sinceNew }
  let busy = false;

  function load() {
    let d = null;
    try { d = JSON.parse(localStorage.getItem(KEY)); } catch (e) { /* storage unavailable */ }
    d = d && d.c ? d : { c: {}, days: {} };
    d.s = Object.assign({}, DEFAULTS, d.s || {});
    d.s.dirs = Object.assign({}, DEFAULTS.dirs, d.s.dirs || {});
    d.days = d.days || {};
    return d;
  }
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(st)); } catch (e) { /* keep in memory */ } };

  /* ---------- days ---------- */
  const dayStart = t => { const d = new Date(t - ROLLOVER * HOUR); d.setHours(0, 0, 0, 0); return d.getTime() + ROLLOVER * HOUR; };
  const dayKey = t => { const d = new Date(dayStart(t)); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const endOfToday = now => dayStart(now) + DAY;
  const addDays = (t, n) => { const d = new Date(t); d.setDate(d.getDate() + n); return d.getTime(); };   // calendar days, DST-safe
  const today = () => st.days[dayKey(Date.now())] || (st.days[dayKey(Date.now())] = { n: 0, l: 0, r: 0, ra: 0, x: 0 });

  /* ---------- FSRS-5 ---------- */
  const clampD = d => Math.min(10, Math.max(1, d));
  const initS = g => Math.max(W[g - 1], 0.1);
  const initD = g => clampD(W[4] - Math.exp(W[5] * (g - 1)) + 1);
  const retr = (t, s) => Math.pow(1 + FACTOR * t / s, DECAY);
  const ivlOf = s => s / FACTOR * (Math.pow(st.s.retention, 1 / DECAY) - 1);
  const nextD = (d, g) => { const d2 = d - W[6] * (g - 3); return clampD(W[7] * initD(4) + (1 - W[7]) * (d + (d2 - d) * (10 - d) / 9)); };
  const sRecall = (d, s, r, g) => s * (1 + Math.exp(W[8]) * (11 - d) * Math.pow(s, -W[9]) * (Math.exp(W[10] * (1 - r)) - 1) * (g === 2 ? W[15] : 1) * (g === 4 ? W[16] : 1));
  const sForget = (d, s, r) => Math.min(s, W[11] * Math.pow(d, -W[12]) * (Math.pow(s + 1, W[13]) - 1) * Math.exp(W[14] * (1 - r)));
  const sShort = (s, g) => s * Math.exp(W[17] * (g - 3 + W[18]));
  const hash = str => { let h = 2166136261; for (const ch of str) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); } return (h >>> 0) / 4294967296; };
  function fuzz(ivl, seed) {               // spread reviews a little so cards learned together don't stay together
    if (ivl < 2.5) return Math.max(1, Math.round(ivl));
    const delta = ivl < 7 ? 1 : ivl < 20 ? Math.max(1, ivl * 0.15) : Math.max(2, ivl * 0.05);
    return Math.min(MAX_IVL, Math.round(ivl - delta + hash(seed) * 2 * delta));
  }

  // Returns the card after answering with grade g at time now. Pure: the caller decides whether to keep it.
  function answer(c0, g, now) {
    const c = Object.assign({}, c0), prev = c.st;
    const elapsedDays = c.last ? Math.round((dayStart(now) - dayStart(c.last)) / DAY) : 0;
    let sFor = gg => c.s;
    if (prev === 0) { c.s = initS(g); c.d = initD(g); sFor = gg => initS(gg); }
    else if (elapsedDays === 0) { sFor = gg => sShort(c0.s, gg); c.s = sFor(g); c.d = nextD(c0.d, g); }
    else {
      const r = retr(elapsedDays, c0.s);
      sFor = gg => (gg === 1 ? sForget(c0.d, c0.s, r) : sRecall(c0.d, c0.s, r, gg));
      c.s = sFor(g); c.d = nextD(c0.d, g);
    }
    c.reps = (c.reps || 0) + 1; c.last = now;
    const seed = c.id + c.reps;
    const toReview = days => { c.st = 2; c.step = 0; c.ivl = days; c.due = addDays(dayStart(now), days); };
    const ivlFor = gg => Math.min(MAX_IVL, Math.max(1, ivlOf(sFor(gg))));

    if (prev === 0 || prev === 1) {                       // new or learning: steps 1m → 10m → graduate
      const step = prev === 0 ? 0 : c.step || 0;
      if (g === 1) { c.st = 1; c.step = 0; c.due = now + LEARN[0] * MIN; }
      else if (g === 2) { c.st = 1; c.step = step; c.due = now + (step === 0 ? Math.round((LEARN[0] + LEARN[1]) / 2) : LEARN[step]) * MIN; }
      else if (g === 3 && step + 1 < LEARN.length) { c.st = 1; c.step = step + 1; c.due = now + LEARN[step + 1] * MIN; }
      else if (g === 3) toReview(fuzz(ivlFor(3), seed));
      else { const good = fuzz(ivlFor(3), seed); toReview(Math.max(fuzz(ivlFor(4), seed), good + 1, 2)); }
    } else if (prev === 3) {                              // relearning after a lapse
      if (g === 1) { c.step = 0; c.due = now + RELEARN[0] * MIN; }
      else if (g === 2) { c.due = now + Math.round(RELEARN[0] * 1.5) * MIN; }
      else { const good = fuzz(ivlFor(3), seed); toReview(g === 4 ? Math.max(fuzz(ivlFor(4), seed), good + 1) : good); }
    } else if (g === 1) {                                 // review card forgotten
      c.lapses = (c.lapses || 0) + 1; c.st = 3; c.step = 0; c.due = now + RELEARN[0] * MIN;
      if (c.lapses >= LEECH && !c.leech) { c.leech = true; c.sus = true; }
    } else {                                              // review card remembered: keep Hard < Good < Easy
      const hard = fuzz(ivlFor(2), seed);
      const good = Math.max(fuzz(ivlFor(3), seed), hard + 1);
      const easy = Math.max(fuzz(ivlFor(4), seed), good + 1);
      toReview(Math.min(MAX_IVL, g === 2 ? Math.max(1, hard) : g === 3 ? good : easy));
    }
    return c;
  }
  function label(c, g, now) {
    const n = answer(c, g, now), ms = n.due - now;
    if (n.st !== 2) return ms < HOUR ? `${Math.max(1, Math.round(ms / MIN))}m` : `${Math.round(ms / HOUR)}h`;
    const d = n.ivl;
    return d < 30 ? `${d}d` : d < 365 ? `${(d / 30).toFixed(d < 300 ? 1 : 0).replace(/\.0$/, '')}mo` : `${(d / 365).toFixed(1).replace(/\.0$/, '')}y`;
  }

  /* ---------- cards ---------- */
  // card ids: "<wordId>|r" Korean → English, "<wordId>|p" English → Korean, "g|<level>|<pattern>" grammar
  const parse = id => { const p = id.split('|'); return p[0] === 'g' ? { kind: 'g', lv: +p[1], p: p.slice(2).join('|') } : { kind: p[1], wid: p[0] }; };
  const deckOf = id => { const x = parse(id); return x.kind === 'g' ? x.lv : (unitOf[x.wid] || [0])[0]; };
  const noteOf = id => { const x = parse(id); return x.kind === 'g' ? id : x.wid; };
  const wordOf = id => { const x = parse(id), lv = deckOf(id); return levelData[lv] && levelData[lv][x.wid]; };
  const gramOf = id => { const x = parse(id); return (grammar[x.lv] || []).find(g => g.p === x.p); };
  const exists = id => (parse(id).kind === 'g' ? !!gramOf(id) : !!unitOf[parse(id).wid]);
  const inDecks = id => st.s.decks.includes(deckOf(id));
  const dirsOn = () => ['r', 'p'].filter(d => st.s.dirs[d]);

  // new cards in study order: unit by unit, a grammar card after every few words
  function newOrder() {
    const out = [], dirs = dirsOn();
    for (const lv of DECKS) {
      if (!st.s.decks.includes(lv)) continue;
      const words = [];
      for (const u of meta.levels[lv].units) for (const id of u.ids) {
        if (lv === BOOK) { const kid = levelData[BOOK] && levelData[BOOK][id] && levelData[BOOK][id].kid; if (kid && unitOf[kid] && st.s.decks.includes(unitOf[kid][0])) continue; }
        for (const d of dirs) words.push(`${id}|${d}`);
      }
      const gs = st.s.grammar && lv !== BOOK ? grammar[lv].map(g => `g|${lv}|${g.p}`) : [];
      const every = gs.length ? Math.max(1, Math.floor(words.length / gs.length)) : Infinity;
      let gi = 0;
      words.forEach((w, i) => { out.push(w); if ((i + 1) % every === 0 && gi < gs.length) out.push(gs[gi++]); });
      while (gi < gs.length) out.push(gs[gi++]);
    }
    return out;
  }

  function counts(now = Date.now()) {
    const t = st.days[dayKey(now)] || { n: 0, r: 0, x: 0 }, end = endOfToday(now);
    const touched = new Set(Object.values(st.c).filter(c => c.last && c.last >= dayStart(now)).map(c => noteOf(c.id)));
    let learn = 0, review = 0;
    const lrn = [], rev = [];
    for (const c of Object.values(st.c)) {
      if (c.sus || !inDecks(c.id) || !exists(c.id)) continue;
      if (c.buried === dayKey(now)) continue;
      if ((c.st === 1 || c.st === 3) && c.due < end) { learn++; lrn.push(c); }
      else if (c.st === 2 && c.due < end && !(touched.has(noteOf(c.id)) && c.last < dayStart(now))) { review++; rev.push(c); }
    }
    const revLeft = Math.max(0, st.s.maxReviews - (t.r || 0));
    rev.sort((a, b) => a.due - b.due || hash(a.id) - hash(b.id));
    const newLeft = Math.max(0, st.s.newPerDay + (t.x || 0) - (t.n || 0));
    const fresh = [], bn = st.bn && st.bn.day === dayKey(now) ? new Set(st.bn.ids) : null;
    if (newLeft) for (const id of newOrder()) { if (!st.c[id] && !touched.has(noteOf(id)) && !(bn && bn.has(id))) { fresh.push(id); touched.add(noteOf(id)); if (fresh.length >= newLeft) break; } }
    return { learn, lrn, review: Math.min(review, revLeft), rev: rev.slice(0, revLeft), fresh, newCount: fresh.length };
  }

  function nextCard(now = Date.now()) {
    if (sess.fixed) {                    // custom study: a fixed list, plus whatever of it is in learning
      const lrn = Object.values(st.c).filter(c => sess.fixed.has(c.id) && (c.st === 1 || c.st === 3) && c.due <= now).sort((a, b) => a.due - b.due);
      if (lrn.length) return lrn[0].id;
      const id = sess.list.find(i => !sess.done.has(i));
      if (id) return id;
      const soon = Object.values(st.c).filter(c => sess.fixed.has(c.id) && (c.st === 1 || c.st === 3)).sort((a, b) => a.due - b.due)[0];
      return soon ? soon.id : null;
    }
    const k = counts(now);
    const lrnNow = k.lrn.filter(c => c.due <= now).sort((a, b) => a.due - b.due);
    if (lrnNow.length) return lrnNow[0].id;
    const nNew = k.fresh.length, nRev = k.rev.length;
    if (nNew && nRev) {                  // mix new cards in evenly among the reviews
      const gap = Math.max(1, Math.floor(nRev / nNew));
      if (sess.sinceNew >= gap) return k.fresh[0];
      return k.rev[0].id;
    }
    if (nRev) return k.rev[0].id;
    if (nNew) return k.fresh[0];
    const ahead = k.lrn.filter(c => c.due <= now + LEARN_AHEAD).sort((a, b) => a.due - b.due);
    return ahead.length ? ahead[0].id : null;
  }

  function grade(g) {
    const s = sess, id = s.cur, now = Date.now();
    if (!id || !s.shown) return;
    const before = st.c[id], c0 = before || { id, st: 0, lv: deckOf(id) };
    const c = answer(c0, g, now), t = today(), tBefore = Object.assign({}, t);
    const wid = parse(id).kind !== 'g' && parse(id).wid, pBefore = wid ? progress.v[wid] : undefined;
    if (g === 1) c.ag = dayKey(now);
    st.c[id] = c;
    if (c0.st === 0) t.n++; else if (c0.st === 2) { t.r++; if (g === 1) t.ra++; } else t.l++;
    t.sec = (t.sec || 0) + Math.min(60, Math.round((now - (s.since || now)) / 1000));
    save();
    if (wid) {                            // keep the unit pages' New / Learning / Known in step
      const known = c.st === 2 && c.s >= 21;
      progress.v[wid] = g === 1 ? 1 : known ? 2 : progress.v[wid] === 2 ? 2 : 1;
      saveProgress();
    }
    s.undo.push({ id, before, t: tBefore, wid, pBefore, sinceNew: s.sinceNew });
    if (s.undo.length > 20) s.undo.shift();
    s.sinceNew = c0.st === 0 ? 0 : s.sinceNew + 1;
    if (s.fixed) s.done.add(id);
    if (g === 1) Mascots.react(false); else if (g >= 3) Mascots.react(true);
    advance();
  }
  function undo() {
    const s = sess, u = s && s.undo.pop();
    if (!u) return;
    if (u.before) st.c[u.id] = u.before; else delete st.c[u.id];
    st.days[dayKey(Date.now())] = u.t;
    if (u.wid) { if (u.pBefore === undefined) delete progress.v[u.wid]; else progress.v[u.wid] = u.pBefore; saveProgress(); }
    s.sinceNew = u.sinceNew;
    if (s.fixed) s.done.delete(u.id);
    save();
    s.cur = u.id; s.shown = false; s.typed = null; s.since = Date.now();
    render();
  }
  function advance() { Object.assign(sess, { cur: nextCard(), shown: false, typed: null, ok: null, since: Date.now() }); if (sess.cur && st.s.audio) autoSay(); render(); }
  function autoSay() { const id = sess.cur, x = parse(id); if (x.kind === 'r') { const w = wordOf(id); if (w) speak(w.w); } }

  /* ---------- views ---------- */
  const fmtN = (n, cls) => `<span class="n ${cls}">${n}</span>`;
  const deckName = lv => (lv === BOOK ? 'Textbook' : `Level ${lv}`);
  async function ensure(levels) { const need = [...new Set(levels)].filter(l => DECKS.includes(l) && !levelData[l]); if (need.length) { app.innerHTML = '<p class="loading">Loading cards…</p>'; await Promise.all(need.map(loadLevel)); } }
  const storedDecks = () => [...new Set(Object.keys(st.c).map(deckOf))];

  function banner() {
    const k = counts();
    const total = k.learn + k.review + k.newCount;
    return `<a class="rv-banner" href="#/review"><span><b>Review</b><small>Anki-style spaced repetition</small></span>
      <span class="nums">${fmtN(k.newCount, 'new')}${fmtN(k.learn, 'lrn')}${fmtN(k.review, 'rev')}</span><span class="btn primary">${total ? 'Study now' : 'Open'}</span></a>`;
  }

  async function view(sub, arg) {
    await ensure([...st.s.decks, ...storedDecks(), ...(st.s.decks.includes(BOOK) ? [BOOK] : [])]);
    if (sub === 'study') return viewStudy(arg);
    if (sub === 'stats') return viewStats();
    sess = null;
    return viewHome();
  }

  function viewHome() {
    const k = counts(), now = Date.now(), t = st.days[dayKey(now)] || {};
    const perDeck = lv => Object.values(st.c).filter(c => deckOf(c.id) === lv && !c.sus && c.due < endOfToday(now) && c.st !== 0).length;
    const nextDue = Object.values(st.c).filter(c => !c.sus && inDecks(c.id)).reduce((m, c) => Math.min(m, c.due), Infinity);
    const total = k.learn + k.review + k.newCount;
    const forgotten = Object.values(st.c).filter(c => c.ag === dayKey(now) && !c.sus).length;
    const studied = (t.n || 0) + (t.l || 0) + (t.r || 0);
    const s = st.s, chk = (name, on, text) => `<label class="ck"><input type="checkbox" data-rv="${name}" ${on ? 'checked' : ''}> ${text}</label>`;
    app.innerHTML = `<h1>Review</h1>
      <p class="lede">Spaced repetition, as in Anki: each card comes back just before you would forget it. Rate each answer honestly — the scheduler (FSRS) uses your ratings to space the next review.</p>
      <div class="rv-today card">
        <div class="rv-counts"><div>${fmtN(k.newCount, 'new')}<small>New</small></div><div>${fmtN(k.learn, 'lrn')}<small>Learning</small></div><div>${fmtN(k.review, 'rev')}<small>To review</small></div></div>
        ${total ? `<a class="btn primary big" href="#/review/study">Study now <kbd>Enter</kbd></a>`
          : `<p class="done-msg">Done for today${studied ? ` — ${studied} card${studied > 1 ? 's' : ''} studied` : ''}. ${nextDue < Infinity ? `Next card due ${nextDue < endOfToday(now) ? 'at ' + new Date(nextDue).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : new Date(nextDue).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })}.` : ''}</p>`}
        <p class="hint-line">${studied ? `Today: ${studied} answered · ` : ''}<a href="#/review/stats">Statistics</a></p>
      </div>
      <h2 class="section">Decks</h2>
      <p class="hint-line">Cards come from the decks you tick, in unit order. Due counts include cards you already started.</p>
      <div class="chips rv-decks">${DECKS.map(lv => `<button class="chip ${s.decks.includes(lv) ? 'on' : ''}" data-act="rv-deck" data-lv="${lv}">${deckName(lv)}${perDeck(lv) ? ` <span class="n rev">${perDeck(lv)}</span>` : ''}</button>`).join('')}</div>
      <h2 class="section">Custom study</h2>
      <div class="row wrap">
        <button class="btn" data-act="rv-extra">+10 new cards today</button>
        <a class="btn" href="#/review/study/forgotten">Forgotten today${forgotten ? ` (${forgotten})` : ''}</a>
        <a class="btn" href="#/review/study/ahead">Review ahead (next 3 days)</a>
        <a class="btn" href="#/review/study/leeches">Leeches</a>
      </div>
      <details class="rv-opts card"><summary>Options</summary>
        <div class="opt-grid">
          <label>New cards per day <input type="number" min="0" max="500" data-rv="newPerDay" value="${s.newPerDay}"></label>
          <label>Maximum reviews per day <input type="number" min="0" max="9999" data-rv="maxReviews" value="${s.maxReviews}"></label>
          <label>Desired retention <select data-rv="retention">${[0.8, 0.85, 0.9, 0.95].map(r => `<option value="${r}" ${s.retention === r ? 'selected' : ''}>${Math.round(r * 100)}%${r === 0.9 ? ' (recommended)' : ''}</option>`).join('')}</select></label>
        </div>
        <p class="q-kind">Card types</p>
        ${chk('dirs.r', s.dirs.r, 'Korean → English (recognise the word)')}
        ${chk('dirs.p', s.dirs.p, 'English → Korean (recall the word)')}
        ${chk('typeP', s.typeP, 'Type the answer for English → Korean cards')}
        ${chk('grammar', s.grammar, 'Include grammar patterns (levels 1–6)')}
        ${chk('audio', s.audio, 'Play the Korean word automatically')}
        <p class="hint-line">With both directions on, the second card of a word waits until the next day (burying siblings, as Anki does). Cards failed ${LEECH} times become leeches and are suspended until you bring them back.</p>
        <p class="q-kind">Keys while studying</p>
        <p class="hint-line"><kbd>Space</kbd> show answer · <kbd>1</kbd>–<kbd>4</kbd> Again / Hard / Good / Easy · <kbd>Z</kbd> undo · <kbd>B</kbd> bury · <kbd>S</kbd> suspend · <kbd>R</kbd> replay audio</p>
      </details>`;
  }

  function startSession(kind) {
    const now = Date.now();
    sess = { mode: kind || 'main', undo: [], sinceNew: 0, shown: false, typed: null };
    if (kind === 'forgotten') sess.list = Object.values(st.c).filter(c => c.ag === dayKey(now) && !c.sus).map(c => c.id);
    else if (kind === 'ahead') sess.list = Object.values(st.c).filter(c => c.st === 2 && !c.sus && inDecks(c.id) && c.due >= endOfToday(now) && c.due < endOfToday(now) + 3 * DAY).sort((a, b) => a.due - b.due).map(c => c.id);
    if (sess.list) { sess.fixed = new Set(sess.list); sess.done = new Set(); }
    sess.cur = nextCard(now); sess.since = now;
    if (sess.cur && st.s.audio) autoSay();
  }

  function viewStudy(kind) {
    if (kind === 'leeches') return viewLeeches();
    if (!sess || sess.mode !== (kind || 'main')) startSession(kind);
    const s = sess, id = s.cur;
    const back = '<a class="btn" href="#/review">Back</a>';
    const title = { forgotten: 'Forgotten today', ahead: 'Review ahead' }[kind] || 'Review';
    if (!id) {
      app.innerHTML = `<h1>${title}</h1><div class="stage result"><p class="score">끝!</p>
        <p>${s.fixed ? 'That was every card in this custom session.' : 'Congratulations — you have finished this deck for now.'}</p>
        <div class="row center">${s.undo.length ? '<button class="btn" data-act="rv-undo">Undo last <kbd>Z</kbd></button>' : ''}${back}<a class="btn" href="#/review/stats">Statistics</a></div></div>`;
      if (!s.cheered) { s.cheered = true; Mascots.cheer(1, 1); }
      return;
    }
    const k = s.fixed ? null : counts(), c = st.c[id] || { id, st: 0 }, x = parse(id), now = Date.now();
    const which = c.st === 0 ? 'new' : c.st === 2 ? 'rev' : 'lrn';
    const top = s.fixed ? `<p class="count">${s.list.length - s.done.size} left</p>`
      : `<p class="count rv-top">${[['new', k.newCount], ['lrn', k.learn], ['rev', k.review]].map(([cls, n]) => `<span class="n ${cls} ${cls === which ? 'cur' : ''}">${n}</span>`).join('')}</p>`;
    let front = '', answerHtml = '', tags = '';
    const typing = x.kind === 'p' && st.s.typeP;
    if (x.kind === 'g') {
      const g = gramOf(id);
      front = `<p class="q-kind">What does this pattern mean?</p><h2 class="pattern word" lang="ko">${esc(g.p)}</h2>`;
      answerHtml = `<div class="flash-body">${grammarCard(g).replace('<article class="card gram">', '<div class="gram">').replace(/<\/article>$/, '</div>')}</div>`;
    } else {
      const w = wordOf(id), b = wordBody(w);
      tags = `<div class="card-head center">${b.tags}</div>`;
      if (x.kind === 'r') {
        front = `<h2 class="word" lang="ko">${esc(w.w)}</h2>${sayBtn(w.w)}`;
        answerHtml = `${tags}<div class="flash-body">${b.body}</div>`;
      } else {
        front = `<p class="q-kind">Korean word for… (${esc(w.pos)})</p><p class="q-prompt en">${esc(w.m)}</p>${w.senses[0] && w.senses[0][1] ? `<p class="q-kind">${esc(w.senses[0][1])}</p>` : ''}`;
        if (typing) front += `<form data-form="rv-type" class="type-form" autocomplete="off"><input id="rvans" class="type-in ${s.typed !== null ? (s.ok ? 'right' : 'wrong') : ''}" lang="ko" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="한국어로 입력하세요" value="${s.typed !== null ? esc(s.typed) : ''}" ${s.typed !== null ? 'readonly' : ''} aria-label="Your answer in Korean">${s.typed === null ? '<button class="btn primary">Check <kbd>Enter</kbd></button>' : ''}</form>`;
        answerHtml = `<h2 class="word" lang="ko">${esc(w.w)}</h2>${sayBtn(w.w)}${typing && s.typed !== null ? `<p class="verdict ${s.ok ? 'ok' : 'no'}">${s.ok ? 'Correct' : 'Not quite'}</p>` : ''}${tags}<div class="flash-body">${b.body}</div>`;
      }
    }
    const badge = `${c.leech ? '<span class="tag t1">leech</span>' : ''}<span class="tag">${x.kind === 'g' ? 'grammar' : x.kind === 'r' ? 'Korean → English' : 'English → Korean'}</span><span class="tag">${deckName(deckOf(id))}</span>`;
    const suggested = typing && s.typed !== null ? (s.ok ? 3 : 1) : 0;
    app.innerHTML = `<h1>${title}</h1>${top}<div class="stage">
      <div class="flash rv-card ${which}"><div class="rv-badges">${badge}</div>${front}
        ${s.shown ? `<hr class="rv-sep">${answerHtml}` : x.kind === 'r' ? '<p class="hint">Recall the meaning, then show the answer.</p>' : ''}</div>
      <div class="row rv-grades">${s.shown
        ? GRADES.map(([g, name]) => `<button class="btn grow g${g} ${g === suggested ? 'sug' : ''}" data-act="rv-grade" data-g="${g}"><small>${label(c, g, now)}</small>${name} <kbd>${g}</kbd></button>`).join('')
        : typing ? '<button class="btn grow" data-act="rv-giveup">I don\'t know</button>' : '<button class="btn primary grow" data-act="rv-show">Show answer <kbd>Space</kbd></button>'}</div>
      <div class="row rv-tools">${s.undo.length ? '<button class="btn" data-act="rv-undo">Undo <kbd>Z</kbd></button>' : ''}<button class="btn" data-act="rv-bury">Bury <kbd>B</kbd></button><button class="btn" data-act="rv-suspend">Suspend <kbd>S</kbd></button><span class="spacer"></span>${back}</div></div>`;
    if (typing && s.typed === null) { const el = document.getElementById('rvans'); if (el) el.focus(); }
  }

  function checkTypedRv(v) {
    const s = sess, w = wordOf(s.cur);
    if (!w || s.typed !== null) return;
    const n = norm(v);
    if (!n) return;
    s.typed = v.trim();
    s.ok = accepted(w.w).includes(n) || Object.values(levelData[deckOf(s.cur)] || {}).some(y => y.m === w.m && accepted(y.w).includes(n));
    s.shown = true;
    render();
  }

  function viewLeeches() {
    const list = Object.values(st.c).filter(c => c.sus);
    const name = c => { const x = parse(c.id); if (x.kind === 'g') return `${x.p} (grammar)`; const w = wordOf(c.id); return w ? `${w.w} — ${w.m}` : c.id; };
    app.innerHTML = `<p class="crumb"><a href="#/review">Review</a></p><h1>Leeches and suspended cards</h1>
      <p class="lede">A leech is a card you have forgotten ${LEECH} or more times; it is suspended so it stops eating your time. Try learning it a different way — read its examples, write a sentence with it — then bring it back.</p>
      ${list.length ? `<div class="list">${list.map(c => `<div class="card rv-leech"><span lang="ko">${esc(name(c))}</span><small>${c.lapses || 0} lapses${c.leech ? ' · leech' : ''}</small><button class="btn" data-act="rv-unsus" data-id="${esc(c.id)}">Unsuspend</button></div>`).join('')}</div>` : '<p class="empty">No leeches or suspended cards.</p>'}`;
  }

  function viewStats() {
    const now = Date.now(), cards = Object.values(st.c), end = endOfToday(now);
    const by = { lrn: 0, young: 0, mature: 0, sus: 0 };
    for (const c of cards) { if (c.sus) by.sus++; else if (c.st === 1 || c.st === 3) by.lrn++; else if (c.st === 2) (c.ivl >= 21 ? by.mature++ : by.young++); }
    const unseen = newOrder().filter(id => !st.c[id]).length;
    // forecast: cards due each of the next 30 days
    const fc = Array.from({ length: 30 }, () => 0);
    for (const c of cards) if (!c.sus && c.st !== 0) { const d = Math.max(0, Math.floor((dayStart(Math.max(c.due, now)) - dayStart(now)) / DAY)); if (d < 30) fc[d]++; }
    const fmax = Math.max(1, ...fc);
    // heatmap: 26 weeks of answered cards
    const weeks = 26, sum = k => { const d = st.days[k]; return d ? (d.n || 0) + (d.l || 0) + (d.r || 0) : 0; };
    const first = addDays(dayStart(now), -(weeks - 1) * 7 - (new Date(dayStart(now)).getDay() + 6) % 7);   // a Monday, 26 weeks back
    const cells = [];
    let hmax = 1;
    for (let t = first; t <= now; t = addDays(t, 1)) { const v = sum(dayKey(t)); hmax = Math.max(hmax, v); cells.push([t, v]); }
    const lvl = v => (v ? Math.min(4, 1 + Math.floor(v / hmax * 3.999)) : 0);
    // retention over the last 30 days (review cards only), streak, totals
    let pass = 0, tot = 0, studiedDays = 0, streak = 0, all = 0, secs = 0;
    for (let i = 0; i < 30; i++) { const d = st.days[dayKey(addDays(now, -i))]; if (d) { tot += d.r || 0; pass += (d.r || 0) - (d.ra || 0); } }
    for (const d of Object.values(st.days)) { const n = (d.n || 0) + (d.l || 0) + (d.r || 0); all += n; secs += d.sec || 0; if (n) studiedDays++; }
    for (let i = sum(dayKey(now)) ? 0 : 1; ; i++) { if (sum(dayKey(addDays(now, -i)))) streak++; else break; }
    const t = st.days[dayKey(now)] || {};
    const bars = fc.map((n, i) => `<div class="fc-bar" title="${i === 0 ? 'Today' : i === 1 ? 'Tomorrow' : `In ${i} days`}: ${n}"><i style="height:${Math.round(n / fmax * 100)}%"></i></div>`).join('');
    app.innerHTML = `<p class="crumb"><a href="#/review">Review</a></p><h1>Statistics</h1>
      <div class="rv-stats">
        <div class="card"><h2>Today</h2><p class="big-n">${(t.n || 0) + (t.l || 0) + (t.r || 0)}</p><p class="hint-line">${t.n || 0} new · ${t.l || 0} learning · ${t.r || 0} review${t.r ? ` · ${t.ra || 0} forgotten` : ''}${t.sec ? ` · ${Math.round(t.sec / 60)} min` : ''}</p></div>
        <div class="card"><h2>Retention</h2><p class="big-n">${tot ? Math.round(pass / tot * 100) + '%' : '—'}</p><p class="hint-line">Reviews passed in the last 30 days (${pass} of ${tot}). Target: ${Math.round(st.s.retention * 100)}%.</p></div>
        <div class="card"><h2>Streak</h2><p class="big-n">${streak} day${streak === 1 ? '' : 's'}</p><p class="hint-line">${studiedDays} days studied · ${all.toLocaleString()} answers${secs ? ` · ${Math.round(secs / 3600 * 10) / 10} h` : ''}</p></div>
      </div>
      <div class="card"><h2>Cards</h2>
        <div class="rv-break">${[['new', 'Not started', unseen], ['lrn', 'Learning', by.lrn], ['young', 'Young (under 21 days)', by.young], ['mature', 'Mature (21 days +)', by.mature], ['sus', 'Suspended', by.sus]].map(([cls, name, n]) => `<div><span class="dot ${cls}"></span>${name}<b>${n.toLocaleString()}</b></div>`).join('')}</div>
        <p class="hint-line">"Not started" counts the cards waiting in the decks you have ticked.</p></div>
      <div class="card"><h2>Due in the next 30 days</h2><div class="fc">${bars}</div><div class="fc-axis"><span>Today</span><span>+2 weeks</span><span>+30 days</span></div>
        <p class="hint-line">${fc[0]} due today, ${fc[1]} tomorrow, ${fc.slice(0, 7).reduce((a, b) => a + b, 0)} this week.</p></div>
      <div class="card"><h2>Activity</h2><div class="heat" style="grid-template-rows:repeat(7, 1fr)">${cells.map(([t2, v]) => `<i class="h${lvl(v)}" title="${new Date(t2).toLocaleDateString()}: ${v} card${v === 1 ? '' : 's'}"></i>`).join('')}</div>
        <div class="heat-key">Less <i class="h0"></i><i class="h1"></i><i class="h2"></i><i class="h3"></i><i class="h4"></i> More</div></div>`;
  }

  /* ---------- export / import ---------- */
  const dump = () => st;
  function merge(d) {
    if (!d || typeof d.c !== 'object') return 0;
    let n = 0;
    for (const id in d.c) { const a = st.c[id], b = d.c[id]; if (b && (!a || (b.last || 0) > (a.last || 0))) { st.c[id] = b; n++; } }
    for (const k in d.days || {}) { const a = st.days[k] || {}, b = d.days[k]; st.days[k] = Object.fromEntries(['n', 'l', 'r', 'ra', 'x', 'sec'].map(f => [f, Math.max(a[f] || 0, b[f] || 0)])); }
    save();
    return n;
  }
  const reset = () => { st = { c: {}, days: {}, s: st.s }; save(); sess = null; };

  /* ---------- events ---------- */
  const onStudy = () => /^#\/review\/study/.test(location.hash) && sess;
  document.addEventListener('click', e => {
    const b = e.target.closest('[data-act^="rv-"]');
    if (!b) return;
    const act = b.dataset.act;
    if (act === 'rv-show') { sess.shown = true; return render(); }
    if (act === 'rv-giveup') { Object.assign(sess, { typed: '', ok: false, shown: true }); return render(); }
    if (act === 'rv-grade') return grade(+b.dataset.g);
    if (act === 'rv-undo') return undo();
    if (act === 'rv-bury' || act === 'rv-suspend') {
      const id = sess.cur, c = st.c[id], k = dayKey(Date.now());
      if (!id) return;
      if (act === 'rv-suspend') st.c[id] = Object.assign(c || { id, st: 0, lv: deckOf(id), due: 0 }, { sus: true });
      else if (c) c.buried = k;
      else { if (!st.bn || st.bn.day !== k) st.bn = { day: k, ids: [] }; st.bn.ids.push(id); }
      if (sess.fixed) sess.done.add(id);
      save(); return advance();
    }
    if (act === 'rv-deck') {
      const lv = +b.dataset.lv, on = st.s.decks.includes(lv);
      st.s.decks = on ? st.s.decks.filter(x => x !== lv) : [...st.s.decks, lv].sort();
      save(); sess = null; return render();
    }
    if (act === 'rv-extra') { const t = today(); t.x = (t.x || 0) + 10; save(); return render(); }
    if (act === 'rv-unsus') { const c = st.c[b.dataset.id]; if (c) { delete c.sus; if (c.leech) c.lapses = Math.floor(LEECH / 2); delete c.leech; save(); } return render(); }
  });
  document.addEventListener('change', e => {
    const k = e.target.dataset && e.target.dataset.rv;
    if (!k) return;
    const v = e.target.type === 'checkbox' ? e.target.checked : e.target.tagName === 'SELECT' ? +e.target.value : Math.max(0, Math.round(+e.target.value || 0));
    if (k.startsWith('dirs.')) {
      st.s.dirs[k.slice(5)] = v;
      if (!st.s.dirs.r && !st.s.dirs.p) st.s.dirs.r = true;
    } else st.s[k] = v;
    save(); sess = null;
    const open = !!document.querySelector('.rv-opts[open]');
    render().then(() => { const d = document.querySelector('.rv-opts'); if (d && open) d.open = true; });
  });
  document.addEventListener('submit', e => {
    if (e.target.dataset.form !== 'rv-type') return;
    e.preventDefault();
    checkTypedRv(document.getElementById('rvans').value);
  });
  document.addEventListener('keydown', e => {
    if (e.isComposing || e.metaKey || e.ctrlKey || e.altKey) return;
    if (location.hash === '#/review' && e.key === 'Enter' && !e.target.matches('input, select, textarea, button, summary')) { const a = app.querySelector('a.big'); if (a) { e.preventDefault(); a.click(); } return; }
    if (!onStudy() || (e.target.matches('input, textarea, select') && !e.target.readOnly)) return;
    const click = sel => { const el = app.querySelector(sel); if (el) { e.preventDefault(); el.click(); return true; } return false; };
    if ((e.key === ' ' || e.key === 'Enter') && !sess.shown) return click('[data-act="rv-show"]');
    if (e.key === 'Enter' && sess.shown) return click('.rv-grades .sug') || click('[data-act="rv-grade"][data-g="3"]');
    if (/^[1-4]$/.test(e.key) && sess.shown) return click(`[data-act="rv-grade"][data-g="${e.key}"]`);
    if (e.key === 'z' || e.key === 'Z') return click('[data-act="rv-undo"]');
    if (e.key === 'b' || e.key === 'B') return click('[data-act="rv-bury"]');
    if (e.key === 's' || e.key === 'S') return click('[data-act="rv-suspend"]');
    if (e.key === 'r' || e.key === 'R') return click('.rv-card .say');
  });

  return { view, banner, dump, merge, reset, buddyLevel: () => st.s.decks[0] || 1, _answer: answer, _st: () => st };
})();
