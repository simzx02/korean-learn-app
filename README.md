# KorLearn — TOPIK 1–6 vocabulary and grammar

A static study app: no framework, and no build step to deploy.

## What's in it

- **11,137 graded words** across six levels. Each level has 20 core units of 50 words (the most frequent words of that level, grouped by topic); levels 3–6 also have extension units holding the rest of that level's graded vocabulary.
- **248 grammar patterns** (36–48 per level). Each unit shows 20 of them: a few new ones plus review of earlier ones from the same level.
- Per unit: word list, flashcards, multiple-choice quiz, **typing test**, grammar list, grammar quiz.
- Every word shows its origin: hanja (여행 → 旅行), loanword source (버스 → bus) or native Korean.
- Search across all words by Korean, 漢字 or English.
- Listen buttons use the browser's Korean text-to-speech.
- Progress is stored in the browser (localStorage). **Export progress / Import progress** on the home page save and restore a backup file, and move progress between devices. Importing merges: it never lowers a word's status.

## Write sentences (AI feedback)

Every unit (TOPIK levels and the Textbook deck) has a **Write** tab with four task types: use a word, use a grammar pattern, use a word and a pattern together, or translate an English sentence. On **Check**:

1. A quick check in the browser says whether the target word and pattern appear (it allows conjugation such as 마시다 → 마셔요 and 아서 → 와서). It does not judge correctness.
2. The sentence goes to `api/check.js`, a Vercel function that asks **Gemini** first and, if that fails, a backup service: **Cloudflare Workers AI**, then **Cerebras**, then **OpenRouter**, then **Groq**, skipping any without a key. The answer gives a verdict, the corrected sentence, its meaning, short notes on each mistake and a more natural version.
3. Each attempt is saved under **My sentences** (home page) and included in Export progress.

When Gemini's free **daily** quota runs out, the result says so, a yellow banner names the backup and shows when Google resets the quota (midnight Pacific time, 4–5 pm in Korea), and checks go straight to the backup until then. A per-minute limit only sends that one check to the backup. If everything is used up, the quick check keeps working.

### Setup (one time)

1. Free Gemini key: <https://aistudio.google.com> → Get API key → Create API key.
2. Backup key, either or both:
   - **Cloudflare Workers AI** (free forever, no card): sign up at <https://dash.cloudflare.com> → **AI** → **Workers AI** → **Use REST API**. Copy the **Account ID** and click **Create a Workers AI API Token**. The free plan gives 10,000 neurons a day (roughly 150+ sentence checks); after that it answers "limit" until 09:00 KST (midnight UTC) and the next backup is used.
   - **Cerebras**: <https://cloud.cerebras.ai> → API Keys. Not permanently free: a 30-day Free Trial with $5 of credits, and a payment method is needed to activate it. When the credits run out it answers "payment required" and the next backup is used.
   - **OpenRouter**: <https://openrouter.ai> → Keys. Permanently free models, 50 requests a day.
3. Vercel → your project → Settings → Environment Variables. Add `GEMINI_API_KEY`, plus `CLOUDFLARE_ACCOUNT_ID` + `CLOUDFLARE_API_TOKEN`, and/or `CEREBRAS_API_KEY` and/or `OPENROUTER_API_KEY` (and `GROQ_API_KEY` if you have one), for Production.
4. Redeploy: `npx vercel --prod`. Variables only apply to deployments made after they are added.
5. Optional: add `ACCESS_CODE` with any password so strangers who find the site can't use up your quota; the page asks for it once.

Optional model overrides: `GEMINI_MODEL` (comma-separated list tried in order; default `gemini-flash-latest,gemini-flash-lite-latest,gemini-3.5-flash-lite`), `CLOUDFLARE_MODEL` (default `@cf/openai/gpt-oss-120b`; `@cf/meta/llama-3.3-70b-instruct-fp8-fast` also works), `CEREBRAS_MODEL` (default `gpt-oss-120b`), `OPENROUTER_MODEL` (default `openrouter/free`, which picks a free model automatically), `GROQ_MODEL` (default `openai/gpt-oss-120b`).

