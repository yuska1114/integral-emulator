#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
"""Pinned, independent PWA N64 toolchain; never edits the investigation checkout."""
import argparse,hashlib,json,os,subprocess,tarfile
from pathlib import Path,PurePosixPath
PWA=Path(__file__).resolve().parents[2]
WORK=Path(os.environ.get('INTEGRAL_N64_WORK',PWA.parent/'dist/pwa-n64-build')).resolve()
def setup(seed=None):
 lock=json.loads((Path(__file__).parent/'sources.lock.json').read_text())
 archive=PWA/'runtime/n64/source.tar.gz';snapshot=WORK/'N64_SOURCE.json'
 if archive.exists() and not (WORK/'vendor/ejs-mupen64plus-next').exists():
  WORK.mkdir(parents=True,exist_ok=True)
  with tarfile.open(archive) as tar:
   manifest=json.load(tar.extractfile('N64_SOURCE.json'))
   if manifest['commits']!={name:lock['commits'][name] for name in ('ejs-mupen64plus-next','ejs-retroarch')}:raise RuntimeError('Native source commit mismatch')
   members=tar.getmembers()
   if {m.name for m in members}!=set(manifest['files'])|{'N64_SOURCE.json'}:raise RuntimeError('Native source inventory mismatch')
   for member in members:
    p=PurePosixPath(member.name)
    if not member.isfile() or p.is_absolute() or '..' in p.parts or '\\' in member.name:raise RuntimeError('Unsafe native source path')
    data=tar.extractfile(member).read()
    if member.name!='N64_SOURCE.json' and hashlib.sha256(data).hexdigest()!=manifest['files'][member.name]:raise RuntimeError('Native source hash mismatch')
    target=WORK/member.name;target.parent.mkdir(parents=True,exist_ok=True);target.write_bytes(data);target.chmod(member.mode&0o755)
 for name in ('ejs-mupen64plus-next','ejs-retroarch'):
  target=WORK/'vendor'/name;target.parent.mkdir(parents=True,exist_ok=True)
  if snapshot.exists() and not (target/'.git').exists():
   if json.loads(snapshot.read_text())['commits'].get(name)!=lock['commits'][name]:raise RuntimeError('Unexpected native source snapshot')
   continue
  if not (target/'.git').exists():
   source=Path(seed)/'vendor'/name if seed else None
   if source and (source/'.git').exists():subprocess.run(['git','clone','--local','--no-hardlinks',str(source),str(target)],check=True)
   else:subprocess.run(['git','clone','--no-checkout',lock['urls'][name],str(target)],check=True)
   subprocess.run(['git','checkout','--detach',lock['commits'][name]],cwd=target,check=True)
  actual=subprocess.check_output(['git','rev-parse','HEAD'],cwd=target,text=True).strip()
  if actual!=lock['commits'][name]:raise RuntimeError('Unexpected checkout: '+str(target))
 sdk=Path(os.environ.get('N64_EMSDK',WORK/'tools/emsdk')).resolve()
 if not sdk.exists():
  subprocess.run(['git','clone',lock['urls']['emsdk'],str(sdk)],check=True)
  subprocess.run(['git','checkout',lock['commits']['emsdk']],cwd=sdk,check=True)
 if not (sdk/'.emscripten').exists():
  subprocess.run([str(sdk/'emsdk'),'install',lock['emscripten']],cwd=sdk,check=True)
  subprocess.run([str(sdk/'emsdk'),'activate',lock['emscripten']],cwd=sdk,check=True)
 version=subprocess.check_output([str(sdk/'upstream/emscripten/emcc'),'--version'],text=True).splitlines()[0]
 if lock['emscripten'] not in version:raise RuntimeError('Unexpected compiler: '+version)
 print(json.dumps({'work':str(WORK),'sdk':str(sdk),'compiler':version}))
if __name__=='__main__':
 p=argparse.ArgumentParser();p.add_argument('--seed',type=Path);a=p.parse_args();setup(a.seed)
