/* KorLearn — hanja (漢字) character breakdown and character pages.
   Character meanings come from data/hanja.json, built by tools/build_hanja.py. */
'use strict';

const Hanja = (() => {
  let data = {};
  const isHan = c => /[㐀-鿿豈-﫿]/.test(c);
  const load = () => fetch('data/hanja.json').then(r => (r.ok ? r.json() : {})).then(d => { data = d; }).catch(() => { /* breakdown just stays hidden */ });
  const short = m => (m || '').split(' · ')[0];

  // one chip per character: 旅 나그네 여 — links to the character's page
  function line(origin) {
    if (!origin || !isHan(origin)) return '';
    const cs = [...origin].filter(isHan);
    return `<p class="hj" aria-label="Characters">${cs.map(c => {
      const d = data[c];
      return `<a class="hj-c" href="#/hanja/${encodeURIComponent(c)}" title="${d ? esc(d[1]) : 'Character page'}"><b>${esc(c)}</b>${d ? `<small lang="ko">${esc(short(d[1]))} <i>${esc(d[0])}</i></small>` : ''}</a>`;
    }).join('')}</p>`;
  }

  async function view(c) {
    if (!allWords) {
      app.innerHTML = '<p class="loading">Loading all words…</p>';
      await Promise.all(DECKS.map(loadLevel));
      allWords = DECKS.flatMap(l => Object.values(levelData[l]));
    }
    const d = data[c];
    const words = c ? allWords.filter(x => x.origin.includes(c)).sort((a, b) => unitOf[a.id][0] - unitOf[b.id][0] || a.w.length - b.w.length) : [];
    const row = x => {
      const [l, u] = unitOf[x.id];
      return `<tr><td class="w"><a href="#/L/${l}/U/${u}/words" lang="ko">${esc(x.w)}</a></td><td class="h">${[...x.origin].map(ch => isHan(ch) && ch !== c && data[ch] ? `<a href="#/hanja/${encodeURIComponent(ch)}">${esc(ch)}</a>` : ch === c ? `<b>${esc(ch)}</b>` : esc(ch)).join('')}</td>
        <td>${esc(x.m)}</td><td class="c hide-s">${l === BOOK ? 'Textbook' : `Level ${l}`} · ${u}</td></tr>`;
    };
    app.innerHTML = `<p class="crumb"><a href="#/search">Search</a> · Hanja</p>
      <div class="hj-head"><span class="hj-big" lang="zh">${esc(c || '?')}</span>
        <div>${d ? `<p class="hj-read" lang="ko">${esc(d[0])}</p><p class="meaning" lang="ko">${esc(d[1])}</p>` : `<p class="meaning">${c ? 'No meaning on file for this character.' : 'Type a character to look it up.'}</p>`}
          <p class="hint-line">${words.length ? `Used in ${words.length} word${words.length > 1 ? 's' : ''} in this app.` : c ? 'Not used by any word in this app.' : ''}</p></div></div>
      <form class="toolbar" data-form="hanja"><input type="search" id="hjq" placeholder="Another character, e.g. 學" aria-label="Look up a hanja character" lang="zh"><button class="btn">Look up</button></form>
      ${words.length ? `<div class="table-wrap"><table class="idx"><thead><tr><th>Word</th><th>漢字</th><th>Meaning</th><th class="hide-s">Unit</th></tr></thead><tbody>${words.map(row).join('')}</tbody></table></div>` : ''}
      <p class="hint-line">Character meanings and readings: the character dictionary in the Anki deck “Korean by LewisReach”. Click any other character in the list to open it.</p>`;
  }

  document.addEventListener('submit', e => {
    if (e.target.dataset.form !== 'hanja') return;
    e.preventDefault();
    const c = [...document.getElementById('hjq').value].find(isHan);
    if (c) location.hash = `#/hanja/${encodeURIComponent(c)}`;
  });

  return { load, line, view, get: c => data[c] };
})();
