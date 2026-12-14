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
entries['vendor/ejs-mupen64plus-next/libretro/integral-video-probe.h']=(HERE/'video-probe.h').read_bytes()
entries['vendor/ejs-mupen64plus-next/libretro/integral-cpu-probe.h']=(HERE/'cpu-probe.h').read_bytes()
entries['vendor/ejs-mupen64plus-next/libretro/integral-first-tlb-fault.h']=(HERE/'first-tlb-fault.h').read_bytes()
manifest={'schema':'integral-n64-native-source-v1','commits':{name:lock['commits'][name] for name in sources},'files':{n:sha(b) for n,b in sorted(entries.items())}}
entries['N64_SOURCE.json']=(json.dumps(manifest,indent=2)+'\n').encode()
with (output/'source.tar.gz').open('wb') as raw,gzip.GzipFile(filename='',fileobj=raw,mode='wb',mtime=0) as compressed,tarfile.open(fileobj=compressed,mode='w') as tar:
 for name,data in sorted(entries.items()):
  info=tarfile.TarInfo(name);info.size=len(data);info.mode=modes.get(name,0o644);info.mtime=0;tar.addfile(info,io.BytesIO(data))
files={name:sha((output/name).read_bytes()) for name in ('mupen64plus_next_libretro.js','mupen64plus_next_libretro.wasm','source.tar.gz')}
metadata={'schema':'integral-pwa-n64-runtime-v1','abi':1,'sources':sources,'files':files,'emscripten':lock['emscripten'],'settings':{'renderer':'GLideN64','rsp':'HLE','cpu':'cached_interpreter','webgl':2,'threads':False,'resolution':'640x480','preserveDrawingBuffer':True,'copyColorFromRDRAM':False},'build':{'platform':'emscripten','ASYNC':1,'HAVE_THREADS':0,'HAVE_OPENGLES3':1,'STACK_SIZE':134217728,'INITIAL_HEAP':536870912,'HAVE_CHD':0,'HAVE_7ZIP':0,'HAVE_RWEBAUDIO':1,'LIGHT_DEBUG':0}}
metadata['diagnostics']={'videoPipeline':{'abi':1,'words':21,'enabledOnlyWhenRecording':True,'samplingSeconds':5,'pixelReadback':False,'cpuState':False,'memoryGuards':False,'counterBits':32,'stages':['RSP graphics/audio task dispatch','HLE DList / direct RDP dispatch','GLideN64 DList / RDP entry and return','GLideN64 VI entry and return','GLideN64 draw entry and return','GLideN64 buffer swap entry and return','libretro new / duplicate video callback']}}
metadata['diagnostics']['cpuInterrupts']={'abi':1,'enabledOnlyWhenRecording':True,'samplingSeconds':5,'pcHistoryIntervalVIs':60,'graphicsRing':64,'irqRing':64,'pcRing':32,'recordWords':16,'stateWords':40,'guestMemoryWrites':False,'instructionTrace':False,'registers':['PC','CP0 Status/Cause/EPC/BadVAddr/Count/Compare','SP/RA/GP (64-bit halves)','MI interrupt/mask','SP status/PC/task/lock','DP status/start/end/current/deferred','VI registers','bounded interrupt queue state'],'historySemantics':'Graphics/DP completion isolated from audio and VI; general exception capture after EPC/EXL update before vector jump; TLB capture after BadVAddr update; per-VI history throttling is separate from event counters.'}
metadata['diagnostics']['firstTlbFault']={'abi':1,'words':210,'writeOncePerWasmInstance':True,'incomingBeforeExceptionEdits':True,'afterEPCAdjustment':True,'gprCount':32,'codeWindows':2,'wordsPerWindow':9,'codeReads':'direct KSEG0/KSEG1 RDRAM only, no MMIO or TLB translation','instructionTrace':False,'persistentSessionMetadata':True}
metadata['diagnostics']['checkpoints']={'abi':1,'optIn':True,'intervalVIs':60,'retainedStates':10,'boundary':'end of retro_run after a completed core VI interval','stateFormat':'RetroArch RASTATE wrapping Mupen64Plus 1.9','compression':'gzip in a dedicated Worker','stateLoadCompletionCallback':True,'replayBeforeCoreFrameCallback':True,'replayEnabledInNormalPlay':False,'hostHeapAndGPUStateSerialized':False}
from gliden64_backports import describe
metadata['gliden64_backports']=describe(stage=2)
metadata['memoryComparisonBaseline']=json.loads((HERE/'memory-baseline.json').read_text())
profiles=json.loads((HERE/'memory-profiles.json').read_text());catalog=[]
for profile in profiles:
 if profile['id'].startswith('E-AS'):continue
 base=output/profile['base'];variant=json.loads(json.dumps(metadata))
 variant['memoryProfile']=profile
 variant['build']['ASYNCIFY_STACK_SIZE']=8192
 variant['build'].update({'INITIAL_MEMORY':profile['initialMemory'],'INITIAL_HEAP':profile['initialMemory'],'STACK_SIZE':profile['stackSize'],'ALLOW_MEMORY_GROWTH':profile['allowMemoryGrowth']})
 variant['files']={name:sha((base/name).read_bytes()) for name in ('mupen64plus_next_libretro.js','mupen64plus_next_libretro.wasm')}
 if profile['id']=='A':variant['files']['source.tar.gz']=files['source.tar.gz'];primary=variant
 else:
  variant['sourceArchive']={'path':'../source.tar.gz','sha256':files['source.tar.gz']}
  (base/'provenance.json').write_text(json.dumps(variant,indent=2)+'\n')
 catalog.append({**profile,'files':variant['files'],**({'provenance_sha256':sha((base/'provenance.json').read_bytes())} if profile['id']!='A' else {})})
primary['memoryProfiles']={'default':'A','variants':catalog}
(output/'provenance.json').write_text(json.dumps(primary,indent=2)+'\n')
print(json.dumps({'runtime':primary['files'],'profiles':catalog,'source_files':len(entries)}))
