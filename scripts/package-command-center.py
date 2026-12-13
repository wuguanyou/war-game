"""Validate local asset links and create an explicit, credential-free game bundle."""
import hashlib
from html.parser import HTMLParser
import json
from pathlib import Path
import re
import struct
from zipfile import ZipFile, ZIP_DEFLATED

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / 'outputs' / 'command-center-2026-12-13'
OUT.mkdir(parents=True, exist_ok=True)


class Assets(HTMLParser):
    def __init__(self):
        super().__init__()
        self.paths = set()

    def handle_starttag(self, tag, attrs):
        for key, value in attrs:
            if key in ('src','href') and value and value.lstrip('/').startswith('assets/'):
                self.paths.add(value.lstrip('/'))


parser = Assets()
parser.feed((ROOT / 'index.html').read_text(encoding='utf-8'))
paths = parser.paths
for stylesheet in ('assets/base.css','assets/command-center.css'):
    for source in re.findall(r'url\([\'"]?([^\)\'"\s]+)', (ROOT / stylesheet).read_text(encoding='utf-8')):
        if source.startswith(('data:','https:','http:')):
            continue
        asset = ROOT / source.lstrip('/') if source.startswith('/') else ROOT / Path(stylesheet).parent / source
        paths.add(asset.resolve().relative_to(ROOT).as_posix())
catalog = json.loads((ROOT / 'assets/commanders/catalog.json').read_text(encoding='utf-8'))
original = json.loads((ROOT / 'design/roster-final-2026-12-11-v3/roster.json').read_text(encoding='utf-8'))
hashes = {item['id']:item['sha256'] for item in original['profiles']}
for item in catalog:
    art = ROOT / item['art'].lstrip('/')
    paths.add(art.relative_to(ROOT).as_posix())
    data = art.read_bytes()
    assert data[:8] == b'\x89PNG\r\n\x1a\n' and data[25] == 6, art
    assert hashlib.sha256(data).hexdigest() == hashes[item['id']], art
assert len(catalog) == 6 and len({item['id'] for item in catalog}) == 6
for asset in sorted(paths):
    assert (ROOT / asset).is_file(), f'Missing asset: {asset}'

files = {ROOT / name for name in ('index.html','README.md','COMMANDERS.md','ARCHITECTURE.md','requirements-python.txt',
          'requirements-dev.txt','render.yaml','start-python.cmd','server.js','accounts.js','accounts-db.js',
          'package.json','package-lock.json')}
files.update(ROOT / asset for asset in paths)
files.update(ROOT / 'assets' / name for name in ('game.js','commanders-ui.js','commanders/catalog.json'))
files.update((ROOT / 'python_backend').glob('*.py'))
files.update((ROOT / 'sql').glob('*.sql'))
files.update(f for f in (ROOT / 'tests').iterdir() if f.suffix in ('.py','.js','.cjs'))
files.update((ROOT / 'design/interface-2026-12-13').rglob('*.md'))
files.update((ROOT / 'design/interface-2026-12-13/prompts').glob('*.txt'))
files.add(ROOT / 'scripts/package-command-center.py')
files.add(ROOT / '.github/workflows/backend-tests.yml')
files.add(ROOT / 'design/roster-final-2026-12-11-v3/roster.json')
files.update(ROOT / 'scripts' / name for name in ('start-local.js','setup-mysql-cli.js','setup-mysql.js','reset-mysql.js','check-postgres.js','check-python-live.py'))
files.update(f for f in OUT.iterdir() if f.suffix in ('.txt','.md'))

manifest = {f.relative_to(ROOT).as_posix():dict(bytes=f.stat().st_size,sha256=hashlib.sha256(f.read_bytes()).hexdigest()) for f in sorted(files)}
report = dict(date='2026-12-13',characters=6,assetLinksVerified=len(paths),portraitsMatchV3=True,
              transparentPortraits=True,browserVisualReview=False,productionDeployed=False,
              note='DOM/ASGI operation tests are separate from real-browser visual review.',files=manifest)
(OUT / 'asset-verification.json').write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
archive = ROOT / 'outputs/windward-commanders-2026-12-13.zip'
with ZipFile(archive,'w',ZIP_DEFLATED,compresslevel=6) as bundle:
    for file in sorted(files):
        name = file.relative_to(ROOT).as_posix()
        assert '.env' not in Path(name).name and not name.startswith(('.git/','node_modules/','.venv/'))
        bundle.write(file,name)
    bundle.write(OUT / 'asset-verification.json','VERIFICATION.json')
with ZipFile(archive) as bundle:
    assert bundle.testzip() is None
    assert all(item['art'].lstrip('/') in bundle.namelist() for item in catalog)
    assert 'assets/scenes/harbor-dawn-v1.png' in bundle.namelist()
    assert 'assets/scenes/headquarters-day-v1.png' in bundle.namelist()
print(json.dumps(dict(archive=str(archive),bytes=archive.stat().st_size,files=len(files)+1,assetLinks=len(paths)),ensure_ascii=True))
