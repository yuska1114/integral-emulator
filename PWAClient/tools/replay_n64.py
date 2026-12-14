#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
"""Isolated checkpoint replay. Loopback only; no API proxy, authentication or SAV upload."""
from http.server import ThreadingHTTPServer,BaseHTTPRequestHandler
from pathlib import Path
import argparse,json,mimetypes
PWA=Path(__file__).resolve().parents[1]
class Handler(BaseHTTPRequestHandler):
 def do_GET(self):
  path=self.path.split('?',1)[0]
  if path in ('/','/replay.js'):p=PWA/'tools'/('replay_n64.html' if path=='/' else 'replay_n64.mjs')
  elif path.startswith('/pwa/'):
   name=path[5:]
   if name not in json.loads((PWA/'public-assets.json').read_text()):self.send_error(404);return
   p=PWA/name
  else:self.send_error(404);return
  data=p.read_bytes();self.send_response(200);self.send_header('Content-Type',mimetypes.guess_type(p)[0] or 'application/octet-stream');self.send_header('Content-Length',str(len(data)));self.send_header('Cache-Control','no-store');self.end_headers();self.wfile.write(data)
 def log_message(self,*args):pass
if __name__=='__main__':
 a=argparse.ArgumentParser(description=__doc__);a.add_argument('--port',type=int,default=8091);opts=a.parse_args();server=ThreadingHTTPServer(('127.0.0.1',opts.port),Handler);print(f'REPLAY_READY http://127.0.0.1:{server.server_port}/',flush=True)
 try:server.serve_forever()
 except KeyboardInterrupt:pass
 finally:server.server_close()
