"""Build data/hanja.json: a short meaning and reading for every hanja character used by the app's words.

Source: the character dictionary inside the Anki deck "Korean by LewisReach (monolingual)" (_my_cca.js),
exported to a tab-separated file (hanja, korean_meaning, example_words), plus that deck's word list
(korean, hanja, ...) to work out each character's Korean reading.

    python tools/build_hanja.py hanja_dictionary.txt korean_dictionary_full.txt .

Output: {"旅": ["려", "나그네 · 군대"], ...}
"""
import collections, csv, json, re, sys

hanja_tsv, words_tsv, root = sys.argv[1:4]
csv.field_size_limit(10**8)
is_hanja = lambda c: '\u3400' <= c <= '\u9fff' or '\uf900' <= c <= '\ufaff'

# characters the app needs
need = set()
for lv in range(1, 8):
    for v in json.load(open(f'{root}/data/L{lv}.json', encoding='utf-8')).values():
        need.update(c for c in v[2] if is_hanja(c))

# readings: align word ↔ hanja syllable by syllable where lengths match
reads = collections.defaultdict(collections.Counter)
for r in csv.DictReader(open(words_tsv, encoding='utf-8'), delimiter='\t'):
    for h in r['hanja'].split(','):
        h = h.strip()
        if h and len(h) == len(r['korean']) and all(is_hanja(c) for c in h):
            for i, (c, s) in enumerate(zip(h, r['korean'])):
                if c in need:
                    reads[c][s] += 1 if i == 0 else 2     # non-initial positions keep the original sound (旅 려, not 여)

out = {}
for r in csv.DictReader(open(hanja_tsv, encoding='utf-8'), delimiter='\t'):
    c = r['hanja']
    if c not in need:
        continue
    senses = [s.strip(' ,') for s in re.split(r'\s*\d+\.\s*', r['korean_meaning'] or '') if s.strip(' ,')]
    hun = next((re.fullmatch(r'\((.+)\s(\S)\)', s) for s in senses if re.fullmatch(r'\((.+)\s(\S)\)', s)), None)
    senses = [s for s in senses if not re.fullmatch(r'\(.+\)', s)]
    clean = lambda s: re.sub(r'\s+', ' ', re.sub(r'-{2,}', '', re.sub(r'\([^)]*[\u3400-\u9fff][^)]*\)', '', s))).strip(' ,')
    meaning = ' · '.join(dict.fromkeys(x for x in (clean(s) for s in senses[:2]) if x))
    reading = hun.group(2) if hun else (reads[c].most_common(1)[0][0] if reads[c] else '')
    if not meaning and hun:
        meaning = hun.group(1)
    out[c] = [reading, meaning]

json.dump(out, open(f'{root}/data/hanja.json', 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
print(f'{len(out)} of {len(need)} characters; missing: {"".join(sorted(need - set(out)))}')
