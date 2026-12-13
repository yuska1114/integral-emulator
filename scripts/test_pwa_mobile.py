#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-or-later
"""Independent PWA + unchanged local API Mobile acceptance; synthetic ROM only."""
import argparse,base64,hashlib,http.client,json,os,secrets,shutil,socket,subprocess,threading,time
from http.server import ThreadingHTTPServer
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
def request(port,method,path,body=None,token=''):
    c=http.client.HTTPConnection('127.0.0.1',port,timeout=15)
    try:
        c.request(method,path,None if body is None else json.dumps(body),{'Content-Type':'application/json','Authorization':'Bearer '+token});r=c.getresponse();data=json.loads(r.read())
        if r.status!=200:raise RuntimeError(f'{method} {path}: {r.status} {data}')
        return data
    finally:c.close()
def main(a):
    out=Path(a.output).resolve();out.mkdir(parents=True,exist_ok=False)
    packages=out/'packages';shutil.copytree(ROOT/'test_fixtures/gb_mobile/packages',packages)
    rdir=packages/'synthetic_numbers_a/releases/2026-09-02.1';e=bytearray(512);e[0:2]=b'MA';e[0xbe:0xc0]=sum(e[:0xbe]).to_bytes(2,'big');(rdir/'adapter-eeprom-template.bin').write_bytes(e)
    release=json.loads((rdir/'release.json').read_text());release['artifacts'][0].update(size=512,sha256=hashlib.sha256(e).hexdigest());release['package_digest']=hashlib.sha256(json.dumps({'artifacts':release['artifacts'],'materializers':release['materializers']},ensure_ascii=True,separators=(',',':'),sort_keys=True).encode()).hexdigest();(rdir/'release.json').write_text(json.dumps(release))
    # Match fixture route content and preserve all package catalog validation.
    subprocess.run(['node','--input-type=module','-e',f"import {{mobileProbeROM}} from {(ROOT/'PWAClient/tests/mobile-fixture.js').as_uri()!r};import fs from 'node:fs';const rom=mobileProbeROM();fs.writeFileSync({str(out/'probe.gbc')!r},rom);rom[0x7000]^=1;fs.writeFileSync({str(out/'probe-copy.gbc')!r},rom);"],check=True)
    os.environ['INTEGRAL_EMULATOR_GB_RUNTIME_MOBILE_PACKAGE_ROOT']=str(packages)
    from integral_emulator.api import LeagueApplication,create_handler
    app=LeagueApplication(out/'server-data');app.allow_self_registration=True
    calls=[];base=create_handler(app)
    class Handler(base):
        def do_PUT(self):calls.append(('PUT',self.path));super().do_PUT()
    api=ThreadingHTTPServer(('127.0.0.1',0),Handler);thread=threading.Thread(target=api.serve_forever,daemon=True);thread.start();port=api.server_port
    with socket.socket() as sock:sock.bind(('127.0.0.1',0));front=sock.getsockname()[1]
    log=(out/'proxy.log').open('w');proxy=subprocess.Popen(['node',str(ROOT/'PWAClient/tools/dev_server.mjs'),'--port',str(front),'--api',f'http://127.0.0.1:{port}'],stdout=log,stderr=log)
    try:
        password=secrets.token_urlsafe(24);request(port,'POST','/auth/register',{'username':'mobile_pwa','password':password});token=request(port,'POST','/auth/login',{'username':'mobile_pwa','password':password,'client_version':'0.5.0-beta'})['token']['token'];rom=(out/'probe.gbc').read_bytes()
        entries=[]
        for slot,filename in [(1,'probe.gbc'),(6,'probe-copy.gbc')]:
            data=(out/filename).read_bytes();entries.append({'slot':slot,'filename':filename,'sha256':hashlib.sha256(data).hexdigest(),'sha1':hashlib.sha1(data).hexdigest(),'platform':'gb','region':'JP','rom_header_title':'INTEGRAL DEMO A','generated_initial_save_data':base64.b64encode(b'\xff'*8192).decode()})
        request(port,'POST','/rom-slots/apply',{'slots':entries},token)
        for i in range(100):
            try:
                with socket.create_connection(('127.0.0.1',front),timeout=.1):break
            except OSError:time.sleep(.05)
        cfg={'url':f'http://127.0.0.1:{front}/integral_emulator_pwa/','password':password,'output':str(out),'browser':a.browser};path=out/'config.json';path.write_text(json.dumps(cfg));path.chmod(0o600)
        env={**os.environ,'PLAYWRIGHT_BROWSERS_PATH':os.environ.get('PLAYWRIGHT_BROWSERS_PATH',str(ROOT/'dist/test-tools/browsers'))}
        result=subprocess.run(['node',str(ROOT/'PWAClient/tests/mobile-browser.mjs'),str(path),a.playwright],capture_output=True,text=True,timeout=130,env=env);(out/'browser.log').write_text(result.stdout+result.stderr);print(result.stdout+result.stderr,flush=True);(out/'api-put-count.json').write_text(json.dumps({'puts':len(calls)}))
        if result.returncode:raise RuntimeError('Mobile browser acceptance failed')
    finally:proxy.terminate();proxy.wait();log.close();api.shutdown();api.server_close();thread.join()
if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('--output',required=True);p.add_argument('--playwright',required=True);p.add_argument('--browser',choices=['chromium','webkit'],default='webkit');main(p.parse_args())
