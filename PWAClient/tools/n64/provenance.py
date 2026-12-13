#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
"""Record the actual runtime and include complete patched native sources."""
import gzip,hashlib,io,json,os,subprocess,tarfile
from pathlib import Path
from setup import PWA,WORK
HERE=Path(__file__).resolve().parent
sha=lambda b:hashlib.sha256(b).hexdigest()
output=PWA/'runtime/n64';lock=json.loads((HERE/'sources.lock.json').read_text())
entries={};sources={};modes={}
for name in ('ejs-mupen64plus-next','ejs-retroarch'):
 root=WORK/'vendor'/name
 if (root/'.git').exists():
  files=subprocess.check_output(['git','ls-files','-z'],cwd=root).decode().split('\0')
  for relative in files:
   p=root/relative
   if not relative or not p.is_file():continue
   entries['vendor/'+name+'/'+relative]=p.read_bytes()
   modes['vendor/'+name+'/'+relative]=0o755 if os.access(p,os.X_OK) else 0o644
  sources[name]={'commit':subprocess.check_output(['git','rev-parse','HEAD'],cwd=root,text=True).strip(),'patch':subprocess.check_output(['git','diff','--binary'],cwd=root).decode()}
 else:
  snapshot=json.loads((WORK/'N64_SOURCE.json').read_text());prefix='vendor/'+name+'/'
  for relative in snapshot['files']:
   if not relative.startswith(prefix):continue
   p=WORK/relative;entries[relative]=p.read_bytes();modes[relative]=0o755 if os.access(p,os.X_OK) else 0o644
  sources[name]={'commit':lock['commits'][name],'patched_source_archive':True}
entries['vendor/ejs-mupen64plus-next/libretro/integral-pwa.h']=(HERE/'bridge.h').read_bytes()
manifest={'schema':'integral-n64-native-source-v1','commits':{name:lock['commits'][name] for name in sources},'files':{n:sha(b) for n,b in sorted(entries.items())}}
entries['N64_SOURCE.json']=(json.dumps(manifest,indent=2)+'\n').encode()
with (output/'source.tar.gz').open('wb') as raw,gzip.GzipFile(filename='',fileobj=raw,mode='wb',mtime=0) as compressed,tarfile.open(fileobj=compressed,mode='w') as tar:
 for name,data in sorted(entries.items()):
  info=tarfile.TarInfo(name);info.size=len(data);info.mode=modes.get(name,0o644);info.mtime=0;tar.addfile(info,io.BytesIO(data))
files={name:sha((output/name).read_bytes()) for name in ('mupen64plus_next_libretro.js','mupen64plus_next_libretro.wasm','source.tar.gz')}
metadata={'schema':'integral-pwa-n64-runtime-v1','abi':1,'sources':sources,'files':files,'emscripten':lock['emscripten'],'settings':{'renderer':'GLideN64','rsp':'HLE','cpu':'cached_interpreter','webgl':2,'threads':False,'resolution':'640x480','preserveDrawingBuffer':True,'copyColorFromRDRAM':False},'build':{'platform':'emscripten','ASYNC':1,'HAVE_THREADS':0,'HAVE_OPENGLES3':1,'STACK_SIZE':134217728,'INITIAL_HEAP':536870912,'HAVE_CHD':0,'HAVE_7ZIP':0,'HAVE_RWEBAUDIO':1,'LIGHT_DEBUG':0}}
(output/'provenance.json').write_text(json.dumps(metadata,indent=2)+'\n')
print(json.dumps({'runtime':files,'source_files':len(entries)}))
