#!/usr/bin/env python3
"""finalize-fpk.py —— 对 fnpack 产出的 .fpk 做**产物字节级**修补与自检。

背景（金标准 A5 / A6 / E4 / A8）：
  · Windows 上 fnpack 生成的 .fpk 内所有文件都是 0666，装到 fnOS 后 cmd/* 无法执行；
  · PowerShell/编辑器容易留下 BOM / CRLF，Linux bash 会报 bad interpreter；
  · 只校验源文件没有用，决定装机行为的是**产物里的字节和 tar 头**。

本脚本把 .fpk（外层 tar.gz）里的内层 {appname}.tgz 在内存中重建：
  1) 文本文件去 BOM + CRLF→LF；
  2) cmd/*、*.sh、*.cgi 的 tar 头 mode 显式设为 0755，其余文件 0644 / 目录 0755；
  3) 重组外层包，用 os.replace 原子替换原文件；
  4) 回读产物做正向（关键文件齐全）+ 反向（无 node_modules / .node / .dev-data）断言。

用法：python scripts/finalize-fpk.py releases/<appname>_<ver>_<platform>_<date>.fpk
"""
import io
import os
import sys
import tarfile
from pathlib import Path

TEXT_EXT = {'.js', '.css', '.html', '.json', '.md', '.yaml', '.yml', '.cgi', '.sh', '.ini', '.txt', '.svg'}
TEXT_NAMES = {'manifest', 'privilege', 'resource', 'config', 'Dockerfile', '.dockerignore'}
REQUIRED = [
    'manifest', 'ICON.PNG', 'ICON_256.PNG', 'config/privilege', 'config/resource',
    'app/ui/config', 'app/server/server.js', 'app/server/api.js',
    'app/www/index.html', 'app/www/assets/app.js', 'app/www/assets/styles.css',
    'app/docker/docker-compose.yaml', 'app/docker/Dockerfile',
]
CMD_NAMES = ['main', 'install_init', 'install_callback', 'upgrade_init', 'upgrade_callback',
             'uninstall_init', 'uninstall_callback', 'config_init', 'config_callback']


def norm(name: str) -> str:
    return name.replace('\\', '/').lstrip('./')


def is_text(name: str) -> bool:
    base = os.path.basename(name)
    return os.path.splitext(base)[1].lower() in TEXT_EXT or base in TEXT_NAMES


def should_exec(name: str) -> bool:
    n = norm(name)
    return ('/cmd/' in '/' + n) or n.startswith('cmd/') or n.endswith('.sh') or n.endswith('.cgi')


def clean_bytes(data: bytes) -> bytes:
    if data.startswith(b'\xef\xbb\xbf'):
        data = data[3:]
    return data.replace(b'\r\n', b'\n').replace(b'\r', b'\n')


def rebuild_inner(blob: bytes) -> bytes:
    src = tarfile.open(fileobj=io.BytesIO(blob), mode='r:gz')
    out = io.BytesIO()
    with tarfile.open(fileobj=out, mode='w:gz', format=tarfile.GNU_FORMAT) as dst:
        for m in src.getmembers():
            payload = src.extractfile(m).read() if m.isfile() else None
            nm = norm(m.name)
            if payload is not None and is_text(nm):
                payload = clean_bytes(payload)
            info = tarfile.TarInfo(name=m.name)
            info.mtime = m.mtime
            info.uid = 0
            info.gid = 0
            info.uname = ''
            info.gname = ''
            if m.isdir():
                info.type = tarfile.DIRTYPE
                info.mode = 0o755
                info.size = 0
                dst.addfile(info)
            elif m.isfile():
                info.type = tarfile.REGTYPE
                info.mode = 0o755 if should_exec(nm) else 0o644
                info.size = len(payload)
                dst.addfile(info, io.BytesIO(payload))
            else:
                info.type = m.type
                info.mode = m.mode
                info.size = 0
                dst.addfile(info)
    src.close()
    return out.getvalue()


