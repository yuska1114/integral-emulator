#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-or-later
"""Loopback PWA Host -> existing Relay -> PWA/Desktop Remote, synthetic ROM only."""
import argparse,asyncio,base64,hashlib,json,os,re,secrets,socket,struct,subprocess,threading,time
from pathlib import Path
from http.server import ThreadingHTTPServer
from integral_emulator.api import LeagueApplication,create_handler
from integral_emulator.gb_room_gateway import GatewayConfig,GBRoomGateway
from integral_emulator.n64_runtime_media_relay import AuthenticatedN64RuntimeMediaRelay
from test_gb_room_pwa import ROOT,free_port,request

async def run(args):
    out=Path(args.output).resolve();out.mkdir(parents=True,exist_ok=False)
    subprocess.run(['node','--input-type=module','-e',f"import {{hostInput}} from {(ROOT/'PWAClient/tests/host-fixture.js').as_uri()!r};import fs from 'node:fs';const i=hostInput();i.roms.forEach((r,n)=>{{r.fill(0,0x134,0x144);r.set(new TextEncoder().encode(n?'PWA REMOTE':'PWA HOST'),0x134);r[0x14d]=0;for(let j=0x134;j<=0x14c;j++)r[0x14d]=(r[0x14d]-r[j]-1)&255;fs.writeFileSync({str(out)!r}+'/player'+n+'.gb',r);}});"],check=True)
    roms=[(out/f'player{i}.gb').read_bytes() for i in range(2)]
    app=LeagueApplication(out/'storage');app.allow_self_registration=True
    api=ThreadingHTTPServer(('127.0.0.1',0),create_handler(app));threading.Thread(target=api.serve_forever,daemon=True).start();port=api.server_port
    listener=socket.create_server(('127.0.0.1',0));relay_port=listener.getsockname()[1]
    app.n64_runtime_media_relay_host='127.0.0.1';app.n64_runtime_media_relay_port=relay_port;app.n64_runtime_media_relay_transport='plain'
    relay=AuthenticatedN64RuntimeMediaRelay([out/'storage'])
    def accept():
        while True:
            try:s,addr=listener.accept()
            except OSError:return
            threading.Thread(target=relay.handle_client,args=(s,addr,None,'plain'),daemon=True).start()
    threading.Thread(target=accept,daemon=True).start()
    password=secrets.token_urlsafe(20);tokens={}
    for name in ['room_host','room_remote']:
        request(port,'POST','/auth/register',{'username':name,'password':password});tokens[name]=request(port,'POST','/auth/login',{'username':name,'password':password})['token']['token']
        entries=[]
        for i in range(2 if name=='room_host' else 1):
            index=i if name=='room_host' else 1;rom=roms[index]
            entries.append({'slot':i+1,'filename':f'player{index}.gb','sha256':hashlib.sha256(rom).hexdigest(),'sha1':hashlib.sha1(rom).hexdigest(),'platform':'gb','region':'WORLD','rom_header_title':'PWA REMOTE' if index else 'PWA HOST','generated_initial_save_data':base64.b64encode(b'\xff'*8192).decode()})
        request(port,'POST','/rom-slots/apply',{'slots':entries,'confirm_delete_saves':True},tokens[name])
    def save_state():
        result=[]
        for name in tokens:
            slot=request(port,'GET','/rom-slots',token=tokens[name])['slots'][0];s=request(port,'GET',f'/saves/{slot["save_id"]}',token=tokens[name])['save'];result.append({'revision':s['revision'],'sha256':s['sha256']})
        return result
    before=save_state();front=free_port();gateway_port=free_port();gateway=GBRoomGateway(GatewayConfig('127.0.0.1',relay_port,'plain',(f'http://127.0.0.1:{front}',)))
    config={'url':f'http://127.0.0.1:{front}','password':password,'output':str(out),'browser':args.browser,'peer':args.peer,'mode':args.mode,'seconds':args.seconds,'finish':args.finish,'fault':args.fault,'roms':[list(r) for r in roms]}
    (out/'config.json').write_text(json.dumps(config));(out/'config.json').chmod(0o600)
    stop=threading.Event();native=None;native_result={};proxy=None;browser=None
    def remote_control():
        nonlocal native
        try:
            for _ in range(300):
                room=request(port,'GET','/room-matching/current',token=tokens['room_host'])['room']
                if room:break
                if stop.wait(.1):return
            else:raise RuntimeError('PWA create timed out')
            room=request(port,'POST','/room-matching/join',{'room_code':room['room_code']},tokens['room_remote'])['room']
            request(port,'POST',f'/rooms/{room["room_number"]}/state',{'slot':'ROM1','ready':True},tokens['room_remote'])
            for _ in range(300):
                room=request(port,'GET','/room-matching/current',token=tokens['room_remote'])['room']
                request(port,'POST','/rooms/heartbeat',{},tokens['room_remote'])
                if room and room.get('link_session_id'):break
                if stop.wait(.1):return
            sid=room['link_session_id'];c=request(port,'GET',f'/gb-runtime-fixed-host-sessions/{sid}/manifest',token=tokens['room_remote'])['gb_runtime_fixed_host_session']
            request(port,'POST',f'/gb-runtime-fixed-host-sessions/{sid}/preflight',{'protocol_id':c['protocol_id'],'runtime_build_id':c['manifest']['runtime_build_id'],'manifest_digest':c['manifest_digest'],'available_roms':[]},tokens['room_remote'])
            for _ in range(300):
                c=request(port,'GET',f'/gb-runtime-fixed-host-sessions/{sid}/manifest',token=tokens['room_remote'])['gb_runtime_fixed_host_session']
                if c['state'] in {'READY','WAITING_PEER'}:break
                if stop.wait(.1):return
            conn=request(port,'POST',f'/gb-runtime-fixed-host-sessions/{sid}/relay-ticket',{},tokens['room_remote'])['connection']
            env={**os.environ,'SDL_VIDEODRIVER':'dummy','SDL_AUDIODRIVER':'dummy','INTEGRAL_EMULATOR_GB_RUNTIME_FIXED_HOST_HEADLESS_SMOKE':'1','INTEGRAL_EMULATOR_GB_RUNTIME_FIXED_HOST_TICKET':conn['ticket'],'INTEGRAL_EMULATOR_GB_RUNTIME_FIXED_HOST_SAVE_POLICY':c['manifest']['save_policy'],'INTEGRAL_EMULATOR_GB_RUNTIME_FIXED_HOST_HEADLESS_RECEIPT_FILE':str(out/'remote-receipt.bin')}
            with (out/'native-remote.log').open('w') as log:
                native=subprocess.Popen([str(ROOT/'c_client/build/integral_gb_runtime_fixed_host'),'--role','remote','--relay-host','127.0.0.1','--relay-port',str(relay_port),'--relay-transport','plain','--session',sid],env=env,stdout=log,stderr=subprocess.STDOUT)
                while native.poll() is None:
                    request(port,'POST','/rooms/heartbeat',{},tokens['room_remote'])
                    if stop.wait(.5):native.terminate();break
                native_result['exit']=native.wait(timeout=5)
            if args.finish and args.mode=='trade' and not args.fault and native_result['exit']==0:
                data=(out/'remote-receipt.bin').read_bytes();assert data[:6]==b'IFR1\x01\x02' and len(data)==120
                request(port,'POST',f'/gb-runtime-fixed-host-sessions/{sid}/terminal-receipt',{'terminal_digest':data[16:48].hex(),'final_frame':struct.unpack('!Q',data[8:16])[0]},tokens['room_remote'])
                native_result['receiptSubmitted']=True
        except Exception:
            import traceback;native_result['error']=traceback.format_exc()
    thread=threading.Thread(target=remote_control,daemon=True)
    try:
        async with gateway.serve('127.0.0.1',gateway_port):
            proxy=subprocess.Popen(['node',str(ROOT/'scripts/gb_room_pwa/proxy.mjs'),str(front),str(port),str(gateway_port)],stdout=subprocess.PIPE,text=True);await asyncio.to_thread(proxy.stdout.readline)
            if args.peer=='desktop':thread.start()
            browser=await asyncio.create_subprocess_exec('node',str(ROOT/'scripts/gb_room_pwa/host-browser.mjs'),str(out/'config.json'),args.playwright,stdout=asyncio.subprocess.PIPE,stderr=asyncio.subprocess.STDOUT)
            stdout,_=await asyncio.wait_for(browser.communicate(),args.seconds+100);(out/'browser.log').write_bytes(stdout);print(stdout.decode(),flush=True)
            if browser.returncode:raise RuntimeError('PWA Host browser test failed')
            if args.peer=='desktop':
                await asyncio.to_thread(thread.join,5)
                if native_result.get('error'):raise RuntimeError(native_result['error'])
                if args.finish and not args.fault:assert native_result.get('exit')==0,native_result
                log=(out/'native-remote.log').read_text();decoded=[float(x) for x in re.findall(r'decoded_fps=([0-9.]+)',log)];audio=[int(x) for x in re.findall(r'audio_queue_max_ms=([0-9]+)',log)]
                assert 'GB_FIXED_INPUT_DELAY' in log and 'GB_FIXED_RTT' in log and any(x>10 for x in decoded) and any(x>0 for x in audio),log
                native_result.update(decoded_fps=decoded,audio_queue_max_ms=audio,audio_conceals=[int(x) for x in re.findall(r'audio_conceals=([0-9]+)',log)])
            if args.fault=='crash':await asyncio.sleep(28)
            room=request(port,'GET','/room-matching/current',token=tokens['room_host'])['room']
            # Session id remains in test metadata even after end_game clears ROOM.
            metadata=json.loads((out/'browser.json').read_text());sid=metadata['sessionID']
            control=request(port,'GET',f'/gb-runtime-fixed-host-sessions/{sid}/manifest',token=tokens['room_host'])['gb_runtime_fixed_host_session']
            after=save_state()
            should_commit=args.finish and args.mode=='trade' and args.fault in {'','lost-host-response','lost-receipt-response','late-result','offline'}
            if should_commit:
                assert control['state']=='FINISHED',control
                assert all(b['revision']==a['revision']+1 and b['sha256']!=a['sha256'] for a,b in zip(before,after)),(before,after)
            else:assert before==after,(before,after)
            result={'success':True,'peer':args.peer,'mode':args.mode,'finish':args.finish,'fault':args.fault,'state':control['state'],'before':before,'after':after,'native':native_result}
            (out/'result.json').write_text(json.dumps(result,indent=2));print('PASS PWA Host ->',args.peer,'finish' if args.finish else 'cancel',args.fault or args.mode)
    finally:
        stop.set()
        if browser and browser.returncode is None:browser.kill()
        if native and native.poll() is None:native.terminate()
        if proxy:proxy.terminate();proxy.wait(timeout=5)
        listener.close();await asyncio.to_thread(api.shutdown);api.server_close()

if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('--output',required=True);p.add_argument('--playwright',required=True);p.add_argument('--browser',choices=['chromium','webkit'],default='chromium');p.add_argument('--peer',choices=['pwa','desktop'],default='pwa');p.add_argument('--mode',choices=['battle','trade'],default='battle');p.add_argument('--seconds',type=int,default=12);p.add_argument('--finish',action='store_true');p.add_argument('--fault',choices=['','no-ack','bad-ack','missing-candidate','stale-fence','lost-host-response','lost-receipt-response','late-result','offline','crash'],default='');asyncio.run(run(p.parse_args()))
