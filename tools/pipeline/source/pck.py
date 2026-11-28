"""Read the Godot pack directory shared by extraction and the port inventory."""
import struct


class Pck:
    def __init__(self, path):
        self.f = open(path, 'rb')

        def integer(fmt):
            return struct.unpack(fmt, self.f.read(struct.calcsize(fmt)))[0]

        if self.f.read(4) != b'GDPC':
            raise ValueError(f'not a Godot PCK: {path}')
        version = integer('<I')
        self.f.read(12)  # engine version
        flags = integer('<I')
        base = integer('<Q')
        directory = integer('<Q') if version == 3 else 0
        self.f.read(64)  # reserved
        if directory:
            self.f.seek(directory)

        self.entries = {}
        self.digests = {}
        for _ in range(integer('<I')):
            name = self.f.read(integer('<I')).rstrip(b'\0').decode().removeprefix('res://')
            offset = integer('<Q')
            size = integer('<Q')
            self.digests[name] = self.f.read(16).hex()
            self.f.read(4)  # entry flags
            self.entries[name] = (offset + (base if flags & 2 else 0), size)

    def read(self, path):
        offset, size = self.entries[path]
        self.f.seek(offset)
        return self.f.read(size)

    def paths(self, predicate):
        return sorted(p for p in self.entries if predicate(p))
