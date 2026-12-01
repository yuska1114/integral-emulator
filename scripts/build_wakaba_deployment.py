#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-or-later
"""Explicit working-tree deployment snapshot; does not rewrite formal manifests."""
import argparse,hashlib,io,json,os,re,subprocess,tarfile,zipfile
from datetime import datetime,timezone
from pathlib import Path
from build_integral_server_distribution import INCLUDE,excluded,VERSION

ROOT=Path(__file__).resolve().parents[1]
def sha(b):return hashlib.sha256(b).hexdigest()
def canonical(v):return (json.dumps(v,ensure_ascii=False,sort_keys=True,indent=2)+'\n').encode()
def build(output,wheel):
    raise RuntimeError("Combined Server/PWA deployment is retired. Build Server with build_integral_server_distribution.py and PWA with PWAClient/tools/build_release.py.")
    output.mkdir(parents=True,exist_ok=False)
    stamp=datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ')
    source_name=f'INTEGRAL_SERVER_{VERSION}_WAKABA_{stamp}_SOURCE.zip'
    base={'version':VERSION,'snapshot':stamp,'formal_release':False,
          'baseline_commit':subprocess.check_output(['git','rev-parse','HEAD'],cwd=ROOT,text=True).strip(),
          'working_tree_dirty':bool(subprocess.check_output(['git','status','--porcelain'],cwd=ROOT,text=True).strip()),
          'origin':'https://kanachan.mydns.jp','api_base':'/WAKABA/',
          'gateway_path':'/WAKABA/gb-room-relay','gateway_port':25166,
          'source_name':source_name,'source_url':'https://kanachan.mydns.jp/integral_emulator_pwa/source/'+source_name}
    app={};modes={}
    extras=['LICENSE_SCOPE.md','THIRD_PARTY_NOTICES.md','ASSET_PROVENANCE.md',
            'LICENSES/GPL-3.0-or-later.txt','scripts/build_wakaba_deployment.py',
            'scripts/build_integral_server_distribution.py','scripts/public_source_integrity.py',
            'deploy/wakaba/activate.py']
    for relative in [*INCLUDE,*map(Path,extras)]:
        origin=ROOT/relative
        if not origin.exists():raise ValueError(f'missing source: {relative}')
        paths=sorted(origin.rglob('*')) if origin.is_dir() else [origin]
        for p in paths:
            if p.is_symlink():raise ValueError(f'symlink not allowed: {p}')
            if p.is_dir() or excluded(p):continue
            name=p.relative_to(ROOT).as_posix()
            if p.suffix.lower() in {'.env','.key','.pem','.gb','.gbc','.sav','.z64','.n64','.v64'}:raise ValueError(f'private/runtime content not allowed: {name}')
            if p.suffix=='.bin' and name!='runtimes/gb/assets/bootroms/sgb2_boot.bin':continue
            app[name]=p.read_bytes();modes[name]=0o755 if os.access(p,os.X_OK) else 0o644
    html=app['PWAClient/index.html'].decode()
    for key,value in [('integral-api-base',base['api_base']),('integral-room-gateway',base['gateway_path'])]:
        html,n=re.subn(r'(<meta name="'+key+r'" content=")[^"]*(">)',lambda m:m[1]+value+m[2],html)
        if n!=1:raise ValueError('missing/duplicate PWA meta: '+key)
    app['PWAClient/index.html']=html.encode()
    sw=app['PWAClient/service-worker.js'].decode();h=hashlib.sha256()
    for asset in json.loads(re.search(r'const ASSETS = (\[.*?\]);',sw)[1]):
        h.update(asset.encode());h.update(app['PWAClient/'+('index.html' if asset=='./' else asset)])
    app['PWAClient/service-worker.js']=re.sub(r'const CACHE = "[^"]+";',f'const CACHE = "integral-pwa-shell-{h.hexdigest()[:16]}";',sw).encode()
    base['pwa_cache']=h.hexdigest()[:16]
    source_meta={**base,'schema':'integral-wakaba-source-v1','files':{n:sha(b) for n,b in sorted(app.items())}}
    source_io=io.BytesIO()
    with zipfile.ZipFile(source_io,'w',zipfile.ZIP_DEFLATED) as z:
        for n,b in sorted(app.items()):
            i=zipfile.ZipInfo(n,(2026,1,1,0,0,0));i.compress_type=zipfile.ZIP_DEFLATED;i.external_attr=(0o100000|modes[n])<<16;z.writestr(i,b)
        z.writestr('WAKABA_SOURCE_SNAPSHOT.json',canonical(source_meta))
    source=source_io.getvalue();(output/source_name).write_bytes(source)
    payload={'app/'+n:b for n,b in app.items()}
    payload['activate.py']=app['deploy/wakaba/activate.py']
    payload['source/'+source_name]=source
    with zipfile.ZipFile(wheel) as z:
        if not wheel.name.endswith('-py3-none-any.whl') or any(n.endswith(('.so','.dylib','.pyd')) for n in z.namelist()):raise ValueError('pure Python wheel required')
    payload['wheels/'+wheel.name]=wheel.read_bytes()
    manifest={**base,'schema':'integral-wakaba-deployment-v1','source_sha256':sha(source),
              'files':{n:sha(b) for n,b in sorted(payload.items())}}
    manifest_bytes=canonical(manifest);digest=sha(manifest_bytes)
    payload['DEPLOYMENT_MANIFEST.json']=manifest_bytes
    archive=output/f'INTEGRAL_SERVER_{VERSION}_WAKABA_DEPLOY.tar.gz'
    with tarfile.open(archive,'w:gz') as t:
        for n,b in sorted(payload.items()):
            i=tarfile.TarInfo('wakaba-deploy/'+n);i.size=len(b);i.mode=modes.get(n.removeprefix('app/'),0o644) if n.startswith('app/') else 0o644;t.addfile(i,io.BytesIO(b))
    with tarfile.open(archive) as t:
        assert {m.name for m in t.getmembers()}=={'wakaba-deploy/'+n for n in payload}
        for n,b in payload.items():assert t.extractfile('wakaba-deploy/'+n).read()==b
    (output/'DEPLOYMENT_MANIFEST.json').write_bytes(manifest_bytes)
    (output/'SHA256SUMS').write_text(f'{sha(archive.read_bytes())}  {archive.name}\n{sha(source)}  {source_name}\n{digest}  DEPLOYMENT_MANIFEST.json\n')
    print(json.dumps({'archive':str(archive),'manifest_sha256':digest,'archive_sha256':sha(archive.read_bytes()),'files':len(payload),'pwa_cache':base['pwa_cache']},indent=2))
    return archive,digest
if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('--output',type=Path,required=True);p.add_argument('--wheel',type=Path,required=True);a=p.parse_args();build(a.output.resolve(),a.wheel.resolve())
