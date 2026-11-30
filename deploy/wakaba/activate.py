#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-or-later
"""Verified wakaba activation. --verify is unprivileged; --apply requires sudo."""
import argparse,fcntl,hashlib,http.client,json,os,re,shutil,socket,ssl,subprocess,sys,tarfile,tempfile,time,zipfile
from pathlib import Path,PurePosixPath

APP=Path('/opt/integral-server/app')
CONFIG=Path('/etc/integral-server/integral-server.env')
CADDY=Path('/etc/caddy/Caddyfile')
PUBLIC=Path('/home/yuska/hp/integral_emulator_pwa')
GATEWAY='integral-gb-room-gateway.service'
SERVICES=['integral-server.service','integral-server-media-relay.service',GATEWAY]
GW_VENV=Path('/opt/integral-server/gateway-venv')
def sha(b):return hashlib.sha256(b).hexdigest()
def read_env(text):
    result={}
    for raw in text.splitlines():
        s=raw.strip()
        if not s or s.startswith('#'):continue
        if s.startswith('export '):s=s[7:].lstrip()
        k,v=s.split('=',1);k=k.strip();v=v.strip()
        if len(v)>=2 and v[0]==v[-1] and v[0] in "\"'":v=v[1:-1]
        result[k]=v
    return result
def set_env(text,key,value):
    pattern=r'(?m)^\s*(?:export\s+)?'+re.escape(key)+r'\s*=.*$'
    if re.search(pattern,text):return re.sub(pattern,lambda _:key+'='+value,text)
    return text.rstrip()+'\n'+key+'='+value+'\n'
def render_caddy(text,path,port):
    block=f'# BEGIN integral-gb-room-gateway\nhandle {path}* {{\n    reverse_proxy 127.0.0.1:{port}\n}}\n# END integral-gb-room-gateway'
    pattern=r'(?ms)^\s*# BEGIN integral-gb-room-gateway\n.*?^\s*# END integral-gb-room-gateway'
    if re.search(pattern,text):return re.sub(pattern,lambda _:block,text,count=1)
    pattern=r'(?m)^kanachan\.mydns\.jp[ \t]*\{[ \t]*$'
    if len(re.findall(pattern,text))!=1:raise ValueError('expected exactly one kanachan.mydns.jp site')
    return re.sub(pattern,lambda m:m[0]+'\n'+block,text,count=1)
def verify(root,expected):
    data=(root/'DEPLOYMENT_MANIFEST.json').read_bytes()
    if sha(data)!=expected:raise ValueError('deployment manifest checksum mismatch')
    m=json.loads(data)
    if m['schema']!='integral-wakaba-deployment-v1' or m['version']!='0.3.0-beta':raise ValueError('unexpected deployment contract')
    if (not re.fullmatch(r'\d{8}T\d{6}Z',m['snapshot']) or m['origin']!='https://kanachan.mydns.jp'
            or m['api_base']!='/WAKABA/' or m['gateway_path']!='/WAKABA/gb-room-relay'
            or m['gateway_port']!=25166):raise ValueError('unexpected wakaba target')
    expected_source=f"INTEGRAL_SERVER_{m['version']}_WAKABA_{m['snapshot']}_SOURCE.zip"
    if m['source_name']!=expected_source or m['source_url']!=m['origin']+'/integral_emulator_pwa/source/'+expected_source:raise ValueError('source offer mismatch')
    for n,h in m['files'].items():
        p=PurePosixPath(n)
        if p.is_absolute() or '..' in p.parts or '\\' in n or p.as_posix()!=n:raise ValueError('unsafe path')
        f=root/n
        if any(parent.is_symlink() for parent in [f,*f.parents] if parent.is_relative_to(root)):raise ValueError('symlink in deployment')
        if not f.is_file() or sha(f.read_bytes())!=h:raise ValueError('deployment content mismatch: '+n)
    with zipfile.ZipFile(root/'source'/m['source_name']) as z:
        meta=json.loads(z.read('WAKABA_SOURCE_SNAPSHOT.json'))
        if meta['files']!={n[4:]:h for n,h in m['files'].items() if n.startswith('app/')}:raise ValueError('incomplete corresponding source')
        if set(z.namelist())!=set(meta['files'])|{'WAKABA_SOURCE_SNAPSHOT.json'}:raise ValueError('source inventory mismatch')
        for n,h in meta['files'].items():
            if sha(z.read(n))!=h or m['files'].get('app/'+n)!=h:raise ValueError('source/deployment mismatch: '+n)
    return m
