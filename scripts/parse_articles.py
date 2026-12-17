from pathlib import Path
import json, re
from docx import Document

PROJECT_ROOT = Path(__file__).resolve().parents[1]
WORKSPACE_ROOT = PROJECT_ROOT.parent
DOCX = WORKSPACE_ROOT / '侵权法法条.docx'
OUT_JSON = PROJECT_ROOT / 'data' / 'articles.json'
OUT_TXT = PROJECT_ROOT / 'data' / 'articles.txt'

CN_DIGITS = {'零':0,'〇':0,'一':1,'二':2,'两':2,'三':3,'四':4,'五':5,'六':6,'七':7,'八':8,'九':9}
CN_UNITS = {'十':10,'百':100,'千':1000,'万':10000}

def cn_to_int(s: str) -> int:
    total = 0
    section = 0
    number = 0
    for ch in s:
        if ch in CN_DIGITS:
            number = CN_DIGITS[ch]
        elif ch in CN_UNITS:
            unit = CN_UNITS[ch]
            if unit == 10000:
                section = (section + number) * unit
                total += section
                section = 0
            else:
                if number == 0:
                    number = 1
                section += number * unit
            number = 0
        else:
            raise ValueError(f'Unexpected numeral char: {ch!r}')
    return total + section + number

def split_heading(text: str):
    parts = re.split(r'[\u3000 ]+', text.strip(), maxsplit=1)
    return (parts[0], parts[1] if len(parts) > 1 else '')

doc = Document(DOCX)
chapter = None
articles = []
current = None
article_re = re.compile(r'^(第[零〇一二两三四五六七八九十百千万]+条)[\u3000 ]?(.*)$')

for p in doc.paragraphs:
    text = p.text.strip()
    if not text:
        continue
    if '\n' in text and p.style.name == 'div' and chapter is None and current is None:
        # Table-of-contents block at the top
        continue
    if p.style.name == 'fulltext-wrap_navzhang':
        no, title = split_heading(text)
        chapter = {'no': no, 'title': title, 'full': text}
        continue
    if p.style.name in ('fulltext-wrap_navbian', 'fulltext-wrap_navjie'):
        continue
    m = article_re.match(text)
    if m:
        number_cn = m.group(1)
        first_body = m.group(2).strip('\u3000 ')
        current = {
            'number_cn': number_cn,
            'chapter_no': chapter['no'] if chapter else None,
            'chapter_title': chapter['title'] if chapter else None,
            'paragraphs': [first_body] if first_body else [],
        }
        articles.append(current)
    elif current is not None:
        current['paragraphs'].append(text)

assert len(articles) == 95, f'Expected 95 articles, got {len(articles)}'
for i, a in enumerate(articles):
    a['number'] = 1164 + i
    num_from_cn = cn_to_int(a['number_cn'][1:-1])
    assert num_from_cn == a['number'], (a['number_cn'], num_from_cn, a['number'])
    a['text'] = '\n'.join(a['paragraphs'])
    a['chapter_index'] = int(cn_to_int(a['chapter_no'][1:-1])) if a['chapter_no'] else None

# Ensure chapters in order
chapter_order = []
for a in articles:
    key = (a['chapter_index'], a['chapter_no'], a['chapter_title'])
    if not chapter_order or chapter_order[-1] != key:
        chapter_order.append(key)
assert len(chapter_order) == 10

out = {
    'law': '中华人民共和国民法典',
    'part': '第七编　侵权责任',
    'article_count': len(articles),
    'chapters': [
        {'index': i, 'no': no, 'title': title}
        for i, (idx, no, title) in enumerate(chapter_order, start=1)
    ],
    'articles': articles,
}
OUT_JSON.write_text(json.dumps(out, ensure_ascii=False, indent=2), encoding='utf-8')

lines=[]
for a in articles:
    lines.append(f"[{a['number']}] {a['number_cn']}  <{a['chapter_no']} {a['chapter_title']}>")
    lines.append(a['text'])
    lines.append('')
OUT_TXT.write_text('\n'.join(lines), encoding='utf-8')
print(f'Parsed {len(articles)} articles, {len(chapter_order)} chapters')
print(f'Wrote {OUT_JSON} ({OUT_JSON.stat().st_size} bytes)')
print(f'Wrote {OUT_TXT} ({OUT_TXT.stat().st_size} bytes)')
