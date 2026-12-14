# SPDX-License-Identifier: AGPL-3.0-or-later
"""PWA-only release contract. No server packages, versions, or storage required."""
import hashlib,json,re,zipfile
from pathlib import Path,PurePosixPath

def sha(data):return hashlib.sha256(data).hexdigest()
def encoded(value):return (json.dumps(value,ensure_ascii=False,sort_keys=True,indent=2)+'\n').encode()
def safe_file(root,name):
    p=PurePosixPath(name)
    if p.is_absolute() or '..' in p.parts or '\\' in name or p.as_posix()!=name:raise ValueError('unsafe path: '+name)
    file=root/name
    if any(p.is_symlink() for p in (file,*file.parents)):raise ValueError('symlink not allowed: '+str(file))
    return file
def cache_id(files):
    sw=files['service-worker.js'].decode();h=hashlib.sha256()
    for n in json.loads(re.search(r'const ASSETS = (\[.*?\]);',sw)[1]):h.update(n.encode());h.update(files['index.html' if n=='./' else n])
    return h.hexdigest()[:16]
def verify(root,digest):
    raw=safe_file(root,'PWA_RELEASE.json').read_bytes()
    if sha(raw)!=digest:raise ValueError('release manifest checksum mismatch')
    m=json.loads(raw)
    if m['schema']!='integral-pwa-release-v2' or not re.fullmatch(r'\d{8}T\d{6}Z',m['snapshot']) or not re.fullmatch(r'(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)',m['pwa_version']):raise ValueError('invalid PWA release')
    development=m.get('deployment_channel')=='development'
    if m.get('deployment_channel') not in (None,'development'):raise ValueError('invalid deployment channel')
    if development != m['pwa_version'].startswith('999.') or (development and m['public_path']!='/integral-emulator_pwa_dev/'):raise ValueError('development channel/version/path mismatch')
    if any(n in m for n in ('server_version','base_server_manifest_sha256','base_pwa_manifest_sha256')):raise ValueError('server deployment dependency prohibited')
    name=f"INTEGRAL_PWA_{m['pwa_version']}_{m['snapshot']}_SOURCE.zip"
    if m['source_name']!=name or m['source_url']!=m['origin']+m['public_path']+'source/'+name:raise ValueError('source URL mismatch')
    assets=m['assets'];expected={'site/'+n for n in assets}|{'source/'+name,'deploy.py','release.py'}
    if set(m['files'])!=expected or not {'index.html','service-worker.js','manifest.json'}.issubset(assets):raise ValueError('release inventory mismatch')
    for n,h in m['files'].items():
        if sha(safe_file(root,n).read_bytes())!=h:raise ValueError('payload checksum mismatch: '+n)
    for n,h in assets.items():
        if h!=m['files']['site/'+n]:raise ValueError('asset checksum mismatch')
    removed=m.get('removed_assets',{})
    if (not isinstance(removed,dict) or set(m['previous_assets'])-set(assets)!=set(removed)
            or any(m['previous_assets'].get(n)!=h for n,h in removed.items())):raise ValueError('asset removal requires explicit migration')
    for n in removed:safe_file(root,n)
    with zipfile.ZipFile(root/'source'/name) as z:
        meta=json.loads(z.read('PWA_SOURCE.json'))
        if len(z.namelist())!=len(set(z.namelist())) or set(z.namelist())!=set(meta['files'])|{'PWA_SOURCE.json'}:raise ValueError('source inventory mismatch')
        for n,h in meta['files'].items():
            safe_file(root,n)
            if n.startswith(('src/','config/','deploy/','scripts/')) or n in ('pyproject.toml','install.sh'):raise ValueError('server source in PWA release')
            if sha(z.read(n))!=h:raise ValueError('source checksum mismatch: '+n)
        if set(json.loads(z.read('PWAClient/public-assets.json')))!=set(assets):raise ValueError('public asset inventory mismatch')
        if any(meta['files'].get('PWAClient/'+n)!=h for n,h in assets.items()):raise ValueError('corresponding source mismatch')
        files={n:z.read('PWAClient/'+n) for n in assets};cache=cache_id(files)
        if cache!=m['pwa_cache'] or f'integral-pwa-shell-{cache}' not in files['service-worker.js'].decode():raise ValueError('shell cache mismatch')
        html=files['index.html'].decode();version=m['pwa_version']
        if (json.loads(z.read('PWAClient/package.json'))['version']!=version or json.loads(files['manifest.json'])['version']!=version
                or f'<meta name="integral-pwa-version" content="{version}">' not in html or f'<meta name="integral-pwa-source" content="{m["source_url"]}">' not in html):raise ValueError('PWA metadata mismatch')
    return m
