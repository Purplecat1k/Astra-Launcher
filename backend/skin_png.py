"""Strict and bounded skin import. Keeps palette transparency and drops private metadata."""
import base64
import binascii
import struct
import zlib

MAX_BYTES = 1024 * 1024
SIGNATURE = b"\x89PNG\r\n\x1a\n"
BAD_PNG = "Пошкоджений PNG. Вибери інший файл."


def decode_upload(value: str) -> bytes:
    if not isinstance(value, str) or len(value) > MAX_BYTES * 4 // 3 + 128:
        raise ValueError("PNG має бути до 1 МБ.")
    try:
        return base64.b64decode(value.split(",", 1)[-1], validate=True)
    except (binascii.Error, ValueError) as exc:
        raise ValueError(BAD_PNG) from exc


def parse_png_dimensions(raw: bytes) -> tuple[int, int]:
    if not raw.startswith(SIGNATURE) or len(raw) < 33 or raw[8:16] != b"\x00\x00\x00\rIHDR":
        raise ValueError("Вибери коректне PNG-зображення.")
    return struct.unpack_from(">II", raw, 16)


def _check_rows(body, w, h, bits, interlaced):
    passes = [(0, 0, 1, 1)] if not interlaced else [
        (0, 0, 8, 8), (4, 0, 8, 8), (0, 4, 4, 8), (2, 0, 4, 4),
        (0, 2, 2, 4), (1, 0, 2, 2), (0, 1, 1, 2),
    ]
    sizes = []
    for x, y, dx, dy in passes:
        width = len(range(x, w, dx))
        sizes.extend([1 + (width * bits + 7) // 8] * len(range(y, h, dy)))
    stream = zlib.decompressobj()
    try:
        rows = stream.decompress(body, sum(sizes) + 1)
    except zlib.error as exc:
        raise ValueError(BAD_PNG) from exc
    if not stream.eof or stream.unused_data or len(rows) != sum(sizes):
        raise ValueError(BAD_PNG)
    pos = 0
    for size in sizes:
        if rows[pos] > 4:
            raise ValueError(BAD_PNG)
        pos += size


def strip_png_ancillary(raw: bytes) -> bytes:
    if len(raw) > MAX_BYTES:
        raise ValueError("PNG має бути до 1 МБ.")
    w, h = parse_png_dimensions(raw)
    if (w, h) not in {(64, 64), (64, 32)}:
        raise ValueError(f"Скін повинен мати розмір 64×64 або 64×32 (зараз {w}×{h}).")
    depth, color, comp, filt, interlace = raw[24:29]
    valid = {0: (1, 2, 4, 8, 16), 2: (8, 16), 3: (1, 2, 4, 8), 4: (8, 16), 6: (8, 16)}
    if depth not in valid.get(color, ()) or comp or filt or interlace > 1:
        raise ValueError(BAD_PNG)
    bits = depth * {0: 1, 2: 3, 3: 1, 4: 2, 6: 4}[color]
    pos = 8
    out = bytearray(SIGNATURE)
    body = bytearray()
    palette = 0
    transparency = False
    started = ended = False
    while pos + 12 <= len(raw):
        length, tag = struct.unpack_from(">I4s", raw, pos)
        end = pos + length + 12
        if end > len(raw) or zlib.crc32(raw[pos + 4:end - 4]) != struct.unpack_from(">I", raw, end - 4)[0]:
            raise ValueError(BAD_PNG)
        if started and tag != b"IDAT":
            ended = True
        if tag == b"IHDR":
            if pos != 8:
                raise ValueError(BAD_PNG)
        elif tag == b"PLTE":
            if started or palette or transparency or color in (0, 4) or length % 3 or not 3 <= length <= 768:
                raise ValueError(BAD_PNG)
            palette = length // 3
            if color == 3 and palette > 2 ** depth:
                raise ValueError(BAD_PNG)
        elif tag == b"tRNS":
            if started or transparency or not (color == 3 and 0 < length <= palette
                                                or (color, length) in ((0, 2), (2, 6))):
                raise ValueError(BAD_PNG)
            transparency = True
        elif tag == b"IDAT":
            if ended or (color == 3 and not palette):
                raise ValueError(BAD_PNG)
            started = True
            body.extend(raw[pos + 8:end - 4])
        elif tag == b"IEND":
            if length or end != len(raw) or not body:
                raise ValueError(BAD_PNG)
            _check_rows(body, w, h, bits, interlace)
            out.extend(raw[pos:end])
            return bytes(out)
        elif not tag.isalpha() or not tag[0] & 32:
            raise ValueError(BAD_PNG)
        else:
            pos = end
            continue
        out.extend(raw[pos:end])
        pos = end
    raise ValueError(BAD_PNG)
