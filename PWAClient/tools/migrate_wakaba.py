#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-or-later
"""One-time PWA ownership/routing migration, not an application deployment."""
import argparse,fcntl,hashlib,http.client,json,os,pwd,re,shutil,socket,subprocess,tempfile
from pathlib import Path

PUBLIC=Path('/home/yuska/hp/integral_emulator_pwa')
STATE=Path('/home/yuska/integral-pwa')
LEGACY=Path('/opt/integral-server/app/PWAClient')
CADDY=Path('/etc/caddy/Caddyfile')
BACKUPS=Path('/var/backups/integral-server')
SERVER_SOURCES=Path('/opt/integral-server/app/src')
SERVICES=('integral-server.service','integral-server-media-relay.service','integral-gb-room-gateway.service')
def sha(data):return hashlib.sha256(data).hexdigest()
def render_caddy(text):
    if '# BEGIN retired-integral-pwa' in text:raise ValueError('PWA routing already migrated')
    pattern=r'(?m)^kanachan\.mydns\.jp[ \t]*\{[ \t]*$'
    if len(re.findall(pattern,text))!=1:raise ValueError('expected one canonical host')
    block='\n# BEGIN retired-integral-pwa\n'
    for path in ('/WAKABA/pwa','/WAKABA/pwa/*','/wakaba/pwa','/wakaba/pwa/*'):
        block+=f'handle {path} {{\n    respond "Not found" 404\n}}\n'
    block+='# END retired-integral-pwa\n'
    return re.sub(pattern,lambda m:m[0]+block,text,count=1)
def services():return subprocess.check_output(['systemctl','show',*SERVICES,'-p','Id','-p','ActiveState','-p','MainPID','-p','NRestarts','-p','ActiveEnterTimestampMonotonic'],text=True)
def health():
    c=http.client.HTTPConnection('127.0.0.1',8081,timeout=5)
    try:
        c.request('GET','/health');r=c.getresponse();data=json.loads(r.read())
        if r.status!=200:raise ValueError('Server health failed')
        return {k:data[k] for k in ('server_version','corresponding_source_url')}
    finally:c.close()
def write(path,data,mode=0o644,uid=0,gid=0):
    fd,name=tempfile.mkstemp(prefix='.'+path.name+'.',dir=path.parent)
    try:
        with os.fdopen(fd,'wb') as f:f.write(data);f.flush();os.fsync(f.fileno())
        os.chmod(name,mode);os.chown(name,uid,gid);os.replace(name,path)
    finally:
        if os.path.exists(name):os.unlink(name)
def verify(root,digest):
    raw=(root/'MIGRATION.json').read_bytes()
    if sha(raw)!=digest:raise ValueError('migration plan checksum mismatch')
    plan=json.loads(raw)
    if plan['schema']!='integral-pwa-separation-v1' or plan['user']!='yuska' or not re.fullmatch(r'\d{8}T\d{6}Z',plan['snapshot']):raise ValueError('unexpected migration target')
    if set(plan['files'])!={'migrate_wakaba.py','seed.json'}:raise ValueError('unexpected migration files')
    for name,h in plan['files'].items():
        p=root/name
        if p.is_symlink() or sha(p.read_bytes())!=h:raise ValueError('migration payload mismatch')
    seed=json.loads((root/'seed.json').read_text())
    for name,h in seed['assets'].items():
        if name.startswith('/') or '..' in Path(name).parts or '\\' in name:raise ValueError('unsafe asset name')
        p=PUBLIC/name
        if p.is_symlink() or not p.is_file() or sha(p.read_bytes())!=h:raise ValueError('public PWA changed: '+name)
    return plan,seed
