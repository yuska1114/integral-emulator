#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-or-later
"""Sequential local acceptance matrix. No production connections or real ROMs."""
import argparse,json,os,subprocess,sys
from pathlib import Path
ROOT=Path(__file__).resolve().parents[2]
CASES={
 'webkit-desktop-battle':['--browser','webkit','--peer','desktop','--mode','battle','--seconds','6'],
 'chrome-pwa-battle':['--mode','battle','--seconds','3'],
 **{f'chrome-pwa-{f}':['--mode','trade','--seconds','2','--fault',f] for f in ['no-ack','bad-ack','missing-candidate','stale-fence','lost-host-response','lost-receipt-response','late-result','offline','crash']},
 'chrome-pwa-long-trade':['--mode','trade','--seconds','120'],
}
def main():
 p=argparse.ArgumentParser(description=__doc__);p.add_argument('--playwright',required=True);p.add_argument('--output',default='dist/gb-room-pwa/phase2-final');p.add_argument('--case',action='append',choices=list(CASES));a=p.parse_args()
 out=Path(a.output).resolve();out.mkdir(parents=True,exist_ok=True);results=[]
 for name in a.case or CASES:
  directory=out/name
  with (out/(name+'.log')).open('w') as log:
   result=subprocess.run([sys.executable,str(ROOT/'scripts/test_gb_room_pwa_host.py'),'--output',str(directory),'--playwright',a.playwright,'--finish',*CASES[name]],cwd=ROOT,env={**os.environ,'PYTHONPATH':str(ROOT/'src')},stdout=log,stderr=subprocess.STDOUT,timeout=250)
  if result.returncode:raise RuntimeError(f'{name} failed; see {out/(name+".log")}')
  result=json.loads((directory/'result.json').read_text());results.append({'case':name,**result});print('PASS',name,flush=True)
 (out/'matrix.json').write_text(json.dumps(results,indent=2)+'\n')
if __name__=='__main__':main()
