#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
"""Register independently linked Asyncify comparisons while preserving base E binaries."""
from pathlib import Path
import hashlib,json
PWA=Path(__file__).resolve().parents[2];base=PWA/'runtime/n64';sha=lambda p:hashlib.sha256(p.read_bytes()).hexdigest()
profiles=json.loads((PWA/'tools/n64/memory-profiles.json').read_text());root=json.loads((base/'provenance.json').read_text())
# Descriptive metadata for the already-confirmed E link setting; no E binary changes.
e_path=base/'memory-E/provenance.json';e=json.loads(e_path.read_text());e['build']['ASYNCIFY_STACK_SIZE']=8192;e_path.write_text(json.dumps(e,indent=2)+'\n')
for entry in root['memoryProfiles']['variants']:
 if entry['id']=='E':entry['provenance_sha256']=sha(e_path)
entries=[entry for entry in root['memoryProfiles']['variants'] if not entry['id'].startswith('E-AS')]
for profile in profiles:
 if not profile['id'].startswith('E-AS'):continue
 directory=base/profile['base'];m=json.loads((directory/'provenance.json').read_text())
 if m['memoryProfile']!=profile or m['build']['ASYNCIFY_STACK_SIZE']!=profile['asyncifyStackSize']:raise ValueError('Asyncify profile identity mismatch')
 for name,h in m['files'].items():
  if sha(directory/name)!=h:raise ValueError('Asyncify runtime hash mismatch')
 entries.append(dict(profile,files=m['files'],provenance_sha256=sha(directory/'provenance.json')))
root['memoryProfiles']['variants']=entries;(base/'provenance.json').write_text(json.dumps(root,indent=2)+'\n');print('Registered E-AS32/E-AS128/E-AS512; E remains 8192 bytes.')
