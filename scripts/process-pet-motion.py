"""Postprocess generated 8x4 companion sheets; never calls an image API.

Run from the repository root:
    python scripts/process-pet-motion.py character-dusk-star

Requires Pillow and the installed imagegen remove_chroma_key.py. Existing
keyed intermediates are reused. Source art is never modified. The optional
--skill-scripts argument accepts another installation path.
"""
import argparse
import hashlib
import importlib.util
import json
import subprocess
import sys
from pathlib import Path

from PIL import Image, ImageChops, ImageFilter

ROOT = Path.cwd()
OUT = ROOT / 'output/imagegen/conversation-pet-motion-v2'
CACHE = ROOT / '.cache/pet-motion-v2'
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('character', help='stable character-<slug> ID from the motion manifest')
parser.add_argument('--skill-scripts', type=Path, default=Path.home() / '.codex/skills/.system/imagegen/scripts')
args = parser.parse_args()
SKILL = args.skill_scripts
CACHE.mkdir(parents=True, exist_ok=True)
spec = importlib.util.spec_from_file_location('normalize_pet', ROOT / 'scripts/normalize-pet-interactions.py')
normalizer = importlib.util.module_from_spec(spec)
spec.loader.exec_module(normalizer)

character = args.character
if not character.startswith('character-') or not all(c.islower() or c.isdigit() or c == '-' for c in character):
    parser.error('character must be a lowercase character-<slug> ID')
floor = 24 if character in ('character-jade-rose', 'character-frost-dragon') else 15
sheets = tuple(sheet for sheet in ('interactions-v2', 'gestures') if (OUT / f'{character}-{sheet}-source.png').exists())
if not sheets:
    raise SystemExit(f'No source sheets for {character}')
actions = ('typing', 'thinking', 'poke', 'happy', 'greet', 'cuddle', 'sleepy', 'pout')
sources = []
despill_counts = []
for sheet in sheets:
    source = OUT / f'{character}-{sheet}-source.png'
    alpha = OUT / f'{character}-{sheet}-alpha.png'
    if not source.exists():
        raise SystemExit(f'Missing source: {source.name}')
    if not alpha.exists() or alpha.stat().st_mtime < source.stat().st_mtime:
        subprocess.run([sys.executable, str(SKILL / 'remove_chroma_key.py'), '--input', str(source), '--out', str(alpha), '--auto-key', 'border', '--soft-matte', '--transparent-threshold', '16', '--opaque-threshold', '96', '--spill-cleanup'], check=True, stdout=subprocess.DEVNULL)
    source_image = Image.open(alpha).convert('RGBA')
    changed = 0
    if character in ('character-dusk-star', 'character-silver-cross', 'character-amber-bloom', 'character-ruby-hood', 'character-crimson-moon'):
        # These designs have no intentional green details. Limit this colour
        # correction to the alpha edge; do not change alpha or erase strands.
        red, green, blue, a = source_image.split()
        if character in ('character-crimson-moon', 'character-amber-bloom', 'character-ruby-hood'):
            # Key removal can already cap G near R, leaving an olive rim.
            # Select contamination from the original source, then project only
            # G to the warm edge's R/B midpoint. R, B and alpha stay unchanged.
            source_red, source_green, source_blue = Image.open(source).convert('RGB').split()
            excess = ImageChops.subtract(source_green, ImageChops.lighter(source_red, source_blue)).point(lambda v: 255 if v > 4 else 0)
            anchor = ImageChops.add(red, blue, scale=2)
        else:
            anchor = ImageChops.lighter(red, blue)
            excess = ImageChops.subtract(green, anchor).point(lambda v: 255 if v > 4 else 0)
        edge = a.filter(ImageFilter.MinFilter(15)).point(lambda v: 255 if v < 252 else 0)
        visible = a.point(lambda v: 255 if v > floor else 0)
        mask = ImageChops.multiply(ImageChops.multiply(excess, edge), visible)
        changed = mask.histogram()[255]
        source_image = Image.merge('RGBA', (red, Image.composite(anchor, green, mask), blue, a))
    despill_counts.append(changed)
    sources.append(source_image)
source_sizes = [list(source.size) for source in sources]
if len(sources) == 1 or sources[0].size == sources[1].size:
    w, h = sources[0].size
    combined = Image.new('RGBA', (w, h * len(sources)))
    for index, source in enumerate(sources):
        combined.alpha_composite(source, (0, index * h))
    atlas, report = normalizer.normalize(combined, floor, columns=8, rows=4 * len(sources), cell_size=256, registration='feet')
    scales = [report['uniformScale']] * len(sources)
