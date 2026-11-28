/* Write sentences: practice tasks per unit, a quick offline check, AI feedback (Gemini, then a backup service), and a notebook.
   Uses helpers from app.js (esc, koLine, sayBtn, unitWords, unitGrammar, levelData, meta, BOOK, LEVEL_NAMES, Mascots). */
'use strict';

const AI_KEY = 'hangeoreum.ai', NOTE_KEY = 'hangeoreum.sentences';
const aiState = (() => { try { return JSON.parse(localStorage.getItem(AI_KEY)) || {}; } catch (e) { return {}; } })();
const saveAi = () => { try { localStorage.setItem(AI_KEY, JSON.stringify(aiState)); } catch (e) { /* ignore */ } };
let aiStatus = null;            // {gemini, backups: ['Cerebras', …], needCode} from GET /api/check, or {offline:true}
const loadNotes = () => { try { return JSON.parse(localStorage.getItem(NOTE_KEY)) || []; } catch (e) { return []; } };
const saveNotes = n => { try { localStorage.setItem(NOTE_KEY, JSON.stringify(n.slice(-500))); } catch (e) { /* ignore */ } };

/* Google resets the free daily quota at midnight Pacific time; work out when that is, in ms. */
function nextPacificMidnight() {
  const now = new Date(), pt = new Date(now.toLocaleString('en-US', { timeZone: 'America/Los_Angeles' }));
  const mid = new Date(pt); mid.setHours(24, 0, 0, 0);
  return now.getTime() + (mid - pt);
}
const geminiOff = () => aiState.geminiOffUntil && Date.now() < aiState.geminiOffUntil;
const fmtTime = t => new Date(t).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' });

/* ---------- quick offline checks (a hint, not a judgement) ---------- */
const parts = ch => { const c = ch.charCodeAt(0) - 0xAC00; return c >= 0 && c < 11172 ? [Math.floor(c / 588), Math.floor((c % 588) / 28)] : null; };
/* Does the sentence contain this stem, allowing the last syllable to change (마시→마셔, 듣→들, 춥→추워, 좋아하→좋아해)? */
function hasStem(s, stem) {
  if (!stem) return false;
  if (s.includes(stem)) return true;
  const head = stem.slice(0, -1), last = parts(stem.slice(-1));
  if (!last) return false;
  for (let i = s.indexOf(head); i !== -1 && i + head.length < s.length; i = s.indexOf(head, i + 1)) {
    const p = parts(s.charAt(i + head.length) || ' ');
    if (p && p[0] === last[0] && (p[1] === last[1] || head.length >= 1)) return true;
  }
  return false;
}
function usesWord(sentence, w) {
  const s = sentence.replace(/\s+/g, '');
  const m = w.match(/^(.+?)\((을|를)\) ?하다$/);
  if (m) return s.includes(m[1].replace(/\s+/g, ''));
  const base = w.replace(/\([^)]*\)\s*/g, '').replace(/^-/, '').trim();
  return base.split(/\s+/).every(t => (t.length > 1 && t.endsWith('다') ? hasStem(s, t.slice(0, -1)) : s.includes(t.replace(/[?.!]/g, ''))));
}
function grammarKeys(p) {
  const keys = new Set();
  for (const variant of [p.replace(/\(으\)/g, '').replace(/[()]/g, ''), p.replace(/\([^)]*\)/g, '')]) {
    for (let alt of variant.split(/\s*\/\s*|\s*·\s*/)) {
      alt = alt.replace(/^[-~]/, '').replace(/^[ㄱ-ㅎ]/, '').replace(/\s+/g, '').replace(/[?.!]/g, '');
      if (alt.length > 1 && alt.endsWith('다')) alt = alt.slice(0, -1);
      if (alt) keys.add(alt);
    }
  }
  return [...keys];
}
const AEO = new Set([0, 1, 4, 6, 9, 14]);       // vowels -아/어 can contract into: ㅏ ㅐ ㅓ ㅕ ㅘ ㅝ (가서, 해서, 와서, 마셔서…)
function usesGrammar(sentence, p) {
  const s = sentence.replace(/\s+/g, '');
  return grammarKeys(p).some(k => {
    if (hasStem(s, k)) return true;                               // also catches 되 → 돼, 하 → 해 at the end
    if (/^[아어]/.test(k) && k.length > 1) {                        // -아서/어서 merged into the verb: 와서, 해서
      const rest = k.slice(1);
      for (let i = s.indexOf(rest); i > 0; i = s.indexOf(rest, i + 1)) { const v = parts(s.charAt(i - 1)); if (v && AEO.has(v[1])) return true; }
    }
    return false;
  });
}

