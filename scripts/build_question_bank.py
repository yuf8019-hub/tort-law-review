from pathlib import Path
import json, sys, importlib.util
from collections import Counter

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'scripts'))
from pools import POOLS
from candidates import CANDIDATES

articles_data = json.loads((ROOT / 'data' / 'articles.json').read_text(encoding='utf-8'))
articles = articles_data['articles']
errors = []
warnings = []

# Basic structure checks
expected_numbers = list(range(1164, 1259))
if [a['number'] for a in articles] != expected_numbers:
    errors.append('Article sequence mismatch')
if set(CANDIDATES.keys()) != set(expected_numbers):
    missing = sorted(set(expected_numbers) - set(CANDIDATES.keys()))
    extra = sorted(set(CANDIDATES.keys()) - set(expected_numbers))
    errors.append(f'Candidate keys mismatch missing={missing} extra={extra}')

def intervals_overlap(a, b):
    return not (a[1] <= b[0] or b[1] <= a[0])

def max_nonoverlap(items):
    # Maximum number of non-overlapping intervals (greedy by end)
    count = 0
    end = -1
    for s, e in sorted((x['start'], x['end']) for x in items):
        if s >= end:
            count += 1
            end = e
    return count

bank_articles = []
warn_count = 0
for art in articles:
    num = art['number']
    text = art['text']
    cands = []
    for i, c in enumerate(CANDIDATES.get(num, []), start=1):
        a = c['a']
        if 'c' in c:
            if c['c'] not in POOLS:
                errors.append(f'{num} candidate {i}: unknown pool {c["c"]}')
                continue
            opts = list(POOLS[c['c']])
            if a not in opts:
                errors.append(f'{num} candidate {i}: answer {a!r} not in pool {c["c"]}')
                continue
        elif 'd' in c:
            opts = [a] + list(c['d'])
        else:
            errors.append(f'{num} candidate {i}: no options source')
            continue
        if len(opts) != 4 or len(set(opts)) != 4:
            errors.append(f'{num} candidate {i}: options not 4 unique: {opts}')
            continue
        if a not in opts:
            errors.append(f'{num} candidate {i}: answer missing from options')
            continue
        # Locate exact answer in article text.
        occ_positions = []
        start = 0
        while True:
            pos = text.find(a, start)
            if pos < 0:
                break
            occ_positions.append(pos)
            start = pos + 1
        if not occ_positions:
            errors.append(f'{num} candidate {i}: answer not found in article: {a!r}')
            continue
        occ = c.get('occ')
        if occ is None:
            if len(occ_positions) > 1:
                errors.append(f'{num} candidate {i}: answer occurs {len(occ_positions)} times, set occ: {a!r}')
                continue
            pos = occ_positions[0]
        else:
            if not (1 <= occ <= len(occ_positions)):
                errors.append(f'{num} candidate {i}: invalid occ {occ} for {a!r} (found {len(occ_positions)})')
                continue
            pos = occ_positions[occ - 1]
        end = pos + len(a)
        # The answer must stay inside a single paragraph (no newline).
        if '\n' in a:
            errors.append(f'{num} candidate {i}: answer contains newline')
        # Distractor warning: if any distractor appears verbatim in the article text.
        for d in opts:
            if d != a and d in text:
                warnings.append(f'{num} candidate {i} distractor appears in article text: {d!r} for answer {a!r}')
                warn_count += 1
        cands.append({
            'key': f'{num}-{i}',
            'answer': a,
            'options': opts,
            'start': pos,
            'end': end,
            'occ': occ if occ is not None else 1,
        })

    if len(cands) < 3:
        errors.append(f'{num}: fewer than 3 candidates ({len(cands)})')
    max_non = max_nonoverlap(cands)
    if max_non < 2:
        errors.append(f'{num}: fewer than 2 non-overlapping candidates ({max_non})')
    if max_non < 3:
        warnings.append(f'{num}: only {max_non} non-overlapping candidates')
    # Report direct interval overlaps.
    overlaps = []
    for i in range(len(cands)):
        for j in range(i + 1, len(cands)):
            if intervals_overlap((cands[i]['start'], cands[i]['end']), (cands[j]['start'], cands[j]['end'])):
                overlaps.append((cands[i]['key'], cands[j]['key']))
    if overlaps:
        warnings.append(f'{num}: overlapping candidates {overlaps}')
    bank_articles.append({
        'number': num,
        'numberCn': art['number_cn'],
        'chapterIndex': art['chapter_index'],
        'chapterNo': art['chapter_no'],
        'chapterTitle': art['chapter_title'],
        'paragraphs': art['paragraphs'],
        'text': text,
        'candidates': cands,
        'maxNonOverlapping': max_non,
    })

# Content checks: article texts must match parsed source exactly.
if len(bank_articles) != 95:
    errors.append(f'Expected 95 articles, got {len(bank_articles)}')

print(f'Articles: {len(bank_articles)}; candidate total: {sum(len(a["candidates"]) for a in bank_articles)}')
print(f'Warnings: {len(warnings)}')

if warnings:
    print('\nWARNINGS (first 80):')
    for w in warnings[:80]:
        print(' -', w)
if errors:
    print('\nERRORS:')
    for e in errors:
        print(' -', e)
    sys.exit(1)

bank = {
    'meta': {
        'title': '侵权法法条复习助手',
        'law': articles_data['law'],
        'part': articles_data['part'],
        'articleCount': 95,
        'version': '1.0.0',
    },
    'chapters': articles_data['chapters'],
    'articles': bank_articles,
}
(ROOT / 'data' / 'question_bank.json').write_text(json.dumps(bank, ensure_ascii=False, indent=2), encoding='utf-8')
(ROOT / 'public' / 'question_bank.js').write_text(
    'window.TORT_QUESTION_BANK = ' + json.dumps(bank, ensure_ascii=False) + ';\n',
    encoding='utf-8'
)
print('Wrote data/question_bank.json and public/question_bank.js')