The keys live only on Vercel's server, never in the page. `npx serve` does not run the function, so locally AI feedback only works with `npx vercel dev`. Free-tier inputs to Gemini may be used by Google to improve its products, so don't type anything private.

## Textbook deck

`content/textbook.txt` holds the textbook's index (색인, pp. 255–263) as `page|word|English`, transcribed from photos: 539 entries. `tools/build_textbook.py` turns it into `data/L7.json` and `data/book.json`:

- Units of 50, ordered by the page where each word appears, so they follow the book's lessons. The deck sits on the home page as "Textbook" and uses PiPi as its buddy. It has words, flashcards, quiz and typing test, but no grammar.
- The textbook's meaning is always shown. Where the learners' dictionary has the word (437 entries), its definition, hanja or loanword source and Korean examples are added; the right homonym is chosen by the English meaning, with a few senses fixed by hand (`OVERRIDE`). Phrases and place names (102 entries) show the textbook meaning only.
- The typing test accepts forms with or without the bracketed part: 공부하다 or 공부를 하다 for 공부(를) 하다.
- Rebuild after editing the list: `python tools/build_textbook.py krdict.json .`



Six characters, one per level: PiPi the frog (1), Momo the cat (2), Bobo the puppy (3), Nini the rabbit (4), Koko the fox (5) and Tutu the hamster (6).

- Nothing is redrawn. The six poses (stand, walk, running, jump, sit, wave) and the icon of each character come from the supplied transparent pose files in the original design, imported by `tools/import_poses.py`. Everything is in `assets/mascots/<id>/`.
- Character data (names, colours, profile text, level) is one table, `LIST`, at the top of `shell.js`.
- The Mascots page shows the lineup, each profile and the six action poses. Picking a character changes the page's accent colour; inside a level the accent follows that level's character.
- On unit pages the level's character sits in the corner as a study buddy and uses all six poses: it stands while idle, waves to greet a unit or when clicked, jumps for a right answer, sits for a wrong answer or after 30 seconds without activity, walks when you move to the next question, and runs when a quiz starts or on every third right answer in a row.
- Each character has its own short sound (frog, cat, puppy, rabbit, fox, hamster), generated in the browser with Web Audio from the `VOICE` table in `shell.js`; there are no sound files. It plays on a click and on answers. The "Sound on / Sound off" button under the buddy mutes both the sounds and the spoken phrase.
- The hamster's sheet is labelled "Pipi"; the site calls it Tutu throughout, to avoid confusion with PiPi the frog.

## Review (Anki-style spaced repetition)

The **Review** tab works like Anki: each card comes back just before you would forget it.

