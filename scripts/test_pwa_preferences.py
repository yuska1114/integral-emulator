#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-or-later
"""Local GB launch presets/settings/version acceptance with synthetic ROMs only."""
import argparse,base64,hashlib,json,secrets,subprocess,threading
from http.server import ThreadingHTTPServer
from pathlib import Path
from integral_emulator.api import LeagueApplication,create_handler
from test_gb_room_pwa import ROOT,request

def run(args):
    out=Path(args.output).resolve();out.mkdir(parents=True,exist_ok=False)
    subprocess.run(['node','--input-type=module','-e',f'''import {{syntheticROM}} from {(ROOT/'PWAClient/tests/fixture.js').as_uri()!r};import fs from 'node:fs';for(let i=0;i<2;i++){{const r=syntheticROM({{resetMarker:true}});r[0x2000]=i;fs.writeFileSync({str(out)!r}+'/game'+i+'.gb',r);}}'''],check=True)
    app=LeagueApplication(out/'storage');app.allow_self_registration=True
    api=ThreadingHTTPServer(('127.0.0.1',0),create_handler(app));thread=threading.Thread(target=api.serve_forever,daemon=True);thread.start();port=api.server_port
    try:
        password=secrets.token_urlsafe(20)
        for name,positions in [('prefs_alice',[3,6]),('prefs_bob',[2,7])]:
            request(port,'POST','/auth/register',{'username':name,'password':password})
            token=request(port,'POST','/auth/login',{'username':name,'password':password})['token']['token'];slots=[]
            for i,slot in enumerate(positions):
                data=(out/f'game{i}.gb').read_bytes()
                slots.append({'slot':slot,'filename':f'game{i}.gb','sha256':hashlib.sha256(data).hexdigest(),'sha1':hashlib.sha1(data).hexdigest(),'platform':'gb','region':'WORLD','rom_header_title':'PWA TEST','generated_initial_save_data':base64.b64encode(b'\xff'*8192).decode()})
            request(port,'POST','/rom-slots/apply',{'slots':slots,'confirm_delete_saves':True},token)
        config={'url':f'http://127.0.0.1:{port}/pwa/','password':password,'output':str(out),'browser':args.browser,'version':json.loads((ROOT/'PWAClient/package.json').read_text())['version']}
        path=out/'config.json';path.write_text(json.dumps(config));path.chmod(0o600)
        result=subprocess.run(['node',str(ROOT/'scripts/gb_room_pwa/preferences-browser.mjs'),str(path),args.playwright],capture_output=True,text=True,timeout=100)
        (out/'browser.log').write_text(result.stdout+result.stderr);print(result.stdout+result.stderr,flush=True)
        if result.returncode:raise RuntimeError('PWA preferences browser test failed')
    finally:api.shutdown();api.server_close();thread.join()

if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('--output',required=True);p.add_argument('--playwright',required=True);p.add_argument('--browser',choices=['chromium','webkit'],default='webkit');run(p.parse_args())
