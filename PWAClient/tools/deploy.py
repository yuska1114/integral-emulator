#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-or-later
"""Publish standalone static PWA files as their owner; never use sudo."""
import argparse,fcntl,json,os,shutil,tempfile
from pathlib import Path
from release import sha,encoded,safe_file,verify

def write_atomic(path,data):
    fd,tmp=tempfile.mkstemp(prefix='.'+path.name+'.',dir=path.parent)
    try:
        with os.fdopen(fd,'wb') as f:f.write(data);f.flush();os.fsync(f.fileno())
        os.chmod(tmp,0o644);os.replace(tmp,path)
    finally:
        if os.path.exists(tmp):os.unlink(tmp)

def deploy(bundle,digest,target,state_dir,apply=False):
    if os.geteuid()==0:raise ValueError('PWA updates must run without sudo')
    m=verify(bundle,digest)
    if m.get('deployment_channel')=='development' and (target.name!='integral-emulator_pwa_dev' or state_dir.name!='integral-pwa-dev'):raise ValueError('development release must target only the development PWA and state directory')
    if target.is_symlink() or state_dir.is_symlink():raise ValueError('target/state symlink prohibited')
    if not target.is_dir() or target.stat().st_uid!=os.geteuid():raise ValueError('PWA target must belong to this user; complete one-time migration first')
    state_dir.mkdir(parents=True,exist_ok=True,mode=0o700);state_dir.chmod(0o700)
    with (state_dir/'deploy.lock').open('a') as lock:
        fcntl.flock(lock,fcntl.LOCK_EX);state_path=safe_file(state_dir,'current.json');prior=json.loads(state_path.read_text()) if state_path.exists() else {}
        if prior.get('pwa_version')!=m['previous_version'] or prior.get('assets',{})!=m['previous_assets']:raise ValueError('previous PWA state changed')
        for n,h in m['previous_assets'].items():
            file=safe_file(target,n)
            if file.stat().st_uid!=os.geteuid() or sha(file.read_bytes())!=h:raise ValueError('live PWA drift or ownership mismatch: '+n)
        if any(safe_file(target,n).exists() for n in set(m['assets'])-set(m['previous_assets'])):raise ValueError('untracked added asset already exists; import its PWA state first')
        if not apply:return {'verified':True,'applied':False,'pwa_version':m['pwa_version']}
        backups=state_dir/'backups';backups.mkdir(exist_ok=True,mode=0o700);backup=backups/m['snapshot'];backup.mkdir(mode=0o700,exist_ok=False)
        old={};written=[];source=safe_file(target,'source/'+m['source_name']);source.parent.mkdir(mode=0o755,exist_ok=True);checksum=safe_file(target,'source/'+m['source_name']+'.sha256')
        if source.exists() or checksum.exists():raise ValueError('source snapshot already exists')
        try:
            for n in sorted(set(m['assets'])|set(m.get('removed_assets',{}))):
                p=safe_file(target,n);old[p]=p.read_bytes() if p.exists() else None
                if old[p] is not None:
                    dst=backup/n;dst.parent.mkdir(parents=True,exist_ok=True);dst.write_bytes(old[p])
            old[state_path]=state_path.read_bytes() if state_path.exists() else None
            (backup/'state.before.json').write_bytes(old[state_path] or b'{}\n')
            for p,data in [(source,(bundle/'source'/m['source_name']).read_bytes()),(checksum,(m['files']['source/'+m['source_name']]+'  '+m['source_name']+'\n').encode())]:written.append(p);write_atomic(p,data)
            for n in sorted(set(m['assets'])-{'service-worker.js'}):
                p=safe_file(target,n);p.parent.mkdir(parents=True,exist_ok=True,mode=0o755);written.append(p);write_atomic(p,(bundle/'site'/n).read_bytes())
            for n in m.get('removed_assets',{}):
                p=safe_file(target,n);written.append(p);p.unlink()
            p=safe_file(target,'service-worker.js');written.append(p);write_atomic(p,(bundle/'site/service-worker.js').read_bytes())
            if any(sha(safe_file(target,n).read_bytes())!=h for n,h in m['assets'].items()):raise ValueError('installed PWA checksum mismatch')
            if any(safe_file(target,n).exists() for n in m.get('removed_assets',{})):raise ValueError('retired asset still exists')
            result={**m,'manifest_sha256':digest,'target':str(target),'backup':str(backup)}
            written.append(state_path);write_atomic(state_path,encoded(result));(backup/'result.json').write_bytes(encoded(result))
            return {'verified':True,'applied':True,'pwa_version':m['pwa_version'],'pwa_cache':m['pwa_cache'],'backup':str(backup),'removed_assets':sorted(m.get('removed_assets',{}))}
        except BaseException:
            for p in reversed(written):
                if old.get(p) is None:p.unlink(missing_ok=True)
                else:write_atomic(p,old[p])
            raise

if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('--manifest-sha256',required=True);p.add_argument('--bundle',type=Path,default=Path(__file__).resolve().parent);p.add_argument('--target',type=Path,default=Path.home()/'hp/integral_emulator_pwa');p.add_argument('--state-dir',type=Path,default=Path.home()/'integral-pwa');p.add_argument('--apply',action='store_true');a=p.parse_args();print(json.dumps(deploy(a.bundle.resolve(),a.manifest_sha256,a.target,a.state_dir,a.apply),indent=2))