else:
    # Returned pixel density can differ between the two requests. Normalize
    # each complete 32-frame sheet against the same visible-height budget,
    # never enlarge the smaller sheet or resize individual poses separately.
    atlas = Image.new('RGBA', (2048, 2048))
    reports = []
    for index, source in enumerate(sources):
        part, part_report = normalizer.normalize(source, floor, columns=8, rows=4, cell_size=256, registration='feet')
        atlas.alpha_composite(part, (0, index * 1024))
        reports.append(part_report)
    scales = [part['uniformScale'] for part in reports]
    report = {'columns': 8, 'rows': 8, 'cellSize': 256, 'baseline': 252, 'registration': 'feet', 'uniformScale': None, 'sheetReports': reports, 'methodForUnequalSources': 'One uniform downscale per complete 32-frame sheet, matched to the same 182px maximum visible height and 252px shoe baseline. No per-frame scale.'}
if max(scales) > 1:
    raise SystemExit('Refusing to upscale the source character; choose a smaller final cell.')
report['sourceCharacter'] = character
report['sourceSizes'] = source_sizes
report['sourceSheetScales'] = scales
report['edgeDespill'] = {'method': ('For Crimson Moon, Amber Bloom and Ruby Hood, use the ORIGINAL source excess-green>4 mask intersected with the seven-source-pixel alpha edge. Replace only G by floor((R+B)/2) after key removal, preserving R, B and alpha. Other eligible designs cap edge G to max(R,B); green/teal designs retain original colours.'), 'changedPixelsPerSheet': despill_counts}
report['requestedSizesBySheet'] = {sheet: [3072, 2048] if character == 'character-crimson-moon' and sheet == 'gestures' else [3072, 1536] for sheet in sheets}
report['method'] = 'One shared scale for all 64 poses when source dimensions agree; otherwise one shared scale per full sheet to match returned pixel densities. Whole-frame translation to planted shoe anchors; no individual frame resizing or silhouette recentering.'
report['assets'] = []
for index, sheet in enumerate(sheets):
    output = ROOT / f'src/assets/pets/{character}-{sheet}.png'
    final = atlas.crop((0, index * 1024, 2048, (index + 1) * 1024))
    final.save(output, optimize=True)
    cells = [final.crop((c * 256, r * 256, (c + 1) * 256, (r + 1) * 256)) for r in range(4) for c in range(8)]
    digests = [hashlib.sha256(cell.tobytes()).hexdigest() for cell in cells]
    assert len(set(digests)) == 32, f'Duplicate frames in {output.name}'
    assert all(all(cell.getchannel('A').crop(edge).getextrema()[1] == 0 for edge in ((0, 0, 256, 1), (0, 255, 256, 256), (0, 0, 1, 256), (255, 0, 256, 256))) for cell in cells), f'Nontransparent frame edge in {output.name}'
    entry = {'sheet': sheet, 'file': output.relative_to(ROOT).as_posix(), 'size': list(final.size), 'sourceSize': source_sizes[index], 'uniformScale': scales[index], 'sha256': hashlib.sha256(output.read_bytes()).hexdigest(), 'bytes': output.stat().st_size, 'distinctFrames': len(set(digests)), 'transparentBorder': True, 'sourceSha256': hashlib.sha256((OUT / f'{character}-{sheet}-source.png').read_bytes()).hexdigest(), 'promptSha256': hashlib.sha256((ROOT / f'docs/conversation-pet-interaction-prompts/{character}-{sheet}.txt').read_bytes()).hexdigest()}
    report['assets'].append(entry)
preview = normalizer.preview(atlas, columns=8, rows=4 * len(sources), cell_size=256, actions=actions if sheets[0] == 'interactions-v2' else actions[4:])
preview.save(CACHE / f'{character}-final-preview.png', optimize=True)
report_path = OUT / f'{character}-normalization.json'
report_path.write_text(json.dumps(report, indent=2) + '\n', encoding='utf-8')
manifest_path = OUT / 'manifest.json'
manifest = json.loads(manifest_path.read_text(encoding='utf-8'))
for entry in manifest['assets']:
    if entry['character'] == character and entry['sheet'] in sheets:
        audit = next(item for item in report['assets'] if item['sheet'] == entry['sheet'])
        entry.update({'status': 'processed-awaiting-visual-acceptance', 'actualSourceSize': audit['sourceSize'], 'finalSize': [2048, 1024], 'audit': audit, 'normalizationReport': report_path.relative_to(ROOT).as_posix(), 'uniformScale': audit['uniformScale'], 'registration': 'feet'})
        entry.pop('pendingReason', None)
        entry.pop('promptStatus', None)
done = sum('audit' in entry for entry in manifest['assets'])
manifest['processedAssets'] = done
manifest['completedAssets'] = sum(entry.get('status') == 'accepted' for entry in manifest['assets'])
manifest['completedFrames'] = manifest['completedAssets'] * 32
manifest['pendingAssets'] = len(manifest['assets']) - manifest['completedAssets']
manifest['status'] = 'processed-awaiting-visual-acceptance' if done == len(manifest['assets']) else 'in-progress'
manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
print(json.dumps({'character': character, 'processed': len(sheets), 'totalProcessed': done, 'actualSources': source_sizes, 'uniformScales': scales, 'bytes': sum(x['bytes'] for x in report['assets'])}))