/* ---------- tasks ---------- */
const KINDS = [['mixed', 'Mixed'], ['word', 'Words'], ['grammar', 'Grammar'], ['both', 'Word + grammar'], ['translate', 'Translate']];
const pickOne = a => a[Math.floor(Math.random() * a.length)];
function poolsFor(l, u) {
  const words = unitWords(l, u).filter(x => (l === BOOK ? !['phrase', 'expression'].includes(x.pos) && !/o'clock|won$|^\d|\d:\d/.test(x.m) : ['noun', 'verb', 'adjective', 'adverb'].includes(x.pos)));
  const fresh = words.filter(x => (progress.v[x.id] || 0) !== 2);
  const gl = l === BOOK ? 1 : l, gu = l === BOOK ? Math.min(u, meta.levels[1].core) : u;
  const grammar = unitGrammar(gl, gu).map(x => x.g);
  const pairs = [];
  for (const x of words) for (const e of x.x || []) if (e[1]) pairs.push({ ko: e[0], en: e[1], hint: x });
  for (const g of grammar) for (const e of g.x || []) if (e[1]) pairs.push({ ko: e[0], en: e[1], hint: g });
  return { words: fresh.length >= 3 ? fresh : words, grammar, pairs };
}
function makeTask(l, u, want) {
  const P = poolsFor(l, u);
  const can = { word: P.words.length > 0, grammar: P.grammar.length > 0, both: P.words.length > 0 && P.grammar.length > 0, translate: P.pairs.length > 0 };
  let kind = want === 'mixed' ? pickOne(Object.keys(can).filter(k => can[k])) : want;
  if (!can[kind]) kind = can.both ? 'both' : can.word ? 'word' : 'grammar';
  const w = () => { const x = pickOne(P.words); return { w: x.w, m: x.m, ref: x }; };
  const g = () => { const x = pickOne(P.grammar); return { p: x.p, m: x.m, ref: x }; };
  if (kind === 'word') { const a = w(); let b = Math.random() < 0.35 ? w() : null; if (b && b.w === a.w) b = null; return { kind, words: b ? [a, b] : [a], grammar: [] }; }
  if (kind === 'grammar') return { kind, words: [], grammar: [g()] };
  if (kind === 'both') return { kind, words: [w()], grammar: [g()] };
  const pr = pickOne(P.pairs);
  return { kind, words: [], grammar: [], english: pr.en, reference: pr.ko, hint: pr.hint };
}
function taskText(t) {
  const W = t.words.map(x => `<b lang="ko">${esc(x.w)}</b> <span class="muted">(${esc(x.m)})</span>`), G = t.grammar.map(x => `<b lang="ko">${esc(x.p)}</b> <span class="muted">(${esc(x.m)})</span>`);
  if (t.kind === 'translate') return `Translate into Korean: <q>${esc(t.english)}</q>`;
  return `Write a Korean sentence using ${[...W, ...G].join(' and ')}.`;
}
function examplesFor(t) {
  const out = [];
  for (const x of t.words) { const r = x.ref; if (r.x) r.x.forEach(e => out.push(e)); else (r.senses[0] ? r.senses[0][2] : []).forEach(e => out.push([e])); }
  for (const x of t.grammar) { const r = x.ref; if (r.x) r.x.forEach(e => out.push(e)); else (r.s || []).forEach(s => s[1].forEach(e => out.push([e]))); }
  if (t.kind === 'translate') out.push([t.reference, t.english]);
  return out.slice(0, 5);
}

/* ---------- AI ---------- */
async function fetchStatus() {
  if (aiStatus) return aiStatus;
  try { const r = await fetch('api/check', { headers: { accept: 'application/json' } }); aiStatus = r.ok ? await r.json() : { offline: true }; if (aiStatus.gemini === undefined) aiStatus = { offline: true }; }
  catch (e) { aiStatus = { offline: true }; }
  return aiStatus;
}
async function askAI(sentence, t, levelLabel) {
  const payload = { sentence, level: levelLabel, prefer: geminiOff() ? 'backup' : undefined,
    task: { kind: t.kind, words: t.words.map(x => ({ w: x.w, m: x.m })), grammar: t.grammar.map(x => ({ p: x.p, m: x.m })), english: t.english, reference: t.reference } };
  const r = await fetch('api/check', { method: 'POST', headers: { 'content-type': 'application/json', 'x-access-code': aiState.code || '' }, body: JSON.stringify(payload) });
  const d = await r.json().catch(() => ({ ok: false, error: 'upstream' }));
  if (r.status === 401) d.error = 'access-code';
  if (d.ok && d.fallback === 'gemini-daily') { aiState.geminiOffUntil = nextPacificMidnight(); saveAi(); }
  if (d.ok && d.provider === 'Gemini' && aiState.geminiOffUntil) { delete aiState.geminiOffUntil; saveAi(); }   // Gemini answered again
  if (!d.ok && d.error === 'all-limits' && d.gemini === 'daily') { aiState.geminiOffUntil = nextPacificMidnight(); saveAi(); }
  return d;
}

/* ---------- view ---------- */
function aiBanner() {
  if (!aiStatus) return '<p class="ai-note">Checking whether AI feedback is set up…</p>';
  if (aiStatus.offline) return '<p class="ai-note">AI feedback isn\'t reachable here (it runs on the deployed Vercel site, or locally with <code>npx vercel dev</code>). The quick check below still works.</p>';
  const bk = aiStatus.backups || [];
  if (!aiStatus.gemini && !bk.length) return '<p class="ai-note">AI feedback is off: no API key has been added in Vercel yet. The quick check below still works.</p>';
  if (geminiOff()) return `<p class="ai-note warn" role="status"><b>Gemini's free daily limit is used up.</b> ${bk.length ? `Checking with ${esc(bk.join(' / '))} instead` : 'No backup service is set up, so AI feedback is paused'} until about ${esc(fmtTime(aiState.geminiOffUntil))} (Google resets the quota at midnight Pacific time).</p>`;
  return `<p class="ai-note ok">AI feedback: ${aiStatus.gemini ? 'Gemini' : esc(bk[0])}${aiStatus.gemini && bk.length ? `, with ${esc(bk.join(' then '))} as backup` : ''}.</p>`;
}
function providerLine(d) {
  if (!d.ok) return '';
  const who = esc(d.provider);
  const why = { 'gemini-daily': ` — Gemini's free daily limit just ran out, so ${who} checked this and will keep checking until the reset`,
    'gemini-minute': ` — Gemini's per-minute limit was hit, so ${who} checked this one`, 'gemini-off': " — Gemini's daily limit is used up",
    'gemini-error': ` — Gemini had a problem, so ${who} checked this one`, 'gemini-missing': '' }[d.fallback] || '';
  return `<p class="by ${d.provider === 'Gemini' ? 'gemini' : 'backup'}">Checked by ${who}${why}.</p>`;
}
function resultHTML(s) {
  const r = s.result; if (!r) return '';
  const quick = r.quick.map(q => `<li class="${q.ok ? 'yes' : 'maybe'}">${q.ok ? '✓' : '?'} <span lang="ko">${esc(q.label)}</span> ${q.ok ? 'used' : '— not spotted automatically; check spelling or conjugation'}</li>`).join('');
  let ai = '';
  if (r.loading) ai = '<p class="ai-wait">Asking the AI checker…</p>';
  else if (r.ai && r.ai.ok) {
    const f = r.ai.feedback, label = { correct: 'Correct', almost: 'Almost there', incorrect: 'Needs work' }[f.verdict];
    ai = `<div class="ai ${f.verdict}"><p class="verdict-line"><span class="verdict ${f.verdict}">${label}</span></p>
      ${f.corrected && f.corrected.trim() !== s.given.trim() ? `<p class="lbl">Corrected</p><p class="fixed" lang="ko">${esc(f.corrected)} ${sayBtn(f.corrected)}</p>` : ''}
      ${f.translation ? `<p class="lbl">Meaning</p><p>${esc(f.translation)}</p>` : ''}
      ${f.explanation.length ? `<p class="lbl">Notes</p><ul class="notes">${f.explanation.map(e => `<li>${esc(e)}</li>`).join('')}</ul>` : ''}
      ${f.uses.length ? `<ul class="uses">${f.uses.map(u => `<li class="${u.used ? 'yes' : 'no'}">${u.used ? '✓' : '✗'} <span lang="ko">${esc(u.target)}</span>${u.note ? ` — ${esc(u.note)}` : ''}</li>`).join('')}</ul>` : ''}
      ${f.natural ? `<p class="lbl">More natural</p><p lang="ko">${esc(f.natural)} ${sayBtn(f.natural)}</p>` : ''}
      ${providerLine(r.ai)}</div>`;
  } else if (r.ai) {
    const msg = { 'all-limits': "All the AI limits are used up for now (Gemini's resets at midnight Pacific time). The quick check above still works.",
      'not-configured': 'AI feedback is off: no API key has been added in Vercel yet.', 'access-code': 'The AI checker needs the access code you set in Vercel.',
      offline: 'AI feedback isn\'t reachable from here.' }[r.ai.error] || `The AI checker had a problem${r.ai.detail ? ` (${esc(r.ai.detail)})` : ''}. Try again in a moment.`;
    ai = `<p class="ai-note warn">${msg}</p>${r.ai.error === 'access-code' ? '<form data-form="code" class="code-form"><input id="code" type="password" placeholder="Access code" aria-label="Access code"><button class="btn">Save</button></form>' : ''}`;
  }
  const ex = examplesFor(s.task);
  return `<div class="card result-card"><p class="lbl">Quick check</p><ul class="quick">${quick || '<li class="yes">Written in Hangul ✓</li>'}</ul>${ai}
    ${ex.length ? `<details class="models"><summary>Example sentences</summary><ul class="ex">${ex.map(e => koLine(e[0], e[1])).join('')}</ul></details>` : ''}</div>`;
}
function viewWrite(head, l, u, key) {
  if (!session || session.kind !== 'write' || session.key !== key) session = { kind: 'write', key, want: (session && session.want) || 'mixed', task: makeTask(l, u, 'mixed'), given: '', result: null };
  const s = session, t = s.task;
  const recent = loadNotes().filter(n => n.deck === key).slice(-5).reverse();
  app.innerHTML = head + `<div class="write">
    <div class="toolbar"><div class="chips">${KINDS.map(([k, label]) => `<button class="chip ${s.want === k ? 'on' : ''}" data-act="wkind" data-k="${k}">${label}</button>`).join('')}</div></div>
    <div id="ai-banner">${aiBanner()}</div>
    <div class="card task"><p class="lbl">${{ word: 'Word', grammar: 'Grammar', both: 'Word + grammar', translate: 'Translate' }[t.kind]}</p><p class="task-text">${taskText(t)}</p>
      ${t.kind === 'translate' && t.hint ? `<p class="muted small">Hint: <span lang="ko">${esc(t.hint.w || t.hint.p)}</span></p>` : ''}</div>
    <form data-form="write" class="write-form" autocomplete="off">
      <textarea id="sent" lang="ko" rows="3" maxlength="300" placeholder="한국어로 문장을 써 보세요." aria-label="Your sentence in Korean" ${s.result && s.result.loading ? 'readonly' : ''}>${esc(s.given)}</textarea>
      <div class="row"><button class="btn primary">Check <kbd>Ctrl</kbd>+<kbd>Enter</kbd></button><button type="button" class="btn" data-act="wnew">New task</button></div>
    </form>
    <div id="wresult">${resultHTML(s)}</div>
    ${recent.length ? `<h2 class="section">Your recent sentences here</h2><ul class="notebook">${recent.map(noteLi).join('')}</ul><p class="hint-line"><a href="#/sentences">All my sentences →</a></p>` : ''}
    <p class="hint-line">The quick check only looks for the target word and pattern. AI feedback judges grammar and meaning; it is usually right but can still make mistakes.</p></div>`;
  if (!aiStatus) fetchStatus().then(() => { const b = document.getElementById('ai-banner'); if (b) b.innerHTML = aiBanner(); });
  const ta = document.getElementById('sent'); if (ta && !s.result) ta.focus();
}
const noteLi = n => `<li class="${n.verdict || 'none'}"><span lang="ko">${esc(n.sentence)}</span>${n.corrected && n.corrected !== n.sentence ? `<span class="fix" lang="ko">→ ${esc(n.corrected)}</span>` : ''}<small>${esc(n.task)} · ${new Date(n.t).toLocaleDateString()}${n.verdict ? ` · ${n.verdict}` : ''}</small></li>`;

async function submitWrite() {
  const s = session; if (!s || s.kind !== 'write' || (s.result && s.result.loading)) return;
  const text = (document.getElementById('sent').value || '').trim();
  if (!/[가-힣]/.test(text)) { s.given = text; s.result = { quick: [{ ok: false, label: 'Write the sentence in Hangul' }] }; return render(); }
  s.given = text;
  const t = s.task;
  const quick = [...t.words.map(x => ({ ok: usesWord(text, x.w), label: x.w })), ...t.grammar.map(x => ({ ok: usesGrammar(text, x.p), label: x.p }))];
  s.result = { quick, loading: true };
  const [, u] = s.key.split('/'), lvl = +s.key.split('/')[0], label = lvl === BOOK ? 'beginner (TOPIK 1), textbook' : `TOPIK ${lvl} (${LEVEL_NAMES[lvl]})`;
  await fetchStatus();
  const note = { t: Date.now(), deck: s.key, task: t.kind === 'translate' ? `Translate: ${t.english}` : [...t.words.map(x => x.w), ...t.grammar.map(x => x.p)].join(' + '), sentence: text };
  if (aiStatus.offline || (!aiStatus.gemini && !(aiStatus.backups || []).length)) {
    s.result = { quick, ai: aiStatus.offline ? { ok: false, error: 'offline' } : { ok: false, error: 'not-configured' } };
    Mascots.react(quick.every(q => q.ok));
  } else {
    render();
    let d; try { d = await askAI(text, t, label); } catch (e) { d = { ok: false, error: 'upstream', detail: 'network error' }; }
    if (session !== s) return;
    s.result = { quick, ai: d };
    if (d.ok) { note.verdict = d.feedback.verdict; note.corrected = d.feedback.corrected; note.by = d.provider; Mascots.react(d.feedback.verdict !== 'incorrect'); }
  }
  const notes = loadNotes(); notes.push(note); saveNotes(notes);
  render();
}

function viewSentences() {
  const notes = loadNotes().slice().reverse();
  app.innerHTML = `<h1>My sentences</h1><p class="lede">${notes.length} sentence${notes.length === 1 ? '' : 's'} you've written, newest first. They're saved in this browser and included in Export progress.</p>
    ${notes.length ? `<ul class="notebook">${notes.map(n => noteLi(n).replace('<small>', `<small><a href="#/L/${n.deck.split('/')[0]}/U/${n.deck.split('/')[1]}/write">${n.deck.split('/')[0] == BOOK ? 'Textbook' : 'Level ' + n.deck.split('/')[0]} · Unit ${n.deck.split('/')[1]}</a> · `)).join('')}</ul>
    <div class="toolbar"><span class="spacer"></span><button class="btn" data-act="wclear">Clear all sentences</button></div>` : '<p class="empty">Nothing yet. Open any unit and choose "Write".</p>'}`;
}

document.addEventListener('click', e => {
  const b = e.target.closest('[data-act]'); if (!b) return;
  const act = b.dataset.act;
  if (act === 'wkind' || act === 'wnew') {
    const s = session; if (!s || s.kind !== 'write') return;
    if (act === 'wkind') s.want = b.dataset.k;
    const [l, u] = s.key.split('/').map(Number);
    Object.assign(s, { task: makeTask(l, u, s.want), given: '', result: null }); Mascots.move('next'); render();
  }
  if (act === 'wclear' && b.dataset.sure) { saveNotes([]); render(); }
  else if (act === 'wclear') { b.dataset.sure = '1'; b.textContent = 'Click again to delete all sentences'; }
});
document.addEventListener('submit', e => {
  if (e.target.dataset.form === 'write') { e.preventDefault(); submitWrite(); }
  if (e.target.dataset.form === 'code') { e.preventDefault(); aiState.code = document.getElementById('code').value.trim(); saveAi(); if (session && session.kind === 'write') { session.result = null; render(); } }
});
document.addEventListener('keydown', e => { if (e.target.id === 'sent' && e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.isComposing) { e.preventDefault(); submitWrite(); } });
