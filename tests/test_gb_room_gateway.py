# SPDX-License-Identifier: AGPL-3.0-or-later
import asyncio
import unittest
from integral_emulator.gb_room_gateway import GatewayConfig, GBRoomGateway, validate_handshake
from integral_emulator.gb_runtime_fixed_host_protocol import GB_RUNTIME_FIXED_HOST_MEDIA_SCOPE as SCOPE
try:
    from websockets.asyncio.client import connect
    from websockets.exceptions import InvalidStatus, ConnectionClosed
except ImportError:
    connect = None

HELLO = f'N64RUNTIME1 session remote {SCOPE} '+('x'*32)+'\n'

class GatewayConfigTests(unittest.TestCase):
    def test_fail_closed_configuration_and_handshake(self):
        for origin in ('*', 'null', 'https://example.org/path', 'https://a@b', ''):
            with self.assertRaises(ValueError):
                GatewayConfig('localhost',25164,'tls',(origin,))
        for bad in (HELLO.replace('remote','admin').encode(), HELLO, (HELLO+'extra').encode(), HELLO.replace(SCOPE,'n64-runtime-media-v1').encode()):
            with self.assertRaises(ValueError): validate_handshake(bad)
        validate_handshake(HELLO.encode())
        self.assertEqual(validate_handshake(HELLO.replace('remote','host').encode()),'host')
        with self.assertRaises(ValueError): GatewayConfig('localhost',25164,'plain',('https://example.org',),ca_file='ca.pem')

