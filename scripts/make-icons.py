"""Gera os ícones PNG (192 e 512) do app sem dependências externas.

Uso: python3 scripts/make-icons.py
"""
import struct
import zlib
from pathlib import Path

BG = (0x15, 0x12, 0x1F)
C1 = (0x7C, 0x5C, 0xFF)
C2 = (0xFF, 0x7A, 0xB6)
# Barras do ícone (mesmo desenho do icon.svg, em coordenadas de 512): x, y, largura, altura
BARS = [(96, 216, 40, 80), (166, 156, 40, 200), (236, 96, 40, 320), (306, 176, 40, 160), (376, 226, 40, 60)]


def in_round_rect(px, py, x, y, w, h, r):
    if not (x <= px <= x + w and y <= py <= y + h):
        return False
    cx = min(max(px, x + r), x + w - r)
    cy = min(max(py, y + r), y + h - r)
    return (px - cx) ** 2 + (py - cy) ** 2 <= r * r


def pixel(u, v):
    """u, v em coordenadas 0..512"""
    for x, y, w, h in BARS:
        if in_round_rect(u, v, x, y, w, h, 20):
            t = (u + v) / 1024
            return tuple(round(a + (b - a) * t) for a, b in zip(C1, C2))
    return BG


def render(size):
    rows = []
    s = 512 / size
    for j in range(size):
        row = bytearray([0])
        for i in range(size):
            # 2x2 supersampling para suavizar as bordas
            acc = [0, 0, 0]
            for dx in (0.25, 0.75):
                for dy in (0.25, 0.75):
                    p = pixel((i + dx) * s, (j + dy) * s)
                    for k in range(3):
                        acc[k] += p[k]
            row += bytes(round(a / 4) for a in acc)
        rows.append(bytes(row))
    raw = b''.join(rows)

    def chunk(tag, data):
        return struct.pack('>I', len(data)) + tag + data + struct.pack('>I', zlib.crc32(tag + data) & 0xFFFFFFFF)

    return (b'\x89PNG\r\n\x1a\n'
            + chunk(b'IHDR', struct.pack('>IIBBBBB', size, size, 8, 2, 0, 0, 0))
            + chunk(b'IDAT', zlib.compress(raw, 9))
            + chunk(b'IEND', b''))


if __name__ == '__main__':
    out = Path(__file__).resolve().parent.parent / 'icons'
    for size in (192, 512):
        (out / f'icon-{size}.png').write_bytes(render(size))
        print(f'icons/icon-{size}.png')
