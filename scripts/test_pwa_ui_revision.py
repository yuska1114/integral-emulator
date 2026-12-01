#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-or-later
"""PWA UI revision acceptance against unchanged isolated API; synthetic ROMs only."""
import argparse,base64,hashlib,json,secrets,socket,subprocess,threading,time,os
from http.server import ThreadingHTTPServer
from pathlib import Path
from integral_emulator.api import LeagueApplication,create_handler
from test_pwa_mobile import request
ROOT=Path(__file__).resolve().parents[1]
def main(a):
 out=Path(a.output).resolve();out.mkdir(parents=True,exist_ok=False)
 subprocess.run(['node','--input-type=module','-e',f"import {{syntheticROM}} from {(ROOT/'PWAClient/tests/fixture.js').as_uri()!r};import fs from 'node:fs';for(let i=0;i<3;i++){{let r=syntheticROM({{sgb:i===0,cgb:i>0,resetMarker:true,ir:i>0}});r[0x2000]=i;fs.writeFileSync({str(out)!r}+'/game'+i+'.gb',r);}}"],check=True)
 app=LeagueApplication(out/'data');app.allow_self_registration=True;api=ThreadingHTTPServer(('127.0.0.1',0),create_handler(app));thread=threading.Thread(target=api.serve_forever,daemon=True);thread.start();port=api.server_port
 with socket.socket() as s:s.bind(('127.0.0.1',0));front=s.getsockname()[1]
 log=(out/'proxy.log').open('w');proxy=subprocess.Popen(['node',str(ROOT/'PWAClient/tools/dev_server.mjs'),'--port',str(front),'--api',f'http://127.0.0.1:{port}'],stdout=log,stderr=log)
 try:
  password=secrets.token_urlsafe(24);request(port,'POST','/auth/register',{'username':'ui_test','password':password});token=request(port,'POST','/auth/login',{'username':'ui_test','password':password})['token']['token'];slots=[]
  for i in range(3):
   r=(out/f'game{i}.gb').read_bytes();slots.append({'slot':i+1,'filename':f'game{i}.gb','platform':'gb','region':'WORLD','rom_header_title':'PWA TEST','sha256':hashlib.sha256(r).hexdigest(),'sha1':hashlib.sha1(r).hexdigest(),'generated_initial_save_data':base64.b64encode(b'\xff'*8192).decode()})
  request(port,'POST','/rom-slots/apply',{'slots':slots},token)
  for _ in range(100):
   try:
    with socket.create_connection(('127.0.0.1',front),timeout=.1):break
   except OSError:time.sleep(.05)
  cfg={'url':f'http://127.0.0.1:{front}/integral_emulator_pwa/','password':password,'output':str(out),'browser':a.browser};p=out/'config.json';p.write_text(json.dumps(cfg));p.chmod(0o600)
  result=subprocess.run(['node',str(ROOT/'PWAClient/tests/ui-revision-browser.mjs'),str(p),a.playwright],capture_output=True,text=True,timeout=140,env={**os.environ,'PLAYWRIGHT_BROWSERS_PATH':str(ROOT/'dist/test-tools/browsers')});(out/'browser.log').write_text(result.stdout+result.stderr);print(result.stdout+result.stderr,flush=True)
  if result.returncode:raise RuntimeError('PWA UI acceptance failed')
 finally:proxy.terminate();proxy.wait();log.close();api.shutdown();api.server_close();thread.join()
if __name__=='__main__':
 p=argparse.ArgumentParser();p.add_argument('--output',required=True);p.add_argument('--browser',choices=['chromium','webkit'],required=True);p.add_argument('--playwright',required=True);main(p.parse_args())
