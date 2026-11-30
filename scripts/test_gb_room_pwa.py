#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-or-later
"""Local real C Host / Relay / Gateway / PWA interop. No production connections.

Requires the optional room-gateway dependency, built C Host, Node and Playwright.
Synthetic ROMs only. Records separate evidence for Battle, Trade and abort.
"""
import argparse,asyncio,base64,hashlib,http.client,json,os,re,secrets,socket,struct,subprocess,threading,time
from pathlib import Path
from http.server import ThreadingHTTPServer
from integral_emulator.api import LeagueApplication,create_handler
from integral_emulator.gb_room_gateway import GatewayConfig,GBRoomGateway
from integral_emulator.n64_runtime_media_relay import AuthenticatedN64RuntimeMediaRelay
ROOT=Path(__file__).resolve().parents[1]

def desktop_host_gate(output):
    # Compile the real parent launch predicate instead of bypassing it by
    # starting the child Runtime regardless of control state.
    source=(ROOT/'c_client/client_room_link.c').read_text()
    predicate=re.search(r'bool gb_runtime_fixed_host_may_start_for_control_state\([\s\S]*?\n}',source)
    if not predicate:raise RuntimeError('Desktop launch predicate not found')
    c=output/'desktop-host-gate.c';binary=output/'desktop-host-gate'
    c.write_text('#include <stdbool.h>\n#include <string.h>\n'+predicate[0]+ '\nint main(int argc,char **argv){return argc==2 && gb_runtime_fixed_host_may_start_for_control_state("host",argv[1]) ? 0 : 1;}\n')
    subprocess.run(['cc','-o',str(binary),str(c)],check=True)
    return lambda state:subprocess.run([str(binary),state],check=False).returncode==0

def free_port():
    with socket.socket() as s:s.bind(('127.0.0.1',0));return s.getsockname()[1]

def request(port,method,path,body=None,token=''):
    c=http.client.HTTPConnection('127.0.0.1',port,timeout=15)
    try:
        c.request(method,path,json.dumps(body) if body is not None else None,{'Content-Type':'application/json','Authorization':'Bearer '+token})
        r=c.getresponse();data=json.loads(r.read())
        if r.status!=200:raise RuntimeError(f'{method} {path}: {r.status} {data}')
        return data
    finally:c.close()

