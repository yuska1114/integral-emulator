# SPDX-License-Identifier: AGPL-3.0-or-later
"""Role-validated WebSocket adapter to one configured, authenticated GB media relay.

No access to API tokens, SQLite, ROMs or SAVs. Existing relay consumes tickets.
Install the optional room-gateway extra; run with --help for standalone usage.
"""
from __future__ import annotations

import argparse
import asyncio
from collections import Counter
from dataclasses import dataclass
from http import HTTPStatus
import ipaddress
import json
import math
import re
import ssl
import time
from urllib.parse import urlsplit

from .gb_runtime_fixed_host_protocol import GB_RUNTIME_FIXED_HOST_MEDIA_SCOPE
from .n64_runtime_media_relay import MediaFrameFilter, TokenBucket


@dataclass(frozen=True)
class GatewayConfig:
    relay_host: str
    relay_port: int
    relay_transport: str
    origins: tuple[str, ...]
    path: str = "/gb-room-relay"
    ca_file: str | None = None
    max_connections: int = 64
    max_per_ip: int = 8
    handshake_timeout: float = 10
    idle_timeout: float = 20
    write_timeout: float = 5

    def __post_init__(self):
        if not self.relay_host or not 1 <= self.relay_port <= 65535:
            raise ValueError("invalid fixed relay target")
        if self.relay_transport not in {"tls", "plain"}:
            raise ValueError("relay transport must be tls or plain")
        if self.relay_transport == "plain" and self.ca_file:
            raise ValueError("plain relay does not accept CA configuration")
        if not self.origins or any(not self.valid_origin(o) for o in self.origins):
            raise ValueError("explicit http(s) origins required; no wildcard or null")
        if not re.fullmatch(r"/[a-zA-Z0-9/_-]+", self.path):
            raise ValueError("invalid gateway path")
        if min(self.max_connections, self.max_per_ip, self.handshake_timeout,
               self.idle_timeout, self.write_timeout) <= 0:
            raise ValueError("limits must be positive")
        if not all(math.isfinite(value) for value in (
            self.handshake_timeout, self.idle_timeout, self.write_timeout
        )):
            raise ValueError("timeouts must be finite")

    @staticmethod
    def valid_origin(origin):
        u = urlsplit(origin)
        return u.scheme in {"http", "https"} and bool(u.hostname) and not (
            u.username or u.password or u.path or u.query or u.fragment or "*" in origin)

    def tls_context(self):
        if self.relay_transport == "plain":
            return None
        context = ssl.create_default_context(cafile=self.ca_file)
        context.minimum_version = ssl.TLSVersion.TLSv1_3
        return context


def validate_handshake(data: bytes) -> str:
    if not isinstance(data, bytes) or len(data) > 1024:
        raise ValueError("binary GB handshake required")
    match = re.fullmatch(rb"N64RUNTIME1 [A-Za-z0-9_-]{1,128} (host|remote) " +
                        GB_RUNTIME_FIXED_HOST_MEDIA_SCOPE.encode() +
                        rb" [A-Za-z0-9_-]{24,256}\n", data)
    if not match:
        raise ValueError("invalid GB role handshake")
    return match.group(1).decode("ascii")


