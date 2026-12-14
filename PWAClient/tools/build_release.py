#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-or-later
"""Build standalone PWA source ZIP and static bundle from this repository."""
import argparse,io,json,os,re,tarfile,zipfile
from datetime import datetime,timezone
from pathlib import Path
from urllib.parse import urlsplit
from release import sha,encoded,cache_id,verify
from version import synchronize,validate_release_version

PWA=Path(__file__).resolve().parents[1]
def build(output,previous=None,origin='https://kanachan.mydns.jp',public_path='/integral_emulator_pwa/',api_base='/WAKABA/',gateway_path='/WAKABA/gb-room-relay',root=PWA,remove_assets=(),development=False):
    synchronize(root,check=True)
    url=urlsplit(origin)
    if url.scheme not in ('https','http') or url.username or url.password or url.path or url.query or url.fragment or (url.scheme=='http' and url.hostname not in ('localhost','127.0.0.1','::1')):raise ValueError('invalid public origin')
    for p in (public_path,api_base,gateway_path):
        if not p.startswith('/') or p.startswith('//') or '..' in p.split('/') or any(c in p for c in '?#"<>\\'):raise ValueError('invalid public path')
    if not public_path.endswith('/'):raise ValueError('public path must end in /')
    package=json.loads((root/'package.json').read_text());version=package['version']
    prior=json.loads(previous.read_text()) if previous else {};old_version=prior.get('pwa_version')
    if development and (not version.startswith('999.') or public_path!='/integral-emulator_pwa_dev/'):raise ValueError('development channel requires version 999 and the development public path')
    validate_release_version(version,old_version,development=development)
    removed=set(prior.get('assets',{}))-set(json.loads((root/'public-assets.json').read_text()))
    if set(remove_assets)!=removed:raise ValueError('asset removal requires explicit migration listing exactly the retired assets')
    output.mkdir(parents=True,exist_ok=False);stamp=datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ')
    name=f'INTEGRAL_PWA_{version}_{stamp}_SOURCE.zip';source_url=origin+public_path+'source/'+name
    files={};modes={}
    # Distribute complete matching native sources with the PWA source ZIP.
    native=root/'runtime/n64/provenance.json'
    if native.exists():
        provenance=json.loads(native.read_text())
        for native_name,expected in provenance['files'].items():
            path=root/'runtime/n64'/native_name
            if not path.is_file() or sha(path.read_bytes())!=expected:raise ValueError('N64 runtime/source mismatch; run tools/build_n64_runtime.sh: '+native_name)
        # All linked memory profiles must belong to this release and share its native source.
        for entry in provenance.get('memoryProfiles',{}).get('variants',[]):
            base=(root/'runtime/n64'/entry['base']).resolve()
            if not base.is_relative_to((root/'runtime/n64').resolve()):raise ValueError('unsafe N64 memory profile path')
            profile=json.loads((base/'provenance.json').read_text())
            if entry.get('provenance_sha256') and sha((base/'provenance.json').read_bytes())!=entry['provenance_sha256']:raise ValueError('N64 memory profile metadata mismatch')
            for profile_name,expected in entry['files'].items():
                path=(base/profile_name).resolve()
                if not path.is_relative_to((root/'runtime/n64').resolve()) or sha(path.read_bytes())!=expected:raise ValueError('N64 memory profile runtime mismatch')
            if profile['memoryProfile']['id']!=entry['id']:raise ValueError('N64 memory profile identity mismatch')
            archive=profile.get('sourceArchive')
            if archive:
                path=(base/archive['path']).resolve()
                if path!=(root/'runtime/n64/source.tar.gz').resolve() or sha(path.read_bytes())!=archive['sha256']:raise ValueError('N64 memory profile source mismatch')
    for p in sorted(root.rglob('*')):
        if p.is_symlink():raise ValueError('PWA source symlink: '+str(p))
        if not p.is_file() or any(n in p.relative_to(root).parts for n in ('__pycache__','node_modules','.venv','dist')) or p.name=='.DS_Store' or p.name.startswith('._'):continue
        if p.suffix.lower() in ('.gb','.gbc','.sav','.srm','.state','.n64repro','.z64','.n64','.v64','.env','.pem','.key','.pyc'):raise ValueError('private/ROM file: '+str(p))
        n='PWAClient/'+p.relative_to(root).as_posix();files[n]=p.read_bytes();modes[n]=0o755 if os.access(p,os.X_OK) else 0o644
    # Shared client/runtime C code is explicit. Python Server, config, installer,
    # Server release metadata and Server deployment scripts never enter this ZIP.
    for relative in json.loads((root/'runtime/source-files.json').read_text()):
        origin_path=root.parent/relative
        if not origin_path.exists():raise ValueError('missing shared runtime source: '+relative)
        for p in sorted(origin_path.rglob('*')) if origin_path.is_dir() else [origin_path]:
            if p.is_symlink():raise ValueError('shared source symlink')
            if not p.is_file() or p.name.startswith('._') or p.name=='.DS_Store':continue
            n=p.relative_to(root.parent).as_posix();files[n]=p.read_bytes();modes[n]=0o644
    html=files['PWAClient/index.html'].decode()
    html=re.sub(r'\s*<meta name="integral-pwa-source" content="[^"]*">','',html)
    html=re.sub(r'\s*<link rel="alternate" type="application/zip" title="PWA source code" href="[^"]*">','',html)
    for key,value in [('integral-api-base',api_base),('integral-room-gateway',gateway_path)]:
        html,count=re.subn(r'(<meta name="'+key+r'" content=")[^"]*(">)',lambda m:m[1]+value+m[2],html)
        if count!=1:raise ValueError('PWA HTML metadata missing: '+key)
    html=html.replace('</head>',f'  <meta name="integral-pwa-source" content="{source_url}">\n  <link rel="alternate" type="application/zip" title="PWA source code" href="{source_url}">\n</head>')
    files['PWAClient/index.html']=html.encode();assets=json.loads((root/'public-assets.json').read_text())
    shell={n:files['PWAClient/'+n] for n in assets};cache=cache_id(shell)
    files['PWAClient/service-worker.js']=re.sub(r'const CACHE = "[^"]+";',f'const CACHE = "integral-pwa-shell-{cache}";',shell['service-worker.js'].decode()).encode()
    source_meta={'schema':'integral-pwa-source-v2','pwa_version':version,'snapshot':stamp,'files':{n:sha(b) for n,b in sorted(files.items())}}
    buffer=io.BytesIO()
    with zipfile.ZipFile(buffer,'w',zipfile.ZIP_DEFLATED) as z:
        for n,b in sorted(files.items()):
            info=zipfile.ZipInfo(n,(2026,1,1,0,0,0));info.external_attr=(0o100000|modes[n])<<16;info.compress_type=zipfile.ZIP_DEFLATED;z.writestr(info,b)
        z.writestr('PWA_SOURCE.json',encoded(source_meta))
    payload={**{'site/'+n:files['PWAClient/'+n] for n in assets},'source/'+name:buffer.getvalue(),**{n:files['PWAClient/tools/'+n] for n in ('deploy.py','release.py')}}
    manifest={'schema':'integral-pwa-release-v2','pwa_version':version,'snapshot':stamp,'origin':origin,'public_path':public_path,'api_base':api_base,'gateway_path':gateway_path,'source_name':name,'source_url':source_url,'pwa_cache':cache,'previous_version':old_version,'previous_assets':prior.get('assets',{}),'assets':{n:sha(files['PWAClient/'+n]) for n in assets},'files':{n:sha(b) for n,b in sorted(payload.items())}}
    if development:manifest['deployment_channel']='development'
    if removed:manifest['removed_assets']={n:prior['assets'][n] for n in sorted(removed)}
    raw=encoded(manifest);digest=sha(raw);payload['PWA_RELEASE.json']=raw
    bundle=output/'pwa-release';bundle.mkdir()
    for n,b in payload.items():p=bundle/n;p.parent.mkdir(parents=True,exist_ok=True);p.write_bytes(b)
    archive=output/f'INTEGRAL_PWA_{version}_STATIC.tar.gz'
    with tarfile.open(archive,'w:gz') as t:
        for n,b in sorted(payload.items()):info=tarfile.TarInfo('pwa-release/'+n);info.size=len(b);info.mode=0o644;t.addfile(info,io.BytesIO(b))
    verify(bundle.resolve(),digest)
    (output/'SHA256SUMS').write_text(f'{sha(archive.read_bytes())}  {archive.name}\n{digest}  pwa-release/PWA_RELEASE.json\n')
    result={'archive':str(archive),'archive_sha256':sha(archive.read_bytes()),'manifest_sha256':digest,'pwa_version':version,'pwa_cache':cache,'snapshot':stamp,'assets':len(assets),'source_files':len(files)}
    (output/'build.json').write_bytes(encoded(result));return result
if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('--output',type=Path,required=True);p.add_argument('--previous',type=Path);p.add_argument('--origin',default='https://kanachan.mydns.jp');p.add_argument('--public-path',default='/integral_emulator_pwa/');p.add_argument('--development',action='store_true');p.add_argument('--remove-asset',action='append',default=[]);a=p.parse_args();print(json.dumps(build(a.output,a.previous,a.origin,public_path=a.public_path,remove_assets=a.remove_asset,development=a.development),indent=2))