- **Scheduler:** FSRS-5 with its default parameters, the same algorithm Anki uses. Answer **Again / Hard / Good / Easy**; each button shows when the card will come back. New cards go through learning steps of 1 and 10 minutes; a forgotten card relearns in 10 minutes. A study day starts at 4 am.
- **Queues and limits:** new / learning / to-review counts (blue / red / green), 20 new cards and 200 reviews a day by default, new cards mixed in among reviews. Pick the decks (levels 1–6, Textbook); new cards come in unit order. Textbook words already in a ticked level are skipped.
- **Card types:** Korean → English, English → Korean (optionally typed, which reuses the typing test's answer check), and grammar patterns. With both word directions on, the second card waits until the next day (sibling burying).
- **Tools:** undo (Z), bury (B), suspend (S), replay audio (R), auto-play audio, desired retention (80–95%). Cards failed 8 times become leeches and are suspended; the Leeches page lists them.
- **Custom study:** +10 new cards today, cards forgotten today, review ahead (next 3 days).
- **Statistics:** today's count, retention over 30 days, streak, card counts (learning / young / mature / suspended), a 30-day due forecast and a 26-week activity heatmap.
- Answers keep the unit pages in step: Again marks a word Learning, a card with 21+ days of stability marks it Known.
- Everything is stored in the browser (`hangeoreum.srs.v1`) and included in **Export / Import progress** (file version 4; importing keeps the most recently reviewed copy of each card).

The code is `review.js` and `review.css`.

## Hanja characters

Every hanja word shows its characters with a short meaning and reading (旅 나그네 여 · 行 다니다, 가다 행). Clicking a character opens its page (`#/hanja/旅`) with every word in the app that uses it.

`data/hanja.json` covers 1,984 of the 1,988 characters the app's words use. Meanings come from the character dictionary in the Anki deck *Korean by LewisReach (monolingual)*; readings come from that character dictionary where it gives one, otherwise from aligning the deck's words with their hanja. Rebuild with `python tools/build_hanja.py hanja_dictionary.txt korean_dictionary_full.txt .` (the two tab-separated files exported from that deck). The deck's word list was not used to fill in missing hanja: the learners' dictionary already marks native words as having none, and matching by spelling alone picks wrong homonyms (조용하다 is native, not 調用).

## Where the content comes from

| Content | Source |
|---|---|
| Word list, level tier (초급 / 중급 / 고급), hanja and loanword origins, English definitions, Korean example sentences, topic categories | National Institute of Korean Language, **한국어기초사전 (Korean Learners' Dictionary)**, CC BY-SA 2.0 KR, via [spellcheck-ko/korean-dict-nikl-krdict](https://github.com/spellcheck-ko/korean-dict-nikl-krdict) |
| Frequency order inside a tier | [julienshim/combined_korean_vocabulary_list](https://github.com/julienshim/combined_korean_vocabulary_list) (NIKL 2003 + TOPIK 2015 lists) |
| 300 core words with English-translated example sentences (`content/v*.txt`) | written for this app |
| 90 grammar notes with form, usage and translated examples (`content/g*.txt`) | written for this app |
| 158 further grammar patterns: level and short gloss (`tools/grammar_extra.txt`) are from this app; definition and Korean examples are from the NIKL dictionary | mixed |

Things to know:

- The dictionary grades words in three tiers, not six levels. Here 초급 → levels 1–2, 중급 → 3–4, 고급 → 5–6, split by frequency. The six-level placement is a study sequence, not an official TOPIK list. (TOPIK itself publishes vocabulary only as TOPIK I / TOPIK II.)
- Example sentences taken from the dictionary are Korean only. Only the 300 hand-written words and 90 hand-written grammar notes have English translations of their examples.
- The level given to each grammar pattern follows common textbook sequencing; the dictionary does not grade grammar.
- No machine translation (Papago, Google Translate) was used.
- Because the dictionary data is CC BY-SA, the files in `data/` are shared under the same licence; keep the attribution in the page footer if you publish the site.

## Run locally

```
npx serve .
```

(Opening `index.html` directly from disk will not work, because the app fetches its data files.)

## Deploy to Vercel

```
npx vercel login     # first time only
npx vercel --prod
```

## Editing content

The site reads only `data/*.json`. Those files are generated, so edit the sources and rebuild:

- `content/v1.txt` … `v6.txt` — hand-written words: `word|origin|pos|meaning|Korean=English|Korean=English`
- `content/g1.txt` … `g6.txt` — hand-written grammar: `pattern|meaning|formation|usage note|Korean=English|Korean=English`
- `tools/grammar_extra.txt` — more grammar: `level|pattern as shown|dictionary headword|short English gloss`

Rebuild (needs Python 3 and git; the dictionary download is about 400 MB):

```
git clone --depth 1 https://github.com/spellcheck-ko/korean-dict-nikl-krdict.git krdict-src
git clone --depth 1 https://github.com/julienshim/combined_korean_vocabulary_list.git freq-src
python tools/parse_krdict.py krdict-src krdict.json
python tools/build.py krdict.json freq-src/results.tsv .
```

Keep `krdict-src`, `freq-src` and `krdict.json` out of the deployed folder (they are listed in `.vercelignore`).