def rebuild_outer(fpk: Path) -> Path:
    src = tarfile.open(fpk, mode='r:gz')
    out = io.BytesIO()
    with tarfile.open(fileobj=out, mode='w:gz', format=tarfile.GNU_FORMAT) as dst:
        for m in src.getmembers():
            payload = src.extractfile(m).read() if m.isfile() else None
            if payload is not None and m.name.endswith('.tgz'):
                payload = rebuild_inner(payload)
            info = tarfile.TarInfo(name=m.name)
            info.mtime = m.mtime
            info.uid = 0
            info.gid = 0
            info.uname = ''
            info.gname = ''
            if m.isdir():
                info.type = tarfile.DIRTYPE
                info.mode = 0o755
                info.size = 0
                dst.addfile(info)
            elif m.isfile():
                info.type = tarfile.REGTYPE
                info.mode = 0o644
                info.size = len(payload)
                dst.addfile(info, io.BytesIO(payload))
            else:
                info.type = m.type
                info.mode = m.mode
                info.size = 0
                dst.addfile(info)
    src.close()
    tmp = fpk.with_name(fpk.name + '.tmp')
    tmp.write_bytes(out.getvalue())
    os.replace(tmp, fpk)
    return fpk


def verify(fpk: Path) -> None:
    problems = []
    seen = set()
    modes = {}
    with tarfile.open(fpk, mode='r:gz') as outer:
        inners = [m for m in outer.getmembers() if m.isfile() and m.name.endswith('.tgz')]
        if not inners:
            problems.append('外层未发现内层 .tgz —— 不是标准两层 fpk')
            raise AssertionError('\n'.join(problems))
        for im in inners:
            blob = outer.extractfile(im).read()
            with tarfile.open(fileobj=io.BytesIO(blob), mode='r:gz') as inner:
                for m in inner.getmembers():
                    if not m.isfile():
                        continue
                    nm = norm(m.name)
                    seen.add(nm)
                    modes[nm] = m.mode
                    data = inner.extractfile(m).read()
                    if is_text(nm):
                        if data.startswith(b'\xef\xbb\xbf'):
                            problems.append(f'{nm}: 产物仍含 BOM')
                        if b'\r\n' in data:
                            problems.append(f'{nm}: 产物仍含 CRLF')
                    if nm.endswith('.node') or 'node_modules' in nm or '.dev-data' in nm:
                        problems.append(f'{nm}: 包内不应出现本地二进制/调试数据')

    # 关键文件按「路径后缀」匹配，兼容内层带或不带 appname 顶层目录两种布局
    def has(suffix):
        return any(n == suffix or n.endswith('/' + suffix) for n in seen)

    for rel in REQUIRED:
        if not has(rel):
            problems.append(f'产物缺少关键文件: {rel}')
    for c in CMD_NAMES:
        key = next((n for n in seen if n == f'cmd/{c}' or n.endswith(f'/cmd/{c}')), None)
        if key is None:
            problems.append(f'产物缺少 cmd/{c}')
        elif not (modes.get(key, 0) & 0o111):
            problems.append(f'cmd/{c} 无执行位 (mode={oct(modes.get(key, 0))})')

    if problems:
        raise AssertionError('\n'.join(problems))
    print(f'✅ 产物自检通过：{len(seen)} 个文件，cmd/* 共 {len(CMD_NAMES)} 个均为 0755，'
          f'无 BOM/CRLF、无 node_modules/.node/.dev-data')


def main():
    if len(sys.argv) != 2:
        print('用法: python scripts/finalize-fpk.py <path/to/app.fpk>')
        sys.exit(2)
    fpk = Path(sys.argv[1]).resolve()
    if not fpk.is_file():
        print(f'❌ 找不到产物: {fpk}')
        sys.exit(1)
    rebuild_outer(fpk)
    verify(fpk)
    print(f'📦 已修补并回读校验: {fpk.name} ({fpk.stat().st_size} bytes)')


if __name__ == '__main__':
    main()