def gateway_unit(m,host,port,mode,ca):
    # Values go into systemd ExecStart, so disallow systemd specifiers/quoting.
    if not re.fullmatch(r'[A-Za-z0-9_.:-]+',host):raise ValueError('invalid advertised relay hostname')
    ca_arg=''
    if ca:
        if not re.fullmatch(r'/[A-Za-z0-9_./-]+',ca):raise ValueError('invalid gateway CA path')
        ca_arg=' --ca-file '+ca
    return f'''[Unit]
Description=INTEGRAL EMULATOR GB ROOM WebSocket Gateway
After=network-online.target integral-server-media-relay.service
Wants=network-online.target integral-server-media-relay.service
PartOf=integral-server.service integral-server-media-relay.service

[Service]
Type=simple
User=integral-server
Group=integral-server
WorkingDirectory={APP}
Environment=PYTHONPATH={APP}/src
Environment=PYTHONDONTWRITEBYTECODE=1
ExecStart={GW_VENV}/bin/python -m integral_emulator.gb_room_gateway --listen 127.0.0.1 --port {m['gateway_port']} --relay-host {host} --relay-port {port} --relay-transport {mode} --origin {m['origin']} --path {m['gateway_path']}{ca_arg}
Restart=on-failure
RestartSec=3
UMask=0077
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true

[Install]
WantedBy=multi-user.target
'''
def health(port,path='/health'):
    c=http.client.HTTPConnection('127.0.0.1',port,timeout=5)
    try:
        c.request('GET',path);r=c.getresponse();b=r.read()
        if r.status!=200:raise ValueError('HTTP status '+str(r.status))
        return json.loads(b)
    finally:c.close()
def write_atomic(path,data,mode=0o644):
    old=path.stat() if path.exists() else None
    fd,name=tempfile.mkstemp(prefix='.'+path.name+'.',dir=path.parent)
    try:
        with os.fdopen(fd,'wb') as f:f.write(data);f.flush();os.fsync(f.fileno())
        os.chmod(name,mode)
        if old:os.chown(name,old.st_uid,old.st_gid)
        os.replace(name,path)
    finally:
        if os.path.exists(name):os.unlink(name)
