"""Project-scoped font subsetting, glyph coverage and license retention.

Usage: python tools/subset-fonts.py PLAN.json NEW_OUTPUT_DIRECTORY
Dependencies: fonttools[woff]. No font binary is bundled with this tool.
"""
import hashlib
import json
from pathlib import Path
import sys
from fontTools import subset
from fontTools.ttLib import TTFont

def inside(root, name):
    result = (root / name).resolve()
    if not result.is_relative_to(root) or result == root:
        raise ValueError('Path escapes project')
    return result

def prepare(plan_path, output):
    plan_path = Path(plan_path).resolve()
    plan = json.loads(plan_path.read_text('utf-8-sig'))
    root = (plan_path.parent / plan.get('root', '.')).resolve()
    output = Path(output).resolve()
    if not output.is_relative_to(root) or output == root or output.exists():
        raise ValueError('Output must be a new directory inside the project')
    text = plan.get('text', '')
    for name in plan.get('textFiles', []):
        text += inside(root, name).read_text('utf-8-sig')
    required = {ord(char) for char in text if not char.isspace()}
    if not required or not plan.get('fonts'):
        raise ValueError('Text and at least one font are required')
    prepared, covered, names = [], set(), set()
    for entry in plan['fonts']:
        source, license_file = inside(root, entry['source']), inside(root, entry['license'])
        name = entry['output']
        if Path(name).name != name or not name.endswith('.woff2') or name in names:
            raise ValueError('Outputs must be distinct WOFF2 basenames')
        names.add(name)
        license_bytes = license_file.read_bytes()
        if not license_bytes.strip():
            raise ValueError('A font license notice is required')
        font = TTFont(source)
        cmap = font.getBestCmap() or {}
        present = required.intersection(cmap)
        covered.update(present)
        options = subset.Options()
        options.flavor = 'woff2'
        options.name_IDs = ['*']
        options.name_legacy = True
        options.name_languages = ['*']
        job = subset.Subsetter(options=options)
        job.populate(unicodes=present)
        job.subset(font)
        family = entry.get('family')
        if family:
            for record in font['name'].names:
                if record.nameID in [1,3,4,6,16,17]:
                    record.string = (family.replace(' ', '') if record.nameID == 6 else family).encode(record.getEncoding(), errors='strict')
        font.flavor = 'woff2'
        prepared.append((name,font,license_bytes,dict(source=entry['source'],sourceSha256=hashlib.sha256(source.read_bytes()).hexdigest(),file=name,license=entry['license'],covered=len(present),missing=''.join(chr(c) for c in sorted(required-present)))))
    missing = ''.join(chr(c) for c in sorted(required-covered))
    if missing:
        raise ValueError('The font fallback chain does not cover: ' + missing)
    # All input and coverage checks complete before writing anything.
    output.mkdir(parents=True)
    reports = []
    for name,font,license_bytes,report in prepared:
        file = output / name
        font.save(file)
        check = TTFont(file)
        expected = set((font.getBestCmap() or {}).keys())
        if not expected.issubset(check.getBestCmap() or {}):
            raise ValueError('Font round-trip lost a glyph')
        (output / (name + '.LICENSE.txt')).write_bytes(license_bytes)
        reports.append(dict(report,bytes=file.stat().st_size,sha256=hashlib.sha256(file.read_bytes()).hexdigest()))
    result = dict(schema=1,requiredCharacters=len(required),missing=missing,fonts=reports)
    (output / 'font-report.json').write_text(json.dumps(result,ensure_ascii=False,indent=2), 'utf8')
    return result

if __name__ == '__main__':
    if len(sys.argv) != 3:
        raise SystemExit('Usage: python tools/subset-fonts.py PLAN.json NEW_OUTPUT_DIRECTORY')
    print(json.dumps(prepare(sys.argv[1],sys.argv[2]),ensure_ascii=False))