def migrate(root,plan,seed):
    if os.geteuid()!=0 or socket.gethostname()!='x162-43-7-155':raise ValueError('requires initial sudo on wakaba')
    if STATE.exists():raise ValueError('PWA user state already exists')
    account=pwd.getpwnam('yuska')
    old_caddy=CADDY.read_bytes()
    if sha(old_caddy)!=plan['caddy_sha256']:raise ValueError('Caddy configuration changed')
    if PUBLIC.is_symlink() or not LEGACY.is_dir() or LEGACY.is_symlink():raise ValueError('unexpected legacy/public directory')
    paths=[PUBLIC,*PUBLIC.rglob('*')]
    if any(p.is_symlink() for p in paths):raise ValueError('symlinks in public PWA directory')
    ownership={p:(p.stat().st_uid,p.stat().st_gid,p.stat().st_mode&0o777) for p in paths}
    before=services();before_health=health()
    source_hashes={str(p):sha(p.read_bytes()) for p in SERVER_SOURCES.rglob('*.py')}
    candidate=CADDY.parent/('Caddyfile.pwa-separate-'+plan['snapshot']);candidate.write_text(render_caddy(old_caddy.decode()));candidate.chmod(0o644)
    subprocess.run(['caddy','validate','--config',str(candidate),'--adapter','caddyfile'],check=True)
    backup=BACKUPS/('pwa-separation-'+plan['snapshot']);backup.mkdir(parents=True,mode=0o700,exist_ok=False);backup.chmod(0o700)
    (backup/'Caddyfile').write_bytes(old_caddy);(backup/'ownership.json').write_text(json.dumps({str(p):list(v) for p,v in ownership.items()},indent=2))
    moved=False;changed=False
    try:
        LEGACY.rename(backup/'legacy-PWAClient');moved=True
        STATE.mkdir(mode=0o700);os.chown(STATE,account.pw_uid,account.pw_gid)
        for p in paths:os.chown(p,account.pw_uid,account.pw_gid);os.chmod(p,0o755 if p.is_dir() else 0o644)
        seed={**seed,'target':str(PUBLIC),'schema':'integral-pwa-state-import-v1'}
        write(STATE/'current.json',(json.dumps(seed,indent=2)+'\n').encode(),0o600,account.pw_uid,account.pw_gid)
        write(CADDY,candidate.read_bytes());changed=True;subprocess.run(['systemctl','reload','caddy'],check=True)
        if services()!=before or health()!=before_health:raise ValueError('Server/Relay/Gateway state changed')
        if any(sha(Path(p).read_bytes())!=h for p,h in source_hashes.items()):raise ValueError('Server source changed')
        if any(sha((PUBLIC/n).read_bytes())!=h for n,h in seed['assets'].items()):raise ValueError('PWA content changed during ownership migration')
        result={'migrated':True,'snapshot':plan['snapshot'],'public_owner':'yuska','state_dir':str(STATE),'server_code_unchanged':True,'services_unchanged':True,'old_url_redirect':False,'backup':str(backup)}
        write(STATE/'migration.json',(json.dumps(result,indent=2)+'\n').encode(),0o600,account.pw_uid,account.pw_gid)
        (backup/'result.json').write_text(json.dumps(result,indent=2)+'\n');print(json.dumps(result,indent=2))
    except BaseException:
        if changed:write(CADDY,old_caddy);subprocess.run(['systemctl','reload','caddy'],check=True)
        if moved:(backup/'legacy-PWAClient').rename(LEGACY)
        for p,(uid,gid,mode) in ownership.items():os.chown(p,uid,gid);os.chmod(p,mode)
        if STATE.exists():shutil.rmtree(STATE)
        raise
    finally:candidate.unlink(missing_ok=True)
if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('--plan-sha256',required=True);p.add_argument('--apply',action='store_true');a=p.parse_args();root=Path(__file__).resolve().parent;plan,seed=verify(root,a.plan_sha256)
    print('Verified one-time PWA separation plan',flush=True)
    if a.apply:
        if os.geteuid()!=0:raise SystemExit('initial ownership/Caddy change requires sudo')
        with open('/run/lock/integral-pwa-migration.lock','a') as lock,tempfile.TemporaryDirectory(prefix='pwa-migration-root-') as tmp:
            fcntl.flock(lock,fcntl.LOCK_EX);trusted=Path(tmp)
            for name in ['MIGRATION.json',*plan['files']]:shutil.copyfile(root/name,trusted/name)
            plan,seed=verify(trusted,a.plan_sha256);migrate(trusted,plan,seed)
