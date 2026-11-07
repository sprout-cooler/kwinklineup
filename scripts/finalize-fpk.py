#!/usr/bin/env python3
"""finalize-fpk.py —— 对 fnpack 产出的 .fpk 做**产物字节级**修补与自检。

背景（金标准 A5 / A6 / E4 / A8）：
  · Windows 上 fnpack 生成的 .fpk 内所有文件都是 0644/0666，装到 fnOS 后 cmd/* 无法执行；
  · PowerShell/编辑器容易留下 BOM / CRLF，Linux bash 会报 bad interpreter；
  · 只校验源文件没有用，决定装机行为的是**产物里的字节和 tar 头**。

!!! 实测的 fnpack 产物布局（2026-11-07 用 tar -tzf 逐层取证，勿凭想象改）!!!

    <app>.fpk (外层 tar.gz)
      ├── manifest / ICON.PNG / ICON_256.PNG / wizard/  ← 包元数据在外层
      ├── config/privilege, config/resource             ← 配置在外层
      ├── cmd/main, cmd/install_init, ...              ← 生命周期脚本在外层（须 0755）
      └── app.tgz (内层 tar.gz)
            ├── server/*.js, www/*, ui/*, docker/*     ← app/ 目录的「内容」，
            └── config/privilege, config/resource        没有 app/ 前缀

  所以：内层路径要映射成 app/<name> 才是安装后的真实路径；真正需要执行位的
  cmd/* 在外层，只修内层等于没修（甚至会把外层统一写成 0644 而抹掉权限）。

本脚本做的事：
  1) 外层 + 内层所有文本文件去 BOM + CRLF→LF；
  2) cmd/*、*.sh、*.cgi（含外层）tar 头 mode 显式设 0755，其余 0644 / 目录 0755；
  3) 重组两层 tar.gz，用 os.replace 原子替换原文件；
  4) 回读产物做正向（关键文件齐全、图标 PNG 签名、cmd/* 有执行位）
     + 反向（无 BOM/CRLF、无 node_modules / .node / .dev-data）断言。

用法：python scripts/finalize-fpk.py releases/<appname>_<ver>_<platform>_<date>.fpk
"""
import io
import os
import sys
import tarfile
from pathlib import Path

TEXT_EXT = {'.js', '.css', '.html', '.json', '.md', '.yaml', '.yml', '.cgi', '.sh', '.ini', '.txt', '.svg'}
TEXT_NAMES = {'manifest', 'privilege', 'resource', 'config', 'Dockerfile', '.dockerignore'}

# 安装后的目录布局：外层原样 + 内层统一加 app/ 前缀
REQUIRED = [
    'manifest', 'ICON.PNG', 'ICON_256.PNG', 'config/privilege', 'config/resource',
    'app/ui/config', 'app/server/server.js', 'app/server/api.js',
    'app/www/index.html', 'app/www/assets/app.js', 'app/www/assets/styles.css',
    'app/docker/docker-compose.yaml', 'app/docker/Dockerfile',
]
CMD_NAMES = ['main', 'install_init', 'install_callback', 'upgrade_init', 'upgrade_callback',
             'uninstall_init', 'uninstall_callback', 'config_init', 'config_callback']
FORBIDDEN = ('.node', 'node_modules', '.dev-data')


def norm(name: str) -> str:
    return name.replace('\\', '/').lstrip('./')


def is_text(name: str) -> bool:
    n = norm(name)
    base = n.rsplit('/', 1)[-1]
    # cmd/* 是无扩展名的 bash 脚本，同样要按文本清理（否则 shebang 后紧跟 CR 会炸）
    return (os.path.splitext(base)[1].lower() in TEXT_EXT
            or base in TEXT_NAMES
            or n.startswith('cmd/'))


def should_exec(name: str) -> bool:
    n = norm(name)
    return n.startswith('cmd/') or '/cmd/' in n or n.endswith('.sh') or n.endswith('.cgi')


def clean_bytes(data: bytes) -> bytes:
    if data.startswith(b'\xef\xbb\xbf'):
        data = data[3:]
    return data.replace(b'\r\n', b'\n').replace(b'\r', b'\n')


