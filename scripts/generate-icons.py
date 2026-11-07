#!/usr/bin/env python3
"""生成项目图标（纯标准库 PNG 编码，不依赖 Pillow/第三方包）。

产出：
  kwinklineup/ICON.PNG                      (64)
  kwinklineup/ICON_256.PNG                  (256)
  kwinklineup/app/ui/images/icon_64.png     (64)
  kwinklineup/app/ui/images/icon_256.png    (256)

图形：渐变蓝底 + 白色「片单卡片」+ 三行条目（橙色小方块 + 灰色横线），
不引用任何外部素材，也不含真实媒体文件。
"""
import struct
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = [
    (ROOT / 'kwinklineup' / 'ICON.PNG', 64),
    (ROOT / 'kwinklineup' / 'ICON_256.PNG', 256),
    (ROOT / 'kwinklineup' / 'app' / 'ui' / 'images' / 'icon_64.png', 64),
    (ROOT / 'kwinklineup' / 'app' / 'ui' / 'images' / 'icon_256.png', 256),
]


def lerp(a, b, t):
    return tuple(int(round(a[i] + (b[i] - a[i]) * t)) for i in range(3))


def in_round_rect(x, y, x0, y0, x1, y1, r):
    if x < x0 or x > x1 or y < y0 or y > y1:
        return False
    cx = min(max(x, x0 + r), x1 - r)
    cy = min(max(y, y0 + r), y1 - r)
    return (x - cx) ** 2 + (y - cy) ** 2 <= r * r + 0.5


def make_png(size):
    top, bottom = (76, 110, 245), (112, 72, 232)
    card = (255, 255, 255)
    accent = (232, 89, 12)
    line = (203, 210, 230)
    x0, y0 = size * 0.16, size * 0.13
    x1, y1 = size * 0.84, size * 0.87
    rad = size * 0.09
    rows = []
    for y in range(size):
        row = bytearray()
        bg = lerp(top, bottom, y / max(1, size - 1))
        for x in range(size):
            c = bg
            if in_round_rect(x, y, x0, y0, x1, y1, rad):
                c = card
                pad = size * 0.10
                sq = size * 0.075
                gap = size * 0.075
                line_h = max(1, int(size * 0.035))
                for i in range(3):
                    ry = y0 + size * (0.17 + i * 0.21)
                    # 橙色小方块（条目标记）
                    if pad <= x - x0 <= pad + sq and ry <= y <= ry + sq:
                        c = accent
                    # 灰色横线（条目文字）
                    lx = x0 + pad + sq + gap
                    if lx <= x <= x1 - pad and ry + sq * 0.25 <= y <= ry + sq * 0.25 + line_h:
                        c = line
            row += bytes(c)
        rows.append(b'\x00' + bytes(row))
    raw = b''.join(rows)

    def chunk(tag, data):
        return (struct.pack('>I', len(data)) + tag + data +
                struct.pack('>I', zlib.crc32(tag + data) & 0xFFFFFFFF))

    ihdr = struct.pack('>IIBBBBB', size, size, 8, 2, 0, 0, 0)  # RGB, 8bit
    return (b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', ihdr) +
            chunk(b'IDAT', zlib.compress(raw, 9)) + chunk(b'IEND', b''))


def main():
    for path, size in OUT:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(make_png(size))
        print(f'  {path.relative_to(ROOT)}  {size}x{size}  {path.stat().st_size} bytes')


if __name__ == '__main__':
    main()
