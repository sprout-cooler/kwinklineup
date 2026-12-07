#!/usr/bin/env python3
"""fix-fpk-permissions.py —— 只修外层 cmd/* 的 tar 头执行位，不改任何文件字节。

背景（2026-12-07 实测取证）：
  · Windows 上 fnpack 把 tar 头统一写成 0666，cmd/* 没有执行位会导致 fnOS 起不来；
  · 但新版 fnpack 会给 META-INF/checksums.json 签名，其中连 app.tgz 本身都记录了哈希；
  · 旧的 finalize-fpk.py 会重压内层 app.tgz，必然破坏该哈希，签名包会被 fnOS 拒绝；
  · 实测证明：只改外层 cmd/* 的 mode、文件字节原样写回，16 项 checksums 全部仍匹配。

因此本脚本只做三件事：补执行位 → 回读校验 checksums 与执行位 → 原子替换。
它不去 BOM、不转 CRLF、不重压内层，这些在签名前的 normalize-encoding.mjs 已完成。

用法：python scripts/fix-fpk-permissions.py releases/<appname>_<ver>_<platform>_<date>.fpk
"""
import hashlib
import io
import json
import os
import sys
import tarfile
from pathlib import Path

CMD_NAMES = [
    'main', 'install_init', 'install_callback', 'upgrade_init', 'upgrade_callback',
    'uninstall_init', 'uninstall_callback', 'config_init', 'config_callback'
]


def blobs_of(tf):
    return {m.name: tf.extractfile(m).read() for m in tf.getmembers() if m.isfile()}


def checksum_failures(blobs, records):
    return [p for p, digest in records.items()
            if p not in blobs or hashlib.sha256(blobs[p]).hexdigest() != digest]


def main():
    if len(sys.argv) != 2:
        print('用法: python scripts/fix-fpk-permissions.py <path/to/app.fpk>')
        sys.exit(2)
    fpk = Path(sys.argv[1]).resolve()
    if not fpk.is_file():
        print(f'找不到产物: {fpk}')
        sys.exit(1)

    with tarfile.open(fpk, mode='r:gz') as tf:
        members = tf.getmembers()
        blobs = blobs_of(tf)

    if 'META-INF/checksums.json' not in blobs:
        print('产物不含 META-INF/checksums.json，不是签名包；请先确认 fnpack 版本')
        sys.exit(1)
    sums = json.loads(blobs['META-INF/checksums.json'].decode('utf-8'))
    records = {x['path']: x['sha256'] for x in sums['files']}
    before = checksum_failures(blobs, records)
    if before:
        print('修补前 checksums 已不一致，拒绝继续: ' + ', '.join(before))
        sys.exit(1)

    buf = io.BytesIO()
    with tarfile.open(fileobj=buf, mode='w:gz') as dst:
        for m in members:
            if m.isfile() and m.name.startswith('cmd/'):
                m.mode = 0o755
            payload = blobs.get(m.name) if m.isfile() else None
            dst.addfile(m, io.BytesIO(payload) if payload is not None else None)

    tmp = fpk.with_name(fpk.name + '.tmp')
    tmp.write_bytes(buf.getvalue())
    try:
        with tarfile.open(tmp, mode='r:gz') as tf:
            after = checksum_failures(blobs_of(tf), records)
            modes = {m.name: m.mode for m in tf.getmembers() if m.isfile()}
        if after:
            print('修补后 checksums 不一致，已保留原包: ' + ', '.join(after))
            sys.exit(1)
        missing = [f'cmd/{c}' for c in CMD_NAMES
                   if f'cmd/{c}' not in modes or not (modes[f'cmd/{c}'] & 0o111)]
        if missing:
            print('修补后仍缺执行位: ' + ', '.join(missing))
            sys.exit(1)
        os.replace(tmp, fpk)
    finally:
        if tmp.exists():
            tmp.unlink()

    print(f'✅ 执行位修补通过：{len(CMD_NAMES)} 个 cmd/* 均为 0755，'
          f'{len(records)} 项 checksums 全部仍匹配 · {fpk.name}')


if __name__ == '__main__':
    main()