@unittest.skipUnless(connect, 'install optional room-gateway extra')
class GatewayTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.received=[]
        async def upstream(reader,writer):
            try:
                hello=await reader.readline();self.received.append(hello)
                role=hello.split()[2]
                writer.write(b'N64RUNTIME1 AUTHENTICATED session '+role+b'\nN64RUNTIME1 PAIRED session\n');await writer.drain()
                data=await reader.readexactly(32);self.received.append(data)
                writer.write(data);await writer.drain()
                await reader.read()
            except (asyncio.IncompleteReadError,ConnectionError): pass
            finally: writer.close();await writer.wait_closed()
        self.upstream=await asyncio.start_server(upstream,'127.0.0.1',0)
        port=self.upstream.sockets[0].getsockname()[1]
        self.gateway=GBRoomGateway(GatewayConfig('127.0.0.1',port,'plain',('http://localhost',),handshake_timeout=.3,idle_timeout=.5))
        self.server=await self.gateway.serve('127.0.0.1',0)
        self.url=f'ws://127.0.0.1:{self.server.sockets[0].getsockname()[1]}/gb-room-relay'
    async def asyncTearDown(self):
        self.server.close();await self.server.wait_closed();self.upstream.close();await self.upstream.wait_closed()
    async def test_origin_and_target_query_are_rejected_before_upstream(self):
        for origin in (None,'null','https://attacker.example'):
            with self.assertRaises(InvalidStatus):
                async with connect(self.url,origin=origin): pass
        with self.assertRaises(InvalidStatus):
            async with connect(self.url+'?target=127.0.0.1:22',origin='http://localhost'): pass
        self.assertEqual(self.received,[])
    async def test_remote_frames_stream_and_back_to_ws_without_rewriting(self):
        import struct
        data=struct.pack('!4sBBHIIQQ',b'N64R',2,5,0,1,16,16,123)
        async with connect(self.url,origin='http://localhost') as ws:
            await ws.send(HELLO.encode()[:7]);await ws.send(HELLO.encode()[7:]);first=await ws.recv();self.assertIn(b'AUTHENTICATED',first)
            pending=b''
            while b'PAIRED' not in first+pending:pending+=await ws.recv()
            await ws.send(data[:7]);await ws.send(data[7:]);self.assertEqual(await ws.recv(),data)
        self.assertEqual(self.received,[HELLO.encode(),data])
    async def test_bad_direction_text_and_idle_are_closed(self):
        async with connect(self.url,origin='http://localhost') as ws:
            await ws.send(HELLO)
            with self.assertRaises(ConnectionClosed):await ws.recv()
        self.assertEqual(self.received,[])
        async with connect(self.url,origin='http://localhost') as ws:
            with self.assertRaises(ConnectionClosed):await ws.recv()
        async with connect(self.url,origin='http://localhost') as ws:
            with self.assertRaises(ConnectionClosed):
                for _ in range(550):await ws.send(b'')
                await ws.recv()
    async def test_host_role_preserves_frames_and_rejects_remote_direction(self):
        import struct
        config=struct.pack('!4sBBHIIHHHH',b'N64R',2,2,0,1,16,160,144,4,4)+b'\x67\x42\x00\x1e\x68\x00\x00\x00'
        async with connect(self.url,origin='http://localhost') as ws:
            await ws.send(HELLO.replace('remote','host').encode());data=await ws.recv()
            while b'PAIRED' not in data:data+=await ws.recv()
            self.assertIn(b'AUTHENTICATED session host',data)
            await ws.send(config[:9]);await ws.send(config[9:]);self.assertEqual(await ws.recv(),config)
            await ws.send(struct.pack('!4sBBHIIQQ',b'N64R',2,5,0,2,16,16,123))
            with self.assertRaises(ConnectionClosed):await ws.recv()
    async def test_non_loopback_plain_listener_is_forbidden(self):
        with self.assertRaises(ValueError):self.gateway.serve('0.0.0.0',0)
    async def test_slow_browser_send_times_out_with_bounded_read_ahead(self):
        async def producer(reader,writer):
            try:
                await reader.readline();writer.write(b'N64RUNTIME1 AUTHENTICATED session remote\n');await writer.drain()
                writer.write(b'x'*(4*65536));await writer.drain();await reader.read()
            except ConnectionError:pass
            finally:
                writer.close()
                try:await writer.wait_closed()
                except ConnectionError:pass
        producer_server=await asyncio.start_server(producer,'127.0.0.1',0)
        class SlowBrowser:
            remote_address=('127.0.0.1',12345)
            def __init__(self):self.first=True;self.sent=0;self.bytes=0;self.close_code=None
            async def recv(self):
                if self.first:self.first=False;return HELLO.encode()
                await asyncio.Future()
            async def send(self,data):
                self.sent+=1;self.bytes+=len(data)
                if self.sent>1:await asyncio.Future()
            async def close(self,code,reason):self.close_code=code
        try:
            config=GatewayConfig('127.0.0.1',producer_server.sockets[0].getsockname()[1],'plain',('http://localhost',),write_timeout=.03)
            ws=SlowBrowser();await asyncio.wait_for(GBRoomGateway(config).handle(ws),1)
            self.assertEqual(ws.close_code,1008);self.assertEqual(ws.sent,2);self.assertLessEqual(ws.bytes,65536+1024)
        finally:producer_server.close();await producer_server.wait_closed()
    async def test_unauthenticated_connection_limit_and_oversized_message(self):
        from dataclasses import replace
        self.gateway.config=replace(self.gateway.config,max_per_ip=1)
        async with connect(self.url,origin='http://localhost') as first:
            with self.assertRaises(InvalidStatus):
                async with connect(self.url,origin='http://localhost'):pass
            await first.send(b'x'*65537)
            with self.assertRaises(ConnectionClosed):await first.recv()
        self.assertEqual(self.received,[])
    async def test_untrusted_tls_and_wrong_hostname_do_not_fall_back_to_plain(self):
        import tempfile,ssl,subprocess
        from pathlib import Path
        with tempfile.TemporaryDirectory() as temp:
            cert=Path(temp)/'cert.pem';key=Path(temp)/'key.pem'
            subprocess.run(['openssl','req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=localhost','-addext','subjectAltName=DNS:localhost','-keyout',str(key),'-out',str(cert)],check=True,capture_output=True)
            tls=ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER);tls.minimum_version=ssl.TLSVersion.TLSv1_3;tls.load_cert_chain(cert,key)
            reached=[]
            async def accept(reader,writer):
                try:
                    reached.append(await reader.readline());writer.write(b'N64RUNTIME1 AUTHENTICATED session remote\n');await writer.drain();await reader.read()
                finally:writer.close();await writer.wait_closed()
            upstream=await asyncio.start_server(accept,'127.0.0.1',0,ssl=tls)
            try:
                for host,ca,allowed in [('localhost',None,False),('127.0.0.1',str(cert),False),('localhost',str(cert),True)]:
                    gateway=GBRoomGateway(GatewayConfig(host,upstream.sockets[0].getsockname()[1],'tls',('http://localhost',),ca_file=ca))
                    async with gateway.serve('127.0.0.1',0,ssl_context=tls if allowed else None) as server:
                        base='wss://localhost' if allowed else 'ws://127.0.0.1'
                        url=f'{base}:{server.sockets[0].getsockname()[1]}/gb-room-relay'
                        options={'ssl':ssl.create_default_context(cafile=str(cert))} if allowed else {}
                        async with connect(url,origin='http://localhost',**options) as ws:
                            await ws.send(HELLO.encode())
                            if allowed:self.assertIn(b'AUTHENTICATED',await ws.recv())
                            else:
                                with self.assertRaises(ConnectionClosed):await ws.recv()
                self.assertEqual(reached,[HELLO.encode()])
            finally:upstream.close();await upstream.wait_closed()
