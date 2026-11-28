# Build the Textbook deck from content/textbook.txt.
#   python tools/build_textbook.py krdict.json .
# For each entry the learners' dictionary (krdict) supplies hanja/loanword origin, part of speech and Korean example
# sentences. The right homonym (e.g. 배 stomach, not ship) is chosen by overlap with the textbook's English meaning;
# when nothing overlaps, no dictionary data is attached and only the textbook meaning is shown.
# Output: data/L7.json (words) and data/book.json (units of 50 in textbook page order).
import sys, json, re, collections, unicodedata
KR, APP = sys.argv[1], sys.argv[2]
UNIT = 50
POS = {'명사': 'noun', '동사': 'verb', '형용사': 'adjective', '부사': 'adverb', '관형사': 'determiner', '접사': 'affix', '의존 명사': 'bound noun',
       '수사': 'numeral', '대명사': 'pronoun', '감탄사': 'interjection', '품사 없음': 'expression', '조사': 'particle', '보조 동사': 'auxiliary verb', '보조 형용사': 'auxiliary adjective', '어미': 'ending'}
STOP = set('to be a an the of for or is s counter short used something someone sb sth'.split())
clean = lambda s: re.sub(r'\s+', ' ', s or '').strip()
def stem(t):
    if len(t) > 5 and t.endswith('ing'): t = t[:-3]
    elif len(t) > 4 and t.endswith('ies'): t = t[:-3] + 'y'
    elif len(t) > 4 and t.endswith('ed'): t = t[:-2]
    elif len(t) > 3 and t.endswith('s') and not t.endswith('ss'): t = t[:-1]
    return t
def toks(s):
    s = unicodedata.normalize('NFKD', (s or '').lower()).encode('ascii', 'ignore').decode().replace("'", '')
    return {stem(t) for t in re.findall(r"[a-z0-9]+", s) if t not in STOP}
def overlap(a, b):                                                  # also counts lunch~lunchtime, exist~existent
    return sum(1 for x in a if x in b or (len(x) >= 4 and any(len(y) >= 4 and (y.startswith(x) or x.startswith(y)) for y in b)))

E = json.load(open(KR, encoding='utf-8'))
by = collections.defaultdict(list)
for e in E:
    if e['unit'] in ('단어', '') or e['pos'] in ('의존 명사', '수사', '접사'): by[e['w'].lstrip('-')].append(e)

def forms(w):
    w = w.lstrip('-')
    out = [w]
    a = re.sub(r'\([^)]*\)\s*', '', w).strip()                    # (배가) 고프다 → 고프다 ; 공부(를) 하다 → 공부 하다
    out += [a, a.replace(' ', ''), w.replace('(', '').replace(')', '').replace(' ', '')]   # 공부하다, 아침밥
    m = re.match(r'^(.+?)\((을|를)\) 하다$', w)
    if m: out += [m.group(1) + '하다', m.group(1)]
    return [f for i, f in enumerate(out) if f and f not in out[:i]]

def pick(word, meaning):
    want = toks(meaning)
    best, best_score = None, 0
    for f in forms(word):
        for e in by.get(f, []):
            senses = [s for s in e['senses'] if s['en'] and s['en'][0]]
            for i, s in enumerate(senses):
                ov = overlap(want, toks(s['en'][0])) * 2 + overlap(want, toks(s['en'][1]))
                if not ov: continue
                sc = ov + (e['lv'] in ('초급', '중급', '고급')) * .5 - i * .6 + (f == forms(word)[0]) * .3
                if sc > best_score: best, best_score = (e, i), sc
    if best is None:                                              # nothing overlaps: accept only an unambiguous graded word
        graded = [e for e in by.get(forms(word)[0], []) if e['lv'] in ('초급', '중급', '고급') and any(x['en'] and x['en'][0] for x in e['senses'])]
        if len(graded) == 1: return (graded[0], 0), 1
    return best, best_score

# Checked by hand: the sense the textbook means, where English wording alone picks the wrong one (None = attach nothing).
OVERRIDE = {'뒤': 0, '밑': 0, '똑똑하다': 1, '계시다': 1, '-들': None, '새벽': 0, '여자': 0,
            '개': ('의존 명사', 0), '제': ('품사 없음', 0)}         # 개 the counter (not the dog or the suffix); 제 = 저의 "my"
def apply_override(word, hit):
    if word not in OVERRIDE: return hit
    o = OVERRIDE[word]
    if o is None: return None
    cands = by.get(forms(word)[0], [])
    if isinstance(o, tuple):
        e = next((x for x in sorted(cands, key=lambda x: x['lv'] == '없음') if x['pos'] == o[0]), None)
        return (e, o[1]) if e else None
    e = (hit or (None,))[0] or next((x for x in cands if x['lv'] in ('초급', '중급', '고급')), None)
    return (e, o) if e else None

def senses_out(e, first):
    ss = [s for s in e['senses'] if s['en'] and s['en'][0]]
    s = ss[first]
    sent = sorted({clean(x) for t, xs in s['ex'] if t == '문장' for x in xs if 6 <= len(clean(x)) <= 42}, key=len)
    phr = [clean(x) for t, xs in s['ex'] if t == '구' for x in xs if clean(x)]
    lemma, d = clean(s['en'][0]), clean(s['en'][1])
    m = re.match(r'([^:.]{2,48}): (.+)', d)
    if m: lemma, d = m.group(1), m.group(2)
    return [[lemma, d, (phr[:1] + sent[:2]) or phr[:2]]]

rows = []
for line in open(f'{APP}/content/textbook.txt', encoding='utf-8'):
    if not line.strip() or line.startswith('#'): continue
    page, w, m = line.rstrip('\n').split('|')
    rows.append((int(page), w, m))

out, report, kept = {}, collections.Counter(), []
for i, (page, w, m) in enumerate(rows):
    hit, sc = pick(w, m)
    hit = apply_override(w, hit)
    rid = f'b{i + 1}'
    if hit:
        e, si = hit
        pos = 'verb' if w.endswith('하다') and e['pos'] == '명사' else POS.get(e['pos'], e['pos'])
        rec = [w, pos, unicodedata.normalize('NFKC', e['origin']), f'Textbook p. {page}', senses_out(e, si), m, None, page, e['id']]
        report['matched'] += 1; kept.append((w, e['w'], e['origin'], senses_out(e, si)[0][0], m))
    else:
        rec = [w, 'phrase' if ' ' in w.strip() else 'expression', '', f'Textbook p. {page}', [], m, None, page, 0]
        report['meaning only'] += 1
    out[rid] = rec

order = sorted(out, key=lambda k: (out[k][7], int(k[1:])))
units = []
for i in range(0, len(order), UNIT):
    ids = order[i:i + UNIT]
    a, b = out[ids[0]][7], out[ids[-1]][7]
    units.append({'t': f'pp. {a}–{b}' if a != b else f'p. {a}', 'ids': ids})
if len(units) > 1 and len(units[-1]['ids']) < UNIT // 2:              # fold a short last unit into the one before
    last = units.pop(); units[-1]['ids'] += last['ids']; units[-1]['t'] = units[-1]['t'].split('–')[0] + '–' + str(out[last['ids'][-1]][7])
json.dump(out, open(f'{APP}/data/L7.json', 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
json.dump({'core': len(units), 'units': units}, open(f'{APP}/data/book.json', 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
print(len(rows), 'entries', dict(report), len(units), 'units', [len(u['ids']) for u in units], [u['t'] for u in units])
with open('/tmp/textbook_matches.tsv', 'w', encoding='utf-8') as f:
    for k in kept: f.write('\t'.join(map(str, k)) + '\n')