class GBRoomGateway:
    def __init__(self, config: GatewayConfig):
        self.config = config
        self.context = config.tls_context()  # fail at startup on invalid CA
        self.connections = Counter()

    async def process_request(self, connection, request):
        # Never include URLs/tickets in custom logs or error messages.
        if request.path == self.config.path + "/config":
            origin = request.headers.get("Origin")
            if origin is not None and origin not in self.config.origins:
                return connection.respond(HTTPStatus.FORBIDDEN, "Origin rejected\n")
            response = connection.respond(HTTPStatus.OK, json.dumps({
                "relay_host": self.config.relay_host, "relay_port": self.config.relay_port,
                "relay_transport": self.config.relay_transport,
                "supported_roles": ["host", "remote"],
            }))
            response.headers["Content-Type"] = "application/json"
            response.headers["Cache-Control"] = "no-store"
            return response
        if request.path != self.config.path:
            return connection.respond(HTTPStatus.NOT_FOUND, "Unknown endpoint\n")
        if request.headers.get("Origin") not in self.config.origins:
            return connection.respond(HTTPStatus.FORBIDDEN, "Origin rejected\n")
        ip = connection.remote_address[0]
        if sum(self.connections.values()) >= self.config.max_connections or self.connections[ip] >= self.config.max_per_ip:
            return connection.respond(HTTPStatus.SERVICE_UNAVAILABLE, "Connection limit\n")
        return None

    async def handle(self, websocket):
        from websockets.exceptions import ConnectionClosed
        ip = websocket.remote_address[0]
        # Recheck after upgrade to avoid simultaneous-handshake admission races.
        if sum(self.connections.values()) >= self.config.max_connections or self.connections[ip] >= self.config.max_per_ip:
            await websocket.close(1013, "connection limit")
            return
        self.connections[ip] += 1
        writer = None
        tasks = []
        try:
            message_budget = TokenBucket(256, 512)

            async def receive():
                data = await websocket.recv()
                if not message_budget.take(1, time.monotonic()):
                    raise ValueError("WebSocket message rate exceeded")
                return data

            pending = bytearray()
            async with asyncio.timeout(self.config.handshake_timeout):
                while b"\n" not in pending:
                    piece = await receive()
                    if not isinstance(piece, bytes):
                        raise ValueError("binary GB handshake required")
                    pending.extend(piece)
                    if b"\n" not in pending and len(pending) > 1024:
                        raise ValueError("handshake limit exceeded")
            end = pending.index(b"\n") + 1
            hello, tail = bytes(pending[:end]), bytes(pending[end:])
            role = validate_handshake(hello)
            kwargs = {"ssl": self.context, "limit": 65536}
            if self.context is not None:
                kwargs["server_hostname"] = self.config.relay_host
                kwargs["ssl_handshake_timeout"] = self.config.handshake_timeout
            reader, writer = await asyncio.wait_for(asyncio.open_connection(
                self.config.relay_host, self.config.relay_port, **kwargs), self.config.handshake_timeout)
            writer.transport.set_write_buffer_limits(high=65536, low=16384)
            writer.write(hello)
            await asyncio.wait_for(writer.drain(), self.config.write_timeout)
            # Relay, not Gateway, authenticates and atomically consumes the ticket.
            authenticated = await asyncio.wait_for(reader.readline(), self.config.handshake_timeout)
            expected = b"N64RUNTIME1 AUTHENTICATED " + hello.split()[1] + b" " + role.encode() + b"\n"
            if authenticated != expected:
                raise ValueError("relay authentication failed")
            await asyncio.wait_for(websocket.send(authenticated), self.config.write_timeout)
            validator = MediaFrameFilter(role, GB_RUNTIME_FIXED_HOST_MEDIA_SCOPE)
            # WebSocket message boundaries have no meaning in the TCP protocol.
            for frame in validator.feed(tail):
                writer.write(frame)
                await asyncio.wait_for(writer.drain(), self.config.write_timeout)

            async def upstream():
                while True:
                    data = await asyncio.wait_for(receive(), self.config.idle_timeout)
                    if not isinstance(data, bytes) or len(data) > 65536:
                        raise ValueError("binary messages only")
                    for frame in validator.feed(data):
                        writer.write(frame)
                        await asyncio.wait_for(writer.drain(), self.config.write_timeout)

            async def downstream():
                budget = TokenBucket(8 * 1024 * 1024, 16 * 1024 * 1024)
                while True:
                    data = await asyncio.wait_for(reader.read(65536), self.config.idle_timeout)
                    if not data:
                        return
                    if not budget.take(len(data), time.monotonic()):
                        raise ValueError("downstream byte rate exceeded")
                    await asyncio.wait_for(websocket.send(data), self.config.write_timeout)

            tasks = [asyncio.create_task(upstream()), asyncio.create_task(downstream())]
            done, _ = await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
            for task in done:
                task.result()
        except ConnectionClosed:
            pass
        except (ValueError, OSError, TimeoutError, asyncio.IncompleteReadError):
            await websocket.close(1008, "relay connection rejected or interrupted")
        finally:
            for task in tasks:
                task.cancel()
            await asyncio.gather(*tasks, return_exceptions=True)
            if writer is not None:
                writer.close()
                try:
                    await asyncio.wait_for(writer.wait_closed(), self.config.write_timeout)
                except (OSError, TimeoutError):
                    pass
            self.connections[ip] -= 1
            if not self.connections[ip]:
                del self.connections[ip]

    def serve(self, host, port, *, ssl_context=None):
        from websockets.asyncio.server import serve
        if ssl_context is None and not (host == "localhost" or ipaddress.ip_address(host).is_loopback):
            raise ValueError("non-loopback WebSocket listeners require TLS")
        tls_timeouts = {"ssl_handshake_timeout": 10, "ssl_shutdown_timeout": 3} if ssl_context else {}
        return serve(self.handle, host, port, ssl=ssl_context, origins=list(self.config.origins),
                     process_request=self.process_request, compression=None, max_size=65536,
                     max_queue=4, write_limit=65536, open_timeout=10, close_timeout=3,
                     ping_interval=10, ping_timeout=10, server_header=None, **tls_timeouts)


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--listen", default="127.0.0.1")
    p.add_argument("--port", type=int, default=25165)
    p.add_argument("--relay-host", required=True)
    p.add_argument("--relay-port", type=int, default=25164)
    p.add_argument("--relay-transport", choices=["tls", "plain"], default="tls")
    p.add_argument("--origin", action="append", required=True)
    p.add_argument("--path", default="/gb-room-relay")
    p.add_argument("--ca-file")
    p.add_argument("--cert-file")
    p.add_argument("--key-file")
    p.add_argument("--max-connections", type=int, default=64)
    p.add_argument("--max-per-ip", type=int, default=8)
    p.add_argument("--idle-timeout", type=float, default=20)
    p.add_argument("--write-timeout", type=float, default=5)
    args = p.parse_args()
    config = GatewayConfig(args.relay_host, args.relay_port, args.relay_transport,
                           tuple(args.origin), path=args.path, ca_file=args.ca_file,
                           max_connections=args.max_connections, max_per_ip=args.max_per_ip,
                           idle_timeout=args.idle_timeout, write_timeout=args.write_timeout)
    if bool(args.cert_file) != bool(args.key_file):
        p.error("both --cert-file and --key-file are required")
    tls = None
    if args.cert_file:
        tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        tls.minimum_version = ssl.TLSVersion.TLSv1_2
        tls.load_cert_chain(args.cert_file, args.key_file)
    async def run():
        async with GBRoomGateway(config).serve(args.listen, args.port, ssl_context=tls):
            print("GB ROOM WebSocket Gateway ready", flush=True)
            await asyncio.Future()
    asyncio.run(run())


if __name__ == "__main__":
    main()