def copy_member(m, payload):
    """按实测布局重建单个 tar 头：目录 0755，脚本 0755，其余 0644。"""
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
    elif m.isfile():
        info.type = tarfile.REGTYPE
        info.mode = 0o755 if should_exec(m.name) else 0o644
        info.size = len(payload or b'')
    else:
        info.type = m.type
        info.mode = m.mode
        info.size = 0
    return info


def rebuild_tar(blob: bytes, nested: bool = False) -> bytes:
    """重建一层 tar.gz；nested=True 时把 .tgz 成员当内层递归重建。"""
    src = tarfile.open(fileobj=io.BytesIO(blob), mode='r:gz')
    out = io.BytesIO()
    with tarfile.open(fileobj=out, mode='w:gz', format=tarfile.GNU_FORMAT) as dst:
        for m in src.getmembers():
            payload = src.extractfile(m).read() if m.isfile() else None
            if payload is not None and nested and m.name.endswith('.tgz'):
                payload = rebuild_tar(payload, nested=False)
            elif payload is not None and is_text(m.name):
                payload = clean_bytes(payload)
            info = copy_member(m, payload)
            if m.isfile():
                dst.addfile(info, io.BytesIO(payload))
            else:
                dst.addfile(info)
    src.close()
    return out.getvalue()


def rebuild_outer(fpk: Path) -> Path:
    fixed = rebuild_tar(fpk.read_bytes(), nested=True)
    tmp = fpk.with_name(fpk.name + '.tmp')
    tmp.write_bytes(fixed)
    os.replace(tmp, fpk)
    return fpk


def verify(fpk: Path) -> None:
    problems = []
    installed = {}   # 安装后路径 -> (mode, payload)；内层加 app/ 前缀

    with tarfile.open(fpk, mode='r:gz') as outer:
        inner_count = 0
        for m in outer.getmembers():
            if not m.isfile():
                continue
            nm = norm(m.name)
            data = outer.extractfile(m).read()
            installed[nm] = (m.mode, data)
            if nm.endswith('.tgz'):
                inner_count += 1
                with tarfile.open(fileobj=io.BytesIO(data), mode='r:gz') as inner:
                    for im in inner.getmembers():
                        if not im.isfile():
                            continue
                        key = 'app/' + norm(im.name)
                        installed[key] = (im.mode, inner.extractfile(im).read())
        if inner_count == 0:
            problems.append('外层未发现内层 .tgz —— 不是标准两层 fpk')

    # 通用字节断言（两层都已摊平到 installed）
    for nm, (_mode, data) in installed.items():
        if any(x in nm for x in FORBIDDEN) or nm.endswith('.node'):
            problems.append(f'{nm}: 包内不应出现本地二进制/调试数据')
        if is_text(nm) and not nm.endswith('.tgz'):
            if data.startswith(b'\xef\xbb\xbf'):
                problems.append(f'{nm}: 产物仍含 BOM')
            if b'\r\n' in data:
                problems.append(f'{nm}: 产物仍含 CRLF')
        if nm.startswith('cmd/'):
            pass  # 执行位在下面按 CMD_NAMES 逐个断言

    names = set(installed)

    def has(suffix):
        return any(n == suffix or n.endswith('/' + suffix) for n in names)

    for rel in REQUIRED:
        if not has(rel):
            problems.append(f'产物缺少关键文件: {rel}')

    for c in CMD_NAMES:
        key = f'cmd/{c}'
        if key not in installed:
            problems.append(f'产物缺少 {key}')
        elif not (installed[key][0] & 0o111):
            problems.append(f'{key} 无执行位 (mode={oct(installed[key][0])})')

    for icon in ('ICON.PNG', 'ICON_256.PNG'):
        if icon in installed and not installed[icon][1].startswith(b'\x89PNG\r\n\x1a\n'):
            problems.append(f'{icon}: 不是合法 PNG')

    if problems:
        raise AssertionError('\n'.join(problems))
    print(f'✅ 产物自检通过：{len(names)} 个文件，cmd/* 共 {len(CMD_NAMES)} 个均为 0755，'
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
