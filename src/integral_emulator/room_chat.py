# SPDX-FileCopyrightText: 2026 yuska (GitHub: @yuska1114)
# SPDX-License-Identifier: AGPL-3.0-or-later
"""Process-local ROOM messages; SQLite stores only the invalidation generation."""

from collections import deque
from threading import RLock


class RoomChatBuffers:
    def __init__(self):
        self.lock = RLock()
        self._buffers = {}

    def discard(self, server_id, room_number):
        with self.lock:
            self._buffers.pop((server_id, room_number), None)

    def append(self, server_id, room_number, generation, message):
        with self.lock:
            key = (server_id, room_number)
            current = self._buffers.get(key)
            if current is None or current[0] != generation:
                current = (generation, deque(maxlen=32))
                self._buffers[key] = current
            current[1].append(dict(message))

    def messages(self, server_id, room_number, generation):
        with self.lock:
            current = self._buffers.get((server_id, room_number))
            if current is None:
                return []
            if current[0] != generation:
                return []
            return [dict(message) for message in current[1]]

    def prune(self, server_id, generations):
        with self.lock:
            for (server, number), (generation, _) in list(self._buffers.items()):
                if server == server_id and generations.get(number) != generation:
                    self.discard(server, number)
