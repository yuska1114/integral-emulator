#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
"""Reuse exact E objects and sources; vary only the final Asyncify stack setting."""
from pathlib import Path
import argparse,hashlib,json,os,re,shlex,shutil,subprocess,tarfile
from setup import PWA,WORK
sha=lambda p:hashlib.sha256(p.read_bytes()).hexdigest()
SIZES={'E-AS32':32768,'E-AS128':131072,'E-AS512':524288}
def build(out,seed=WORK):
 out=out.resolve();out.mkdir(parents=True,exist_ok=False);front=seed/'vendor/ejs-retroarch';baseline_dir=PWA/'runtime/n64/memory-E';baseline=json.loads((baseline_dir/'provenance.json').read_text());archive=PWA/'runtime/n64/source.tar.gz'
 if sha(archive)!=baseline['sourceArchive']['sha256']:raise ValueError('E native source archive mismatch')
 with tarfile.open(archive) as tar:source=json.load(tar.extractfile('N64_SOURCE.json'))
 if any(sha(seed/n)!=h for n,h in source['files'].items()):raise ValueError('Native source differs from E')
 for name,h in baseline['files'].items():
  if sha(baseline_dir/name)!=h:raise ValueError('E binary mismatch')
 make=['emmake','make','-n','-f','Makefile.emulatorjs','TARGET=mupen64plus_next_libretro.js','HAVE_THREADS=0','ASYNC=1','HAVE_OPENGLES3=1','STACK_SIZE=134217728','INITIAL_HEAP=805306368','ALLOW_MEMORY_GROWTH=1','HAVE_CHD=0','HAVE_7ZIP=0','HAVE_RWEBAUDIO=1','LIGHT_DEBUG=0']
 r=subprocess.run(make,cwd=front,capture_output=True,text=True,check=True);(out/'make-dry-run.txt').write_text(r.stdout+r.stderr)
 lines=[shlex.split(line) for line in r.stdout.splitlines() if ' -o mupen64plus_next_libretro.js ' in line and not line.startswith(('echo','LD '))]
 if len(lines)!=1:raise ValueError('Ambiguous final E link command')
 original=lines[0];position=original.index('ASYNCIFY_STACK_SIZE=8192');output_index=original.index('-o')+1
 baseline_js=(baseline_dir/'mupen64plus_next_libretro.js').read_text()
 if len(re.findall(r'\bStackSize:8192\b',baseline_js))!=1:raise ValueError('E generated JS does not confirm 8192 bytes')
 inputs=[(front/a).resolve() for a in original if a.endswith(('.o','.a','.bc')) and not a.startswith('-')]
 protected={str(p):sha(p) for p in set(inputs)|{p for p in (PWA/'runtime/n64').rglob('*') if p.is_file()}|{front/'mupen64plus_next_libretro.js',front/'mupen64plus_next_libretro.wasm'}}
 (out/'protected.before.json').write_text(json.dumps(protected,indent=2)+'\n')
 shutil.copytree(seed/'em-cache',out/'em-cache');env={**os.environ,'EM_CACHE':str(out/'em-cache')};reports=[];pending=[]
 for name,size in SIZES.items():
  dest=out/name;dest.mkdir();command=original.copy();command[output_index]=str(dest/'mupen64plus_next_libretro.js');command[position]=f'ASYNCIFY_STACK_SIZE={size}'
  (dest/'command.json').write_text(json.dumps({'cwd':str(front),'baseline':original,'executed':command},indent=2)+'\n')
  print('Linking',name,'ASYNCIFY_STACK_SIZE='+str(size),flush=True)
  with (dest/'link.log').open('w') as f:subprocess.run(command,cwd=front,env=env,stdout=f,stderr=subprocess.STDOUT,check=True)
  js=(dest/'mupen64plus_next_libretro.js').read_text();normalized=re.sub(r'\bStackSize:'+str(size)+r'\b','StackSize:8192',js)
  if normalized!=baseline_js:raise ValueError('Unexpected generated JS differences: '+name)
  if sha(dest/'mupen64plus_next_libretro.wasm')!=baseline['files']['mupen64plus_next_libretro.wasm']:raise ValueError('WASM differs from E: '+name)
  profile={'id':name,'initialMemory':805306368,'stackSize':134217728,'allowMemoryGrowth':1,'base':'asyncify-as'+str(size//1024)+'/','asyncifyStackSize':size,'comparisonBase':'E'}
  metadata=json.loads(json.dumps(baseline));metadata['memoryProfile']=profile;metadata['build']['ASYNCIFY_STACK_SIZE']=size;metadata['comparison']={'base':'E','baselineAsyncifyStackSize':8192,'asyncifyStackSize':size,'onlyFinalLinkSettingChanged':True,'wasmIdenticalToE':True,'generatedJSOnlyStackSizeChanged':True,'libcoFiberStackSize':131072,'libcoFiberStackChanged':False};metadata['files']={n:sha(dest/n) for n in ('mupen64plus_next_libretro.js','mupen64plus_next_libretro.wasm')}
  (dest/'provenance.json').write_text(json.dumps(metadata,indent=2)+'\n');pending.append((profile,dest))
  reports.append({'id':name,'asyncifyStackSize':size,'files':metadata['files'],'wasmIdenticalToE':True,'jsOnlyStackSizeChanged':True})
 if any(sha(Path(n))!=h for n,h in protected.items()):raise ValueError('Existing artifacts were changed')
 if any(sha(seed/n)!=h for n,h in source['files'].items()):raise ValueError('Native sources changed')
 for profile,dest in pending:
  site=PWA/'runtime/n64'/profile['base'];site.mkdir(exist_ok=True)
  for name in ('mupen64plus_next_libretro.js','mupen64plus_next_libretro.wasm','provenance.json'):shutil.copy2(dest/name,site/name)
 (out/'verification.json').write_text(json.dumps({'baselineFinalLinkAsyncifyStackSize':8192,'nativeSourcesUnchanged':len(source['files']),'protectedArtifactsUnchanged':len(protected),'profileResults':reports},indent=2)+'\n')
 print(json.dumps(reports,indent=2),flush=True)
if __name__=='__main__':
 p=argparse.ArgumentParser(description=__doc__);p.add_argument('--work',type=Path,required=True);p.add_argument('--seed',type=Path,default=WORK);a=p.parse_args();build(a.work,a.seed)