async def run(args):
    output=Path(args.output).resolve();output.mkdir(parents=True,exist_ok=False)
    may_start=desktop_host_gate(output)
    assert may_start('READY') and not may_start('WAITING_PEER')
    subprocess.run(['node','--input-type=module','-e',f'''import {{syntheticROM}} from {json.dumps((ROOT/'PWAClient/tests/fixture.js').as_uri())};import fs from 'node:fs';for(let i=0;i<2;i++)fs.writeFileSync({json.dumps(str(output))}+'/player'+i+'.gbc',syntheticROM({{cgb:false,resetMarker:true,link:{{byte:i?0x3c:0xa5,internal:i===0,pattern:i?15:240}}}}));'''],check=True)
    app=LeagueApplication(output/'storage');app.allow_self_registration=True
    api=ThreadingHTTPServer(('127.0.0.1',0),create_handler(app));threading.Thread(target=api.serve_forever,daemon=True).start();port=api.server_port
    listener=socket.create_server(('127.0.0.1',0));relay_port=listener.getsockname()[1]
    app.n64_runtime_media_relay_host='127.0.0.1';app.n64_runtime_media_relay_port=relay_port;app.n64_runtime_media_relay_transport='plain'
    relay=AuthenticatedN64RuntimeMediaRelay([output/'storage'])
    def accept():
        while True:
            try:s,addr=listener.accept()
            except OSError:return
            threading.Thread(target=relay.handle_client,args=(s,addr,None,'plain'),daemon=True).start()
    threading.Thread(target=accept,daemon=True).start()
    password=secrets.token_urlsafe(20);tokens={}
    for name in ['room_host','room_remote']:
        request(port,'POST','/auth/register',{'username':name,'password':password})
        tokens[name]=request(port,'POST','/auth/login',{'username':name,'password':password})['token']['token']
    for name in tokens:
        slots=[]
        for i in range(2 if name=='room_host' else 1):
            index=i if name=='room_host' else 1;rom=(output/f'player{index}.gbc').read_bytes()
            slots.append({'slot':i+1,'filename':f'player{index}.gbc','sha256':hashlib.sha256(rom).hexdigest(),'sha1':hashlib.sha1(rom).hexdigest(),'platform':'gb','region':'WORLD','rom_header_title':'PWA TEST','generated_initial_save_data':base64.b64encode(b'\xff'*8192).decode()})
        request(port,'POST','/rom-slots/apply',{'slots':slots,'confirm_delete_saves':True},tokens[name])
    room=request(port,'POST','/room-matching/create',{'mode':'link_cable'},tokens['room_host'])['room']
    request(port,'POST',f'/rooms/{room["room_number"]}/state',{'slot':'ROM1','ready':True,'link_mode':args.mode},tokens['room_host'])
    front=free_port();gateway_port=free_port();gateway=GBRoomGateway(GatewayConfig('127.0.0.1',relay_port,'plain',(f'http://127.0.0.1:{front}',)))
    config={'url':f'http://127.0.0.1:{front}','code':room['room_code'],'password':password,'mode':args.mode,'abort':args.abort,'browser':args.browser,'output':str(output),'frames':args.frames,'offline':args.offline,'crash':args.crash,'auth_expired':args.auth_expired}
    (output/'config.json').write_text(json.dumps(config));(output/'config.json').chmod(0o600);proxy=None;host_process=None;browser=None
    host_result={};stop=threading.Event()
    def host_control():
        nonlocal host_process
        try:
            for _ in range(300):
                current=request(port,'GET','/room-matching/current',token=tokens['room_host'])['room'];request(port,'POST','/rooms/heartbeat',{},tokens['room_host'])
                if current and len(current['users'])==2 and not current['users'][0]['ready']:
                    current=request(port,'POST',f'/rooms/{room["room_number"]}/state',{'ready':True},tokens['room_host'])['room']
                if current and len(current['users'])==2 and all(u['ready'] for u in current['users']):
                    started=request(port,'POST',f'/rooms/{room["room_number"]}/start',{'link_mode':args.mode},tokens['room_host']);break
                if stop.wait(.2):return
            else:raise RuntimeError('Host readiness timed out')
            sid=started['link_session']['id'];host_result['session_id']=sid
            control=request(port,'GET',f'/gb-runtime-fixed-host-sessions/{sid}/manifest',token=tokens['room_host'])['gb_runtime_fixed_host_session'];m=control['manifest']
            available=[{'game_type':m[p+'_game_type'],'platform':m[p+'_platform'],'rom_header_title':m[p+'_rom_header_title']} for p in ['host','remote']]
            request(port,'POST',f'/gb-runtime-fixed-host-sessions/{sid}/preflight',{'protocol_id':control['protocol_id'],'runtime_build_id':m['runtime_build_id'],'manifest_digest':control['manifest_digest'],'available_roms':available},tokens['room_host'])
            states=[]
            for _ in range(30):
                state=request(port,'GET',f'/gb-runtime-fixed-host-sessions/{sid}/manifest',token=tokens['room_host'])['gb_runtime_fixed_host_session']['state']
                states.append(state)
                if may_start(state):break
                if state!='PREFLIGHT':raise RuntimeError('Desktop Host cannot start at '+state)
                if stop.wait(1):return
            else:raise RuntimeError('Desktop Host never observed READY')
            # Deliberately allow Remote multiple polls while Host prepares SAVs.
            # READY must remain available until Host itself issues its ticket.
            if stop.wait(2):return
            state=request(port,'GET',f'/gb-runtime-fixed-host-sessions/{sid}/manifest',token=tokens['room_host'])['gb_runtime_fixed_host_session']['state']
            host_result['startup']={'parent_gate_states':states,'before_host_ticket':state,'host_preparation_delay_seconds':2}
            if not may_start(state):raise RuntimeError('Remote consumed READY before Host ticket: '+state)
            snapshots=request(port,'GET',f'/gb-runtime-fixed-host-sessions/{sid}/runtime-snapshots',token=tokens['room_host'])['runtime_snapshots']
            save_a=base64.b64decode(snapshots['host']['save_data']);save_b=base64.b64decode(snapshots['remote']['save_data'])
            snapshot_ipc=b'IFS1\x01\x00\x00\x00'+struct.pack('!II',len(save_a),len(save_b))+save_a+save_b
            ticket=request(port,'POST',f'/gb-runtime-fixed-host-sessions/{sid}/relay-ticket',{},tokens['room_host'])
            host_result['startup']['after_host_ticket']=ticket['gb_runtime_fixed_host_session']['state'];c=ticket['connection']
            before=[]
            for name in tokens:
                slot=request(port,'GET','/rom-slots',token=tokens[name])['slots'][0];before.append(request(port,'GET',f'/saves/{slot["save_id"]}',token=tokens[name])['save'])
            env={**os.environ,'SDL_VIDEODRIVER':'dummy','SDL_AUDIODRIVER':'dummy','INTEGRAL_EMULATOR_GB_RUNTIME_FIXED_HOST_TICKET':c['ticket'],'INTEGRAL_EMULATOR_GB_RUNTIME_FIXED_HOST_HEADLESS_SMOKE':'1','INTEGRAL_EMULATOR_GB_RUNTIME_FIXED_HOST_HEADLESS_FINISH_FRAME':str(args.frames),'INTEGRAL_EMULATOR_GB_RUNTIME_FIXED_HOST_SAVE_POLICY':m['save_policy'],'INTEGRAL_EMULATOR_GB_RUNTIME_FIXED_HOST_HEADLESS_RECEIPT_FILE':str(output/'host-receipt.bin')}
            with (output/'host.log').open('w') as log:
                host_process=subprocess.Popen([str(ROOT/'c_client/build/integral_gb_runtime_fixed_host'),'--role','host','--relay-host','127.0.0.1','--relay-port',str(relay_port),'--relay-transport','plain','--session',sid,'--rom1',str(output/'player0.gbc'),'--rom2',str(output/'player1.gbc'),'--snapshot-stdin','--rtc-target-unix',str(int(time.time()))],env=env,stdin=subprocess.PIPE,stdout=log,stderr=subprocess.STDOUT)
                host_process.stdin.write(snapshot_ipc);host_process.stdin.close();del snapshot_ipc,save_a,save_b,snapshots
                while host_process.poll() is None:
                    request(port,'POST','/rooms/heartbeat',{},tokens['room_host'])
                    if stop.wait(1):host_process.terminate();break
                host_result['exit']=host_process.wait(timeout=10)
            if not (args.abort or args.crash or args.auth_expired):assert host_result['exit']==0
            else:
                host_result['state']=request(port,'GET',f'/gb-runtime-fixed-host-sessions/{sid}/manifest',token=tokens['room_host'])['gb_runtime_fixed_host_session']['state'];assert host_result['state']=='ABORTED'
            if args.mode=='trade' and not (args.abort or args.crash or args.auth_expired) and host_result['exit']==0:
                data=(output/'host-receipt.bin').read_bytes();assert data[:6]==b'IFR1\x01\x01';a,b=struct.unpack('!II',data[112:120]);assert len(data)==120+a+b
                lock=request(port,'GET','/game/status',token=tokens['room_host'])['game_session']
                result=request(port,'POST',f'/gb-runtime-fixed-host-sessions/{sid}/host-finish',{'terminal_digest':data[16:48].hex(),'final_frame':struct.unpack('!Q',data[8:16])[0],'host_candidate':base64.b64encode(data[120:120+a]).decode(),'remote_candidate':base64.b64encode(data[120+a:]).decode(),'game_session_id':lock['game_session_id'],'fencing_token':lock['fencing_token']},tokens['room_host']);host_result['finish']=result['gb_runtime_fixed_host_session']['state']
            if args.auth_expired:tokens['room_remote']=request(port,'POST','/auth/login',{'username':'room_remote','password':password})['token']['token']
            after=[]
            for name in tokens:
                slot=request(port,'GET','/rom-slots',token=tokens[name])['slots'][0];after.append(request(port,'GET',f'/saves/{slot["save_id"]}',token=tokens[name])['save'])
            host_result['before']=[{'revision':s['revision'],'sha256':s['sha256']} for s in before];host_result['after']=[{'revision':s['revision'],'sha256':s['sha256']} for s in after]
            if args.mode=='trade' and not (args.abort or args.crash or args.auth_expired):assert all(b['revision']>a['revision'] for a,b in zip(before,after))
            else:assert host_result['before']==host_result['after']
            host_result['success']=True
        except Exception as e:
            import traceback;host_result['error']=traceback.format_exc()
        finally:(output/'host.json').write_text(json.dumps(host_result,indent=2))
    host_thread=threading.Thread(target=host_control,daemon=True)
    try:
        async with gateway.serve('127.0.0.1',gateway_port):
            proxy=subprocess.Popen(['node',str(ROOT/'scripts/gb_room_pwa/proxy.mjs'),str(front),str(port),str(gateway_port)],stdout=subprocess.PIPE,text=True);await asyncio.to_thread(proxy.stdout.readline)
            host_thread.start()
            browser=await asyncio.create_subprocess_exec('node',str(ROOT/'scripts/gb_room_pwa/browser.mjs'),str(output/'config.json'),args.playwright,stdout=asyncio.subprocess.PIPE,stderr=asyncio.subprocess.STDOUT)
            stdout,_=await asyncio.wait_for(browser.communicate(),args.frames/50+80);(output/'browser.log').write_bytes(stdout);print(stdout.decode(),flush=True)
            if browser.returncode:raise RuntimeError('Browser test failed')
            await asyncio.to_thread(host_thread.join,15)
            if not host_result.get('success'):raise RuntimeError('Host test failed: '+str(host_result))
            print('PASS real C Host / existing Relay / Gateway / PWA',args.mode,'auth-expired' if args.auth_expired else 'renderer-crash' if args.crash else 'abort' if args.abort else 'complete',flush=True)
    finally:
        stop.set()
        if browser and browser.returncode is None:browser.kill()
        if host_process and host_process.poll() is None:host_process.terminate()
        if proxy:proxy.terminate();proxy.wait(timeout=5)
        listener.close();await asyncio.to_thread(api.shutdown);api.server_close()

if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('--output',required=True);p.add_argument('--playwright',required=True);p.add_argument('--mode',choices=['battle','trade'],default='battle');p.add_argument('--browser',choices=['chromium','webkit','firefox'],default='chromium');p.add_argument('--abort',action='store_true');p.add_argument('--offline',action='store_true');p.add_argument('--crash',action='store_true');p.add_argument('--auth-expired',action='store_true');p.add_argument('--frames',type=int,default=900);asyncio.run(run(p.parse_args()))
