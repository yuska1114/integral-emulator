#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
"""Apply the pinned, cumulative GLideN64 backport series, without changing HEAD."""
from pathlib import Path
import argparse,hashlib,json,os,subprocess
from setup import WORK
ROOT=Path(__file__).resolve().parents[2]
QUEUE=Path(__file__).resolve().parent/'gliden64-backports'
CORE=WORK/'vendor/ejs-mupen64plus-next'
sha=lambda b:hashlib.sha256(b).hexdigest()
def load_series():
 raw=(QUEUE/'series.json').read_bytes();m=json.loads(raw)
 if m['schema']!='gliden64-backport-series-v1':raise ValueError('Unknown series')
 for c in m['commits']:
  for name,key in [('upstream_patch','upstream_sha256'),('patch','patch_sha256')]:
   p=(QUEUE/c[name]).resolve()
   if not p.is_relative_to(QUEUE.resolve()) or sha(p.read_bytes())!=c[key]:raise ValueError('Patch checksum mismatch: '+c['id'])
 return m

def git_apply(core,patch,*,reverse=False,check=True):
 args=['git','apply','--whitespace=nowarn','--directory=GLideN64']
 if reverse:args+=['--reverse']
 if check:args+=['--check']
 args+=[str(patch)]
 # Permit a verified pristine copy outside a repository in the replay audit.
 return subprocess.run(args,cwd=core,env={**os.environ,'GIT_CEILING_DIRECTORIES':str(core.resolve().parent)},capture_output=True,text=True)

def selected_stage(stage=None):
 value=stage if stage is not None else os.environ.get('GLIDEN64_BACKPORT_STAGE','2')
 value=int(value)
 if value not in (0,1,2):raise ValueError('GLIDEN64_BACKPORT_STAGE must be 0, 1 or 2')
 return value

def describe(core=CORE,stage=None):
 m=load_series();stage=selected_stage(stage)
 actual={n:sha((core/'GLideN64'/n).read_bytes()) for n in m['baseline_files']}
 expected=m.get('stage_files',{}).get(str(stage),m['baseline_files'] if stage==0 else None)
 if expected is None or actual!=expected:raise ValueError('GLideN64 source does not match the requested stage')
 for name,h in m['excluded_files'].items():
  if sha((core/'GLideN64'/name).read_bytes())!=h:raise ValueError('Excluded BufferedDrawer source was changed')
 return {'stage':stage,'core_commit':m['core_commit'],'series_sha256':sha((QUEUE/'series.json').read_bytes()),'commits':[{k:c[k] for k in ['id','sha','upstream_sha256','patch_sha256','adaptations']} for c in m['commits'] if c['stage']<=stage],'source_files':actual,'excluded':m['excluded']}

def apply_series(core=CORE,stage=None,*,check_only=False,pristine_copy=False):
 m=load_series();stage=selected_stage(stage)
 if not pristine_copy and not (core/'.git').exists():
  snapshot=json.loads((WORK/'N64_SOURCE.json').read_text())
  if snapshot['commits'].get('ejs-mupen64plus-next')!=m['core_commit']:raise ValueError('Unexpected source archive core identity')
 elif not pristine_copy:
  head=subprocess.check_output(['git','rev-parse','HEAD'],cwd=core,text=True).strip()
  if head!=m['core_commit']:raise ValueError('Unexpected fixed core HEAD; refusing to patch')
 plan=[]
 for c in m['commits']:
  patch=QUEUE/c['patch'];forward=git_apply(core,patch);reverse=git_apply(core,patch,reverse=True)
  if c['stage']>stage:
   if reverse.returncode==0 or forward.returncode!=0:raise ValueError('Later stage already present or unexpected source: '+c['id']+'; use a pristine checkout, not a reverse-patch downgrade')
   continue
  if forward.returncode==0:state='pending'
  elif reverse.returncode==0:state='already-applied'
  else:raise ValueError('Patch does not match source: '+c['id']+'\n'+forward.stderr+reverse.stderr)
  plan.append((c,patch,state))
 if check_only:return {'stage':stage,'patches':[{'id':c['id'],'state':state} for c,p,state in plan]}
 for c,patch,state in plan:
  if state=='pending':
   result=git_apply(core,patch,check=False)
   if result.returncode:raise RuntimeError(result.stderr)
   if git_apply(core,patch,reverse=True).returncode:raise RuntimeError('Post-apply check failed: '+c['id'])
 return describe(core,stage)

if __name__=='__main__':
 p=argparse.ArgumentParser(description=__doc__);p.add_argument('--stage',type=int,choices=[0,1,2]);p.add_argument('--check',action='store_true');a=p.parse_args();print(json.dumps(apply_series(stage=a.stage,check_only=a.check),indent=2))
