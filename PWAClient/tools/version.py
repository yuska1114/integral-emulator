#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-or-later
"""Sync PWA version metadata and shell hash; --bump advances one patch."""
import argparse,hashlib,json,re
from pathlib import Path

ROOT=Path(__file__).resolve().parents[1]
def next_patch(version):
    if not re.fullmatch(r'(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)',version):raise ValueError('PWA version must be major.minor.patch')
    major,minor,patch=map(int,version.split('.'));return f'{major}.{minor}.{patch+1}'

def validate_release_version(version,previous=None,*,development=False):
    if version=='0.4.0-beta' and previous is None:return
    next_patch(version)
    if version.startswith('999.') and not development:raise ValueError('999 versions require the development channel')
    if development and version=='999.0.0' and previous and not previous.startswith('999.'):return
    if previous=='0.4.0-beta':
        if version!='0.1.0':raise ValueError('initial independent PWA version must be 0.1.0')
    elif previous:
        major,minor,patch=map(int,previous.split('.'))
        allowed={next_patch(previous),f'{major}.{minor+1}.0',f'{major+1}.0.0'}
        if version not in allowed:raise ValueError('increment to the next PWA patch, minor or major release before deployment')

def synchronize(root,*,bump=False,check=False):
    package=json.loads((root/'package.json').read_text());version=package['version'];next_patch(version)
    if bump:version=next_patch(version);package['version']=version
    html=(root/'index.html').read_text()
    for pattern,value in [(r'(<meta name="integral-pwa-version" content=")[^"]*(">)',version),(r'(<span id="pwa-version"[^>]*>)[^<]*(</span>)',version)]:
        html,n=re.subn(pattern,lambda m:m[1]+value+m[2],html)
        if n!=1:raise ValueError('missing/duplicate HTML PWA version')
    manifest=json.loads((root/'manifest.json').read_text());manifest['version']=version
    pending={'package.json':json.dumps(package,ensure_ascii=False,indent=2)+'\n','index.html':html,'manifest.json':json.dumps(manifest,ensure_ascii=False,indent=2)+'\n'}
    sw=(root/'service-worker.js').read_text();h=hashlib.sha256()
    for name in json.loads(re.search(r'const ASSETS = (\[.*?\]);',sw)[1]):
        filename='index.html' if name=='./' else name
        h.update(name.encode());h.update(pending[filename].encode() if filename in pending else (root/filename).read_bytes())
    pending['service-worker.js']=re.sub(r'const CACHE = "[^"]+";',f'const CACHE = "integral-pwa-shell-{h.hexdigest()[:16]}";',sw)
    for name,value in pending.items():
        if check:
            if (root/name).read_text()!=value:raise ValueError('PWA version/cache is out of sync: '+name)
        else:(root/name).write_text(value)
    return {'version':version,'pwa_cache':h.hexdigest()[:16]}

if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__);g=p.add_mutually_exclusive_group();g.add_argument('--bump',action='store_true');g.add_argument('--check',action='store_true');a=p.parse_args();print(json.dumps(synchronize(ROOT,bump=a.bump,check=a.check)))