def activate(root,m):
    if os.geteuid()!=0:raise ValueError('--apply requires sudo; do not provide passwords to this script')
    os.umask(0o022)
    if socket.gethostname()!='x162-43-7-155':raise ValueError('this plan is pinned to the inspected wakaba VPS')
    if 'ID=ubuntu' not in Path('/etc/os-release').read_text():raise ValueError('Ubuntu required')
    if not APP.is_dir() or not CONFIG.is_file():raise ValueError('existing server installation required')
    values=read_env(CONFIG.read_text());api_port=int(values.get('INTEGRAL_EMULATOR_API_PORT','8081'))
    storage=Path(values.get('INTEGRAL_EMULATOR_STORAGE_ROOT','/var/lib/integral-server')).resolve()
    if not storage.is_absolute() or len(storage.parts)<3 or not storage.is_dir():raise ValueError('unexpected storage root')
    host=values.get('INTEGRAL_EMULATOR_N64_RUNTIME_MEDIA_RELAY_PUBLIC_HOST','').strip()
    port=int(values.get('INTEGRAL_EMULATOR_N64_RUNTIME_MEDIA_RELAY_PORT','25164'))
    mode=values.get('INTEGRAL_EMULATOR_NETWORK_MODE','tls').strip()
    if not 1<=port<=65535 or mode not in ('tls','plain'):raise ValueError('invalid existing relay configuration')
    ca=values.get('INTEGRAL_EMULATOR_GB_ROOM_GATEWAY_CA_FILE','').strip()
    unit=gateway_unit(m,host,port,mode,ca)
    # Validate the fixed upstream, including hostname/CA, without weakening TLS.
    with socket.create_connection((host,port),timeout=8) as s:
        if mode=='tls':
            context=ssl.create_default_context(cafile=ca or None);context.minimum_version=ssl.TLSVersion.TLSv1_3
            with context.wrap_socket(s,server_hostname=host):pass
    if subprocess.run(['systemctl','is-active','--quiet',GATEWAY]).returncode!=0:
        with socket.create_server(('127.0.0.1',m['gateway_port'])):pass
    before=health(api_port)
    new_caddy=render_caddy(CADDY.read_text(),m['gateway_path'],m['gateway_port'])
    backup=Path('/var/backups/integral-server')/('wakaba-'+m['snapshot'])
    backup.mkdir(parents=True,mode=0o700,exist_ok=False);os.chmod(backup,0o700)
    log=(backup/'activation.log').open('w');os.chmod(backup/'activation.log',0o600)
    def run(args):subprocess.run(args,check=True,stdout=log,stderr=subprocess.STDOUT)
    old_active={s:subprocess.run(['systemctl','is-active','--quiet',s]).returncode==0 for s in SERVICES}
    old_enabled=subprocess.run(['systemctl','is-enabled','--quiet',GATEWAY]).returncode==0
    unit_path=Path('/etc/systemd/system')/GATEWAY;old_unit=unit_path.read_bytes() if unit_path.exists() else None
    shutil.copy2(CONFIG,backup/'server.env');shutil.copy2(CADDY,backup/'Caddyfile')
    if old_unit is not None:(backup/'gateway.service').write_bytes(old_unit)
    candidate=CADDY.parent/('Caddyfile.wakaba-'+m['snapshot']);candidate.write_text(new_caddy);os.chmod(candidate,0o600)
    previous=APP.parent/('app.before-'+m['snapshot']);new_app=APP.parent/('app.next-'+m['snapshot'])
    public_next=PUBLIC.parent/('.pwa-next-'+m['snapshot']);public_old=PUBLIC.parent/('.pwa-before-'+m['snapshot'])
    if any(p.exists() for p in [previous,new_app,public_next,public_old]):raise ValueError('snapshot already attempted')
    touched=False;app_moved=False;public_swapped=False
    try:
        run(['caddy','validate','--config',str(candidate),'--adapter','caddyfile'])
        # Installed catalog/macros/config stay intact; application code is replaced.
        shutil.copytree(APP,new_app,ignore=shutil.ignore_patterns('__pycache__'))
        shutil.rmtree(new_app/'src');shutil.copytree(root/'app/src',new_app/'src')
        if (new_app/'PWAClient').exists():shutil.rmtree(new_app/'PWAClient')
        shutil.copytree(root/'app/PWAClient',new_app/'PWAClient')
        shutil.copy2(root/'app/pyproject.toml',new_app/'pyproject.toml')
        if not (new_app/'config').exists():shutil.copytree(root/'app/config',new_app/'config')
        shutil.copytree(root/'app/LICENSES',new_app/'LICENSES',dirs_exist_ok=True)
        env={**os.environ,'PYTHONDONTWRITEBYTECODE':'1','PYTHONPATH':str(root/'app/src')}
        code='from integral_emulator.pwa import PWA_FILES;import json;print(json.dumps(list(PWA_FILES)))'
        assets=json.loads(subprocess.check_output([sys.executable,'-B','-c',code],env=env,text=True))
        public_next.mkdir(mode=0o755)
        for n in assets:
            dst=public_next/n;dst.parent.mkdir(parents=True,exist_ok=True);shutil.copyfile(root/'app/PWAClient'/n,dst);dst.chmod(0o644)
        (public_next/'source').mkdir();shutil.copyfile(root/'source'/m['source_name'],public_next/'source'/m['source_name'])
        (public_next/'source'/m['source_name']).chmod(0o644)
        (public_next/'source'/(m['source_name']+'.sha256')).write_text(m['source_sha256']+'  '+m['source_name']+'\n')
        if not GW_VENV.exists():run([sys.executable,'-m','venv',str(GW_VENV)])
        wheels=list((root/'wheels').glob('websockets-15.0.1-py3-none-any.whl'))
        if len(wheels)!=1:raise ValueError('expected pinned websockets wheel')
        run([str(GW_VENV/'bin/python'),'-m','pip','install','--no-index','--no-deps',str(wheels[0])])
        required=sum(p.stat().st_size for p in storage.rglob('*') if p.is_file() and not p.is_symlink())
        if shutil.disk_usage(backup).free<required+128*1024*1024:raise ValueError('insufficient backup space')
        print('Preflight OK; stopping API/Relay briefly and backing up persistent storage.',flush=True)
        touched=True;run(['systemctl','stop',GATEWAY] if old_active[GATEWAY] else ['true'])
        run(['systemctl','stop',SERVICES[0],SERVICES[1]])
        with tarfile.open(backup/'storage.tar','w') as archive:archive.add(storage,arcname='storage',recursive=True)
        os.chmod(backup/'storage.tar',0o600)
        APP.rename(previous);app_moved=True;new_app.rename(APP)
        if PUBLIC.exists():PUBLIC.rename(public_old)
        public_next.rename(PUBLIC);public_swapped=True
        write_atomic(CONFIG,set_env(CONFIG.read_text(),'INTEGRAL_EMULATOR_CORRESPONDING_SOURCE_URL',m['source_url']).encode(),0o640)
        write_atomic(unit_path,unit.encode());write_atomic(CADDY,new_caddy.encode())
        run(['systemctl','daemon-reload']);run(['systemctl','enable',GATEWAY])
        run(['systemctl','start',SERVICES[0],SERVICES[1],GATEWAY])
        for attempt in range(20):
            try:
                result=health(api_port)
                if result.get('server_version')!=m['version'] or result.get('corresponding_source_url')!=m['source_url']:raise ValueError('updated health contract mismatch')
                pin=health(m['gateway_port'],m['gateway_path']+'/config')
                if pin!={'relay_host':host,'relay_port':port,'relay_transport':mode,'supported_roles':['host','remote']}:raise ValueError('Gateway relay pin mismatch')
                break
            except (OSError,ValueError):
                if attempt==19:raise
                time.sleep(1)
        run(['systemctl','reload','caddy'])
        # Backup of prior app remains in /opt; private prior PWA moves out of webroot.
        if public_old.exists():shutil.move(str(public_old),str(backup/'pwa.previous'))
        record={'manifest_sha256':sha((root/'DEPLOYMENT_MANIFEST.json').read_bytes()),'snapshot':m['snapshot'],'version':m['version'],'backup':str(backup),'previous_app':str(previous),'before_version':before.get('server_version'),'storage_automatically_restored':False}
        write_atomic(APP.parent/'deployed-snapshot.json',(json.dumps(record,indent=2)+'\n').encode())
        (backup/'result.json').write_text(json.dumps(record,indent=2)+'\n')
        print('Activated server '+m['version']+' + PWA + Gateway. Backup: '+str(backup),flush=True)
    except BaseException:
        if touched:
            subprocess.run(['systemctl','stop',*SERVICES],stdout=log,stderr=subprocess.STDOUT)
            if app_moved:
                if APP.exists():APP.rename(APP.parent/('app.failed-'+m['snapshot']))
                previous.rename(APP)
            if public_swapped:
                failed=PUBLIC.parent/('.pwa-failed-'+m['snapshot']);PUBLIC.rename(failed)
                if public_old.exists():public_old.rename(PUBLIC)
                elif (backup/'pwa.previous').exists():shutil.move(str(backup/'pwa.previous'),str(PUBLIC))
                shutil.rmtree(failed)
            elif public_old.exists() and not PUBLIC.exists():public_old.rename(PUBLIC)
            shutil.copy2(backup/'server.env',CONFIG);shutil.copy2(backup/'Caddyfile',CADDY)
            if not old_enabled:subprocess.run(['systemctl','disable',GATEWAY],stdout=log,stderr=subprocess.STDOUT)
            if old_unit is None:unit_path.unlink(missing_ok=True)
            else:write_atomic(unit_path,old_unit)
            subprocess.run(['systemctl','daemon-reload'],stdout=log,stderr=subprocess.STDOUT)
            for service,active in old_active.items():
                if active:subprocess.run(['systemctl','start',service],stdout=log,stderr=subprocess.STDOUT)
            subprocess.run(['systemctl','reload','caddy'],stdout=log,stderr=subprocess.STDOUT)
        print('Activation failed; prior code/config restored. Persistent data was NOT overwritten. Details: '+str(backup),file=sys.stderr)
        raise
    finally:
        candidate.unlink(missing_ok=True);log.close()
        if new_app.exists():shutil.rmtree(new_app)
        if public_next.exists():shutil.rmtree(public_next)
def main():
    raise SystemExit("Historical combined activation is retired; use the separate Server installer and PWA-owned deployment tool.")
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('--manifest-sha256',required=True);p.add_argument('--apply',action='store_true');a=p.parse_args()
    root=Path(__file__).resolve().parent;m=verify(root,a.manifest_sha256)
    print('Verified deployment '+m['version']+' snapshot '+m['snapshot'],flush=True)
    if not a.apply:return
    if os.geteuid()!=0:raise SystemExit('sudo is required for activation')
    # Immutable, root-owned verified copy avoids deploying user-modified staging files.
    with open('/run/lock/integral-wakaba-deploy.lock','a') as lock,tempfile.TemporaryDirectory(prefix='wakaba-root-') as temp:
        fcntl.flock(lock,fcntl.LOCK_EX);trusted=Path(temp)
        for n in [*m['files'],'DEPLOYMENT_MANIFEST.json']:
            dst=trusted/n;dst.parent.mkdir(parents=True,exist_ok=True);shutil.copyfile(root/n,dst)
        verify(trusted,a.manifest_sha256);activate(trusted,m)
if __name__=='__main__':main()
