"""Offline QR Code model 2, version 4-L. Byte mode, up to 78 UTF-8 bytes."""
from functools import lru_cache
from itertools import groupby


def _mul(a, b):
    """Multiply two GF(256) elements with primitive polynomial 0x11d."""
    out = 0
    while b:
        if b & 1:
            out ^= a
        a = (a << 1) ^ (0x11D if a & 128 else 0)
        b >>= 1
    return out


def _codewords(raw):
    # 4 mode bits, 8 count bits, payload, 4 terminator bits.
    data = [0x40 | (len(raw) >> 4), (len(raw) & 15) << 4]
    for byte in raw:
        data[-1] |= byte >> 4
        data.append((byte & 15) << 4)
    data += ([236, 17] * 40)[:80 - len(data)]

    # Single Reed-Solomon block with 80 payload and 20 parity codewords.
    generator, root = [1], 1
    for _ in range(20):
        generator.append(0)
        for j in range(len(generator) - 1, 0, -1):
            generator[j] ^= _mul(generator[j - 1], root)
        root = _mul(root, 2)
    work = data + [0] * 20
    for i in range(80):
        factor = work[i]
        for j, coef in enumerate(generator):
            work[i + j] ^= _mul(factor, coef)
    return data + work[-20:]


_MASKS = (
    lambda x, y: (x + y) % 2,
    lambda x, y: y % 2,
    lambda x, y: x % 3,
    lambda x, y: (x + y) % 3,
    lambda x, y: (x // 3 + y // 2) % 2,
    lambda x, y: x * y % 2 + x * y % 3,
    lambda x, y: (x * y % 2 + x * y % 3) % 2,
    lambda x, y: (x * y % 3 + (x + y) % 2) % 2,
)


def _matrix(bits, mask):
    m = [[None] * 33 for _ in range(33)]
    for i in range(33):
        m[6][i] = m[i][6] = int(i % 2 == 0)
    for cx, cy in ((3, 3), (29, 3), (3, 29), (26, 26)):
        alignment = cx == cy == 26
        radius = 2 if alignment else 4
        for y in range(max(cy - radius, 0), min(cy + radius + 1, 33)):
            for x in range(max(cx - radius, 0), min(cx + radius + 1, 33)):
                d = max(abs(x - cx), abs(y - cy))
                m[y][x] = int(d != 1 if alignment else d not in (2, 4))

    # BCH format information, error correction level L, in two copies.
    info = 8 | mask
    rem = info << 10
    for i in range(14, 9, -1):
        if rem & (1 << i):
            rem ^= 0x537 << (i - 10)
    fmt = ((info << 10) | rem) ^ 0x5412
    for i in range(15):
        m[[0, 1, 2, 3, 4, 5, 7, 8, 26, 27, 28, 29, 30, 31, 32][i]][8] = (fmt >> i) & 1
        m[8][[32, 31, 30, 29, 28, 27, 26, 25, 7, 5, 4, 3, 2, 1, 0][i]] = (fmt >> i) & 1
    m[25][8] = 1

    stream = iter(bits)
    for pair, right in enumerate(range(32, 0, -2)):
        if right <= 6:
            right -= 1
        for y in (range(33) if pair % 2 else range(32, -1, -1)):
            for x in (right, right - 1):
                if m[y][x] is None:
                    m[y][x] = next(stream) ^ (_MASKS[mask](x, y) == 0)
    return m


def _penalty(matrix):
    # Penalize long runs, finder-like sequences, blocks and dark/light imbalance.
    score = 0
    for line in matrix + list(zip(*matrix)):
        for _, run in groupby(line):
            n = len(list(run))
            if n >= 5:
                score += n - 2
        s = ''.join(map(str, line))
        score += 40 * (s.count('10111010000') + s.count('00001011101'))
    for a, b in zip(matrix, matrix[1:]):
        score += 3 * sum(a[i] == b[i] == a[i+1] == b[i+1] for i in range(32))
    dark = sum(map(sum, matrix))
    return score + 10 * (abs(20 * dark - 10 * 1089) // 1089)


@lru_cache(maxsize=32)
def svg(text):
    """Generate a local URL QR with a four-module quiet zone, no external service."""
    if not isinstance(text, str) or not text or len(text.encode('utf-8')) > 78:
        raise ValueError('请使用不超过 78 字节的扫码链接')
    bits = [int(b) for c in _codewords(text.encode('utf-8')) for b in f'{c:08b}'] + [0] * 7
    matrix = min((_matrix(bits, i) for i in range(8)), key=_penalty)
    path = ''.join(f'M{x+4} {y+4}h1v1h-1z' for y, row in enumerate(matrix)
                   for x, value in enumerate(row) if value)
    return ('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 41 41" '
            'width="410" height="410" shape-rendering="crispEdges">'
            '<rect width="41" height="41" fill="white"/>'
            f'<path fill="black" d="{path}"/></svg>')
