#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
"""Loopback PWA + unchanged API; original synthetic N64 and GB ROMs only."""
import argparse,base64,hashlib,http.client,importlib.util,json,os,secrets,socket,subprocess,threading,time
from http.server import ThreadingHTTPServer
from pathlib import Path
PWA=Path(__file__).resolve().parents[1];ROOT=PWA.parent
def request(port,method,path,body=None,token=''):
 connection=http.client.HTTPConnection('127.0.0.1',port,timeout=15)
 try:
  connection.request(method,path,None if body is None else json.dumps(body),{'Content-Type':'application/json','Authorization':'Bearer '+token});r=connection.getresponse();data=json.loads(r.read())
  if r.status!=200:raise RuntimeError(f'{method} {path}: {r.status} {data}')
  return data
 finally:connection.close()
def main(a):
 out=Path(a.output).resolve();out.mkdir(parents=True,exist_ok=False)
 spec=importlib.util.spec_from_file_location('n64_fixture',PWA/'tests/n64_fixture.py');fixture=importlib.util.module_from_spec(spec);spec.loader.exec_module(fixture)
 cart=a.real_rom.read_bytes() if a.real_rom else fixture.generate('controller',probes=True,interrupts=a.irq_probe or a.tlb_probe,faults=a.tlb_probe);(out/'probe.z64').write_bytes(cart)
 subprocess.run(['node','--input-type=module','-e',f"import {{syntheticROM}} from {(PWA/'tests/fixture.js').as_uri()!r};import fs from 'node:fs';for(let id=0;id<4;id++){{const rom=syntheticROM({{rtc:id===1}});rom[0x7000]=id;fs.writeFileSync({str(out)!r}+'/tp'+(id+1)+'.gb',rom);}}"],check=True)
 from integral_emulator.api import LeagueApplication,create_handler
 app=LeagueApplication(out/'server-data');app.allow_self_registration=True
 api=ThreadingHTTPServer(('127.0.0.1',0),create_handler(app));thread=threading.Thread(target=api.serve_forever,daemon=True);thread.start();port=api.server_port
 with socket.socket() as sock:sock.bind(('127.0.0.1',0));front=sock.getsockname()[1]
 log=(out/'proxy.log').open('w');proxy=subprocess.Popen(['node',str(PWA/'tools/dev_server.mjs'),'--port',str(front),'--api',f'http://127.0.0.1:{port}'],stdout=log,stderr=log)
 try:
  password=secrets.token_urlsafe(24);request(port,'POST','/auth/register',{'username':'n64_pwa','password':password});token=request(port,'POST','/auth/login',{'username':'n64_pwa','password':password,'client_version':'0.5.0-beta'})['token']['token']
  metadata=json.loads(subprocess.check_output(['node','--input-type=module','-e',f"import {{inspectROM}} from {(PWA/'storage.js').as_uri()!r};import fs from 'node:fs';const bytes=fs.readFileSync({str(out/'probe.z64')!r});const {{data,...metadata}}=await inspectROM({{name:'probe.z64',size:bytes.length,arrayBuffer:async()=>bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.length)}});console.log(JSON.stringify(metadata));"],text=True))
  entries=[{**metadata,'slot':1}]
  for i in range(4):
   rom=(out/f'tp{i+1}.gb').read_bytes();save=b'\xff'*8192
   if i==1:
    rtc=bytearray(48);rtc[0]=10;rtc[4]=20;rtc[8]=12;rtc[16]=0x40;rtc[20:40]=rtc[:20];rtc[40:48]=int(time.time()).to_bytes(8,'little');save+=rtc
   entries.append({'slot':i+2,'filename':f'tp{i+1}.gb','sha256':hashlib.sha256(rom).hexdigest(),'sha1':hashlib.sha1(rom).hexdigest(),'platform':'gb','region':'WORLD','rom_header_title':'PWA TEST','generated_initial_save_data':base64.b64encode(save).decode()})
  request(port,'POST','/rom-slots/apply',{'slots':entries},token)
  for _ in range(100):
   try:
    with socket.create_connection(('127.0.0.1',front),timeout=.1):break
   except OSError:time.sleep(.05)
  config={'url':f'http://127.0.0.1:{front}/integral_emulator_pwa/','output':str(out),'password':password,'browser':a.browser,'realROM':bool(a.real_rom),'irqProbe':a.irq_probe or a.tlb_probe,'tlbProbe':a.tlb_probe,'checkpointProbe':a.checkpoint_probe,'recordingOnly':a.recording_only,'logOff':a.log_off,'memoryProfile':a.memory_profile,'cpuBackend':a.cpu_backend,'expectMemoryLimit':a.expect_memory_limit,'recoveryProbe':a.recovery_probe,'recoveryHealth':a.recovery_health};path=out/'config.json';path.write_text(json.dumps(config));path.chmod(0o600)
  env={**os.environ,'PLAYWRIGHT_BROWSERS_PATH':a.browsers}
  result=subprocess.run(['node',str(PWA/'tests/n64-browser.mjs'),str(path),a.playwright],capture_output=True,text=True,timeout=300,env=env);(out/'browser.log').write_text(result.stdout+result.stderr);print(result.stdout+result.stderr,flush=True)
  if result.returncode:raise RuntimeError('N64 browser acceptance failed')
 finally:proxy.terminate();proxy.wait();log.close();api.shutdown();api.server_close();thread.join()
if __name__=='__main__':
 p=argparse.ArgumentParser();p.add_argument('--output',required=True);p.add_argument('--playwright',required=True);p.add_argument('--browsers',required=True);p.add_argument('--browser',choices=['chromium','webkit'],default='webkit');p.add_argument('--real-rom',type=Path);p.add_argument('--irq-probe',action='store_true');p.add_argument('--tlb-probe',action='store_true');p.add_argument('--checkpoint-probe',action='store_true');p.add_argument('--recording-only',action='store_true');p.add_argument('--log-off',action='store_true');p.add_argument('--memory-profile',choices=[*'ABCDEF','E-AS32','E-AS128','E-AS512']);p.add_argument('--cpu-backend',choices=['cached_interpreter','pure_interpreter']);p.add_argument('--recovery-health',action='store_true');p.add_argument('--recovery-probe',action='store_true');p.add_argument('--expect-memory-limit',action='store_true');main(p.parse_args())
