#!/usr/bin/env node
/**
 * build-fpk.js —— 用项目内便携 fnpack 打包 .fpk（跨平台，不依赖全局安装）
 *
 * 前提：把 fnpack 可执行文件放到项目根的 .tools/ 目录
 *   - Windows:        .tools/fnpack.exe      （约 3.9 MB）
 *   - macOS / Linux:  .tools/fnpack
 *
 * 用法：
 *   node scripts/build-fpk.js                                 # 默认打包 ./myapp，自动递增 patch 版本
 *   node scripts/build-fpk.js app/mypackage                   # 指定包目录
 *   node scripts/build-fpk.js --bump minor                    # 指定递增级别 major / minor / patch
 *   node scripts/build-fpk.js --set-version 1.2.0             # 显式指定新版本号（必须高于或等于当前）
 *   node scripts/build-fpk.js --message "修复登录态丢失"        # 写入构建记录的备注
 *   node scripts/build-fpk.js --tag                      # 构建成功后自动打 tag v<新版本号>
 *   node scripts/build-fpk.js --unpack releases/myapp_1.0.1_x86_20261015.fpk   # 只解包检查，不构建
 *
 * 为什么不用全局 fnpack：
 *   fnpack 是单文件便携程序，放 .tools/ 可随项目走 —— 队友 clone 即用、
 *   多项目可锁不同版本、CI/Docker 直接随仓库带进镜像，无需 sudo 也无需改 PATH。
 *
 * ──────────────────────────────────────────────────────────────────────────
 * ⚠️ 强制约定一：每次打包必须自动递增版本号，禁止覆盖 / 复用已有 fpk 安装包
 * ──────────────────────────────────────────────────────────────────────────
 * 1. 构建前，脚本会自动把 manifest 里的 version 递增（默认 patch，可用 --bump
 *    选 major/minor，或用 --set-version 显式指定），并写回 manifest，让打出来的
 *    .fpk 内部携带一个全新的、唯一的版本号。
 *
 * ──────────────────────────────────────────────────────────────────────────
 * ⚠️ 强制约定二：产物唯一落点 —— 只允许留在本项目的 releases/ 目录里
 * ──────────────────────────────────────────────────────────────────────────
 * 2. 所有 fpk 产物（.fpk 安装包，以及 appdir/、output/、解包目录 *.unpacked/、
 *    临时 *.tgz 等构建中间产物）只能待在 <项目根>/releases/ 下；严禁散落到
 *    项目根目录、包目录、dist/、build/、用户主目录/桌面/下载目录或全局临时目录。
 *    （前端 dist/ 这类源码编译产物不受此限 —— 那是构建输入，不是 fpk 产物。）
 * 3. 归档用「移动」而不是「复制」：搬进 releases/ 后包目录与项目根不再有同名
 *    .fpk 残骸，避免两份真相源（golden-standards A3 / 反面案例 X9、X10）。
 *
 * ──────────────────────────────────────────────────────────────────────────
 * ⚠️ 强制约定三：版本化归档 + 构建记录 + Git 留档
 * ──────────────────────────────────────────────────────────────────────────
 * 4. 归档文件名 <appname>_<version>_<platform>_<YYYYMMDD>[_n].fpk，
 *    version 必然不同；极端同日同版本碰撞时只追加 _n，绝不覆盖旧包。
 * 5. 每次构建追加一条记录到 releases/build-log.json（时间、版本、平台、产物
 *    文件名、git commit、备注），旧版本包与构建记录一一对应，便于回溯/回滚/追溯。
 * 6. releases/ 下的版本化 fpk 与 build-log.json 必须「同步留档」进 Git：.gitignore
 *    用 *.fpk 挡掉全部构建产物，再用 ! 规则放行 releases/ 目录及其下的版本化 fpk
 *    与 build-log.json（写法见 templates/gitignore.fpk）；每次构建后
 *    git add releases/ 一并提交并推送 origin + mirror 双远端——盘上不覆盖、
 *    git 里也留档。
 * 7. 版本号与 Git tag 强绑定：构建前若仓库已存在 tag v<新版本号>（说明该版本发过），
 *    直接报错退出；加 --tag 时构建成功后自动打注解 tag v<新版本号>。发版 tag 与
 *    包内版本号永远一致，杜绝「包是 1.2.0、tag 却是 v1.1.9」。
 */

const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const ROOT = path.join(__dirname, "..");
const IS_WIN = process.platform === "win32";
const FNPACK = path.join(ROOT, ".tools", IS_WIN ? "fnpack.exe" : "fnpack");
const PY = IS_WIN ? "python" : "python3";

/** 项目内流水线脚本；失败即阻断构建，不靠人工按 README 顺序执行（金标准 A7） */
function runStep(args, label) {
  console.log(`\n▶ ${label}`);
  execFileSync(args[0], args.slice(1), { cwd: ROOT, stdio: "inherit" });
}

/** 定位便携 fnpack，缺失时给出可操作的提示后退出 */
function requireFnpack() {
  if (!fs.existsSync(FNPACK)) {
    console.error(`❌ 找不到便携 fnpack：${FNPACK}`);
    console.error(`   请下载对应平台的 fnpack 可执行文件放到 .tools/ 目录：`);
    console.error(`     Windows        → .tools/fnpack.exe`);
    console.error(`     macOS / Linux  → .tools/fnpack   (首次需 chmod +x)`);
    process.exit(1);
  }
  // 非 Windows 下保证可执行位（zip / git 传输后经常丢）
  if (!IS_WIN) {
    try { fs.chmodSync(FNPACK, 0o755); } catch { /* 只读文件系统忽略 */ }
  }
  return FNPACK;
}

/**
 * 解包 .fpk 并打印目录树 —— .fpk 是两层 tar.gz：
 *   外层（.fpk）→ 内层 {appname}.tgz → 真正的应用目录树
 *
 * 解包目录（构建中间产物）也只落在 releases/ 下：releases/<包名>.unpacked/，
 * 不写到项目根、包目录或系统临时目录。
 */
function unpack(fpkPath) {
  const fpk = path.resolve(ROOT, fpkPath);
  if (!fs.existsSync(fpk)) {
    console.error(`❌ 找不到 fpk：${fpk}`);
    process.exit(1);
  }
  const releasesDir = path.join(ROOT, "releases");
  fs.mkdirSync(releasesDir, { recursive: true });
  const outDir = path.join(releasesDir, `${path.basename(fpk)}.unpacked`);
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });

  console.log(`📦 解外层: ${path.basename(fpk)}`);
  execFileSync("tar", ["-xzf", fpk, "-C", outDir], { stdio: "inherit" });

  // 找内层 {appname}.tgz，逐个解开
  const inner = fs.readdirSync(outDir).filter((f) => f.endsWith(".tgz"));
  if (!inner.length) {
    console.warn(`⚠️  外层未发现 .tgz（可能不是标准 fpk，或格式已变）`);
  }
  for (const name of inner) {
    const innerDir = path.join(outDir, name.replace(/\.tgz$/, ""));
    fs.mkdirSync(innerDir, { recursive: true });
    console.log(`📦 解内层: ${name}`);
    execFileSync("tar", ["-xzf", path.join(outDir, name), "-C", innerDir], { stdio: "inherit" });
  }

  console.log(`\n✅ 解包完成: ${outDir}`);
  console.log(`   下一步: 检查目录树里有没有漏文件 / 多打了 node_modules、.git`);

  // 落点纪律：传进来的包若不在 releases/ 下，先收回来（约定二）
  if (path.dirname(fpk) !== releasesDir) {
    const moved = path.join(releasesDir, path.basename(fpk));
    if (fs.existsSync(moved)) {
      console.log(`ℹ️  ${releasesDir} 下已有同名包，保留原处不动: ${path.basename(fpk)}`);
    } else {
      fs.renameSync(fpk, moved);
      console.log(`📦 产物已收拢到 releases/: ${moved}`);
    }
  }
  console.log(`   ⚠️  检查完记得删掉解包目录，别让它长期留在 releases/: ${outDir}`);
}

/** 从包目录的 manifest 里读 version（ini 风格，无扩展名） */

/**
 * 列出本仓库的真实远端名（用于打印提示）。
 * 远端名各项目不统一（gitee/gitcode/github 或 origin/mirror/github），
 * 写死提示里的名字迟早对不上 —— 直接从 git remote 读实际值。
 */
function listRemotes(root) {
  try {
    return execFileSync("git", ["remote"], { cwd: root, encoding: "utf8" })
      .split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  } catch {
    return [];
  }
}

function readManifestVersion(packDir) {
  const mf = path.join(packDir, "manifest");
  if (!fs.existsSync(mf)) return null;
  for (const line of fs.readFileSync(mf, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*version\s*=\s*(.+?)\s*$/i);
    if (m) return m[1];
  }
  return null;
}

/** 从 *.fpk 文件名猜 platform（x86 / arm / all），拿不到就留空 */
function guessPlatform(fpkName) {
  const m = fpkName.match(/_(x86|arm|all)(?:_|\.)/i);
  return m ? m[1].toLowerCase() : "all";
}

/**
 * 解析语义化版本号的前三段（忽略预发布 / 构建元数据），失败返回 null。
 * 例："1.2.3-beta+build.5" → { major:1, minor:2, patch:3 }
 */
function parseVersion(v) {
  const m = String(v || "").match(/^v?(\d+)\.(\d+)\.(\d+)/);
  if (!m) return null;
  return { major: +m[1], minor: +m[2], patch: +m[3] };
}

function formatVersion({ major, minor, patch }) {
  return `${major}.${minor}.${patch}`;
}

/**
 * 计算递增后的版本（不写盘）：level: "patch" | "minor" | "major"。
 * 递增会丢弃预发布/构建元数据（一次构建 = 一个新的正式产物）。
 */
function planBump(manifestPath, level) {
  const lines = fs.readFileSync(manifestPath, "utf8").split(/\r?\n/);
  let idx = -1;
  for (let i = 0; i < lines.length; i++) {
    if (/^\s*version\s*=/i.test(lines[i])) { idx = i; break; }
  }
  if (idx === -1) {
    console.error("❌ manifest 缺少 version 字段，无法自动递增版本号");
    process.exit(1);
  }
  const oldV = lines[idx].match(/^\s*version\s*=\s*(.+?)\s*$/i)[1];
  const cur = parseVersion(oldV);
  if (!cur) {
    console.error(`❌ 无法解析 manifest.version: ${oldV}（应为 x.y.z 形式）`);
    process.exit(1);
  }
  let next;
  if (level === "major") next = { major: cur.major + 1, minor: 0, patch: 0 };
  else if (level === "minor") next = { major: cur.major, minor: cur.minor + 1, patch: 0 };
  else next = { major: cur.major, minor: cur.minor, patch: cur.patch + 1 };
  return { oldV, newV: formatVersion(next) };
}

/** 把计算好的版本号写回 manifest.version（兼容行尾注释） */
function writeManifestVersion(manifestPath, newV) {
  const lines = fs.readFileSync(manifestPath, "utf8").split(/\r?\n/);
  let idx = -1;
  for (let i = 0; i < lines.length; i++) {
    if (/^\s*version\s*=/i.test(lines[i])) { idx = i; break; }
  }
  if (idx === -1) {
    console.error("❌ manifest 缺少 version 字段，无法写回版本号");
    process.exit(1);
  }
  let replaced = false;
  lines[idx] = lines[idx].replace(
    /^(\s*version\s*=\s*)(.+?)(\s*)$/i,
    (_m, p1, _p2, p3) => { replaced = true; return p1 + newV + p3; }
  );
  if (!replaced) {
    // 兼容行尾带注释的情况：version = 1.0.0  # note
    lines[idx] = lines[idx].replace(
      /^(\s*version\s*=\s*)(.+?)(\s+#.*)?$/i,
      (_m, p1, _p2, p3) => { replaced = true; return p1 + newV + (p3 || ""); }
    );
  }
  if (!replaced) {
    console.error("❌ 无法将新版本号写入 manifest.version（请检查该字段格式）");
    process.exit(1);
  }
  fs.writeFileSync(manifestPath, lines.join("\n"));
}

/**
 * 把 manifest 里的 version 递增后写回，并返回 { oldV, newV }。
 * level: "patch" | "minor" | "major"
 */
function bumpVersion(manifestPath, level) {
  const { oldV, newV } = planBump(manifestPath, level);
  writeManifestVersion(manifestPath, newV);
  return { oldV, newV };
}

/**
 * 计算 --set-version 的目标版本（不写盘）。
 * 要求目标版本合法；若低于当前版本则报错（禁止把版本号往回退导致与旧包冲突）。
 */
function planSetVersion(manifestPath, target) {
  const t = parseVersion(target);
  if (!t) {
    console.error(`❌ --set-version 非法：${target}（应为 x.y.z 形式）`);
    process.exit(1);
  }
  const lines = fs.readFileSync(manifestPath, "utf8").split(/\r?\n/);
  let idx = -1, oldV = null;
  for (let i = 0; i < lines.length; i++) {
    if (/^\s*version\s*=/i.test(lines[i])) { idx = i; break; }
  }
  if (idx === -1) {
    console.error("❌ manifest 缺少 version 字段，无法设置版本号");
    process.exit(1);
  }
  oldV = lines[idx].match(/^\s*version\s*=\s*(.+?)\s*$/i)[1];
  const cur = parseVersion(oldV);
  if (cur) {
    const cmp =
      t.major !== cur.major ? t.major - cur.major :
      t.minor !== cur.minor ? t.minor - cur.minor :
      t.patch - cur.patch;
    if (cmp < 0) {
      console.error(`❌ --set-version ${target} 低于当前版本 ${oldV}，禁止回退（会覆盖/复用旧包）`);
      process.exit(1);
    }
  }
  return { oldV, newV: formatVersion(t) };
}

/** 显式设置并写回 manifest.version */
function setManifestVersion(manifestPath, target) {
  const { oldV, newV } = planSetVersion(manifestPath, target);
  writeManifestVersion(manifestPath, newV);
  return { oldV, newV };
}

/**
 * 版本化归档：把产物「移动」到 ../releases/，文件名带版本+平台+日期+序号，
 * 绝不覆盖旧版，也不留残骸。返回最终写出的归档路径，供构建记录引用。
 *
 * 用移动而非复制的原因（golden-standards A3）：复制会在包目录 / 项目根留下同名
 * .fpk，形成两份真相源；fnpack build 的原始输出位置不是归档位置。
 *
 * 注意：releases/ 下的版本化 fpk 必须提交 Git 并推双远端留档（.gitignore 已用
 * ! 规则放行 releases/，详见文件头约定 6）。
 */
/**
 * 探测项目根（含 releases/ 的那一层）。
 *
 * fpk 项目有两种常见布局，不能一律用 path.resolve(packDir, "..")：
 *   A) 包目录在子目录下 —— <repo>/<appname>/manifest，产物应落 <repo>/releases/
 *   B) 包目录就是仓库根 —— <repo>/manifest，产物应落 <repo>/releases/
 * 布局 B 下若还拼 ".." 会把 releases/ 落到仓库外面（甚至落到父项目里），
 * 造成产物散落、留档失效。
 *
 * 判定顺序：包目录自身有 releases/ 或 .git → 它就是项目根；
 * 否则若包目录的上一层同时含该 appname 的包目录或 .git → 上一层是项目根。
 */
function resolveProjectRoot(packDir) {
  const here = path.resolve(packDir);
  const parent = path.resolve(here, "..");

  const looksLikeRoot = (d) =>
    fs.existsSync(path.join(d, ".git")) ||
    fs.existsSync(path.join(d, ".gitignore")) ||
    fs.existsSync(path.join(d, "releases")) ||
    fs.existsSync(path.join(d, "package.json"));

  if (looksLikeRoot(here)) return here;
  if (looksLikeRoot(parent)) return parent;
  return parent;
}

function archiveToReleases(packDir, fpkPath) {
  const projectRoot = resolveProjectRoot(packDir);
  const releasesDir = path.join(projectRoot, "releases");
  fs.mkdirSync(releasesDir, { recursive: true });

  const appname = path.basename(packDir);
  const version = readManifestVersion(packDir) || "0.0.0";
  const platform = guessPlatform(path.basename(fpkPath));
  const date = new Date().toISOString().slice(0, 10).replace(/-/g, "");

  let dst = path.join(releasesDir, `${appname}_${version}_${platform}_${date}.fpk`);
  let n = 1;
  while (fs.existsSync(dst)) {
    dst = path.join(releasesDir, `${appname}_${version}_${platform}_${date}_${n++}.fpk`);
  }

  // 移动优先（同一文件系统零拷贝）；跨设备时复制后删源，保证不留残骸
  try {
    fs.renameSync(fpkPath, dst);
  } catch {
    fs.copyFileSync(fpkPath, dst);
    fs.rmSync(fpkPath, { force: true });
  }
  console.log(`📦 已归档到 releases/（移动，不留残骸）: ${dst}`);

  // 清掉本次构建在包目录 / 项目根留下的中间产物（appdir/、output/、临时 tgz）
  cleanupBuildResidue(packDir, projectRoot);
  return dst;
}

/**
 * 清理 fpk 构建中间产物：appdir/、output/、*.unpacked/、未版本化的 *.fpk、临时 *.tgz。
 * 只删「可重新生成」的中间物，不删前端 dist/ 这类源码编译产物，
 * 也不删 releases/ 里的历史包（那些要保留留档）。
 */
function cleanupBuildResidue(packDir, projectRoot) {
  const residueDirNames = ["appdir", "output"];
  const residueDirPatterns = [/\.unpacked$/i];

  const removed = [];
  const strayFpk = [];

  for (const base of [packDir, projectRoot]) {
    if (!fs.existsSync(base)) continue;
    const releasesDir = path.join(projectRoot, "releases");

    let entries = [];
    try { entries = fs.readdirSync(base, { withFileTypes: true }); } catch { continue; }

    for (const e of entries) {
      const p = path.join(base, e.name);
      // releases/ 里的东西一律不碰
      if (path.resolve(p) === path.resolve(releasesDir)) continue;
      if (path.resolve(p).startsWith(path.resolve(releasesDir) + path.sep)) continue;

      if (e.isDirectory()) {
        if (residueDirNames.includes(e.name) || residueDirPatterns.some((r) => r.test(e.name))) {
          fs.rmSync(p, { recursive: true, force: true });
          removed.push(p);
        }
      } else if (e.isFile() && /\.fpk$/i.test(e.name)) {
        strayFpk.push(p);
      } else if (e.isFile() && /\.tgz$/i.test(e.name)) {
        // fnpack 打包时的内层 tar（未版本化的中间物）—— 可再生，直接清。
        // releases/ 里的历史包不受影响（上面已跳过 releases/）。
        fs.rmSync(p, { force: true });
        removed.push(p);
      }
    }
  }

  if (removed.length) {
    console.log(`🧹 已清理可再生的构建中间目录（产物只应留在 releases/）:`);
    for (const p of removed) console.log(`   - ${p}`);
  }
  if (strayFpk.length) {
    console.log(`⚠️  以下 fpk 落在 releases/ 之外，请按 <appname>_<version>_<platform>_<YYYYMMDD>[_n].fpk`);
    console.log(`   命名移进 releases/（移动，别删——它们是回滚素材）:`);
    for (const p of strayFpk) console.log(`   - ${p}`);
  }
}

/**
 * 把本次构建追加到 ../releases/build-log.json，保证每一个 fpk 安装包可追溯。
 */
function appendBuildLog(packDir, { appname, version, platform, fpkFile, note }) {
  // 用 resolveProjectRoot 而非 packDir/.. —— 布局 B（包目录就是仓库根）下
  // 后者会把 releases/ 拼到仓库外面，build-log 落到别处、留档失效
  const releasesDir = path.join(resolveProjectRoot(packDir), "releases");
  fs.mkdirSync(releasesDir, { recursive: true });
  const logPath = path.join(releasesDir, "build-log.json");

  let log = [];
  if (fs.existsSync(logPath)) {
    try { log = JSON.parse(fs.readFileSync(logPath, "utf8")); } catch { log = []; }
  }

  let commit = "";
  try {
    commit = execFileSync("git", ["rev-parse", "--short", "HEAD"], {
      cwd: path.join(packDir, ".."),
      stdio: ["ignore", "pipe", "ignore"],
    }).toString().trim();
  } catch { /* 非 git 仓库或命令不可用，忽略 */ }

  log.push({
    ts: new Date().toISOString(),
    appname,
    version,
    platform,
    fpk: path.basename(fpkFile),
    commit: commit || null,
    note: note || "",
  });

  fs.writeFileSync(logPath, JSON.stringify(log, null, 2));
  console.log(`📝 已写入构建记录: ${logPath}`);
}

/**
 * 检查 git tag 是否已存在（版本号与 tag 强绑定用）。
 * 非 git 仓库 / 没有 git 命令时返回 false，不阻塞构建。
 */
function gitTagExists(tag) {
  try {
    const out = execFileSync("git", ["tag", "--list", tag], {
      cwd: ROOT, stdio: ["ignore", "pipe", "ignore"],
    }).toString().trim();
    return out.length > 0;
  } catch {
    return false;
  }
}

/**
 * 打注解 tag（--tag 用）。已存在则跳过——构建前的碰撞检查会先拦一道。
 * 返回是否成功；打 tag 失败不影响已产出的 fpk，只警告。
 */
function createAnnotatedTag(tag, fpkName) {
  try {
    execFileSync("git", ["tag", "-a", tag, "-m", `release ${tag} (fpk: ${fpkName})`], {
      cwd: ROOT, stdio: ["ignore", "pipe", "ignore"],
    });
    console.log(`🏷️  已打 tag: ${tag}`);
    console.log(`   ⚠️ tag 指向当前 HEAD（尚未包含本次 manifest 递增改动）；`);
    console.log(`      若发版 commit 在此之后提交，执行 git tag -f ${tag} 可把 tag 移到最终提交。`);
    return true;
  } catch (e) {
    console.error(`⚠️  打 tag 失败（不影响已产出的 fpk，请手动 git tag -a ${tag}）: ${String(e.message).split("\n")[0]}`);
    return false;
  }
}

function build(packDir, opts) {
  const dir = path.resolve(ROOT, packDir);

  if (!fs.existsSync(dir)) {
    console.error(`❌ 包目录不存在：${dir}`);
    process.exit(1);
  }

  const manifestPath = path.join(dir, "manifest");
  if (!fs.existsSync(manifestPath)) {
    console.error("❌ 找不到 manifest，无法递增版本号（fpk 打包前必须先有 manifest）");
    process.exit(1);
  }

  // 1) 先计算并校验新版本（不写盘）
  const bump = opts.setVersion
    ? planSetVersion(manifestPath, opts.setVersion)
    : planBump(manifestPath, opts.bump);

  // 1b) 版本号与 Git tag 强绑定：v<新版本号> 已存在 = 该版本发过，禁止复用。
  //     放在写回 manifest 与 requireFnpack 之前：失败构建不消耗版本号。
  const tag = `v${bump.newV}`;
  if (gitTagExists(tag)) {
    console.error(`❌ Git 已存在 tag ${tag}——该版本已发版过，版本号禁止复用。`);
    console.error(`   请换更高版本重新构建：--bump minor / --bump major / --set-version X.Y.Z`);
    process.exit(1);
  }

  // 1c) 校验通过，写回 manifest —— 每个 fpk 都带唯一新版本
  writeManifestVersion(manifestPath, bump.newV);
  console.log(`🔖 版本号 ${bump.oldV} → ${bump.newV}（已写回 manifest，禁止复用旧版本号）`);

  // 1d) 版本同步 → 编码统一 → 阻断式结构门禁（A3 / A5 / A7 / F9）
  runStep([process.execPath, "scripts/sync-version.mjs"], "同步版本号到后端 / compose / README / package.json");
  runStep([process.execPath, "scripts/normalize-encoding.mjs"], "统一 UTF-8 无 BOM + LF");
  runStep([process.execPath, "scripts/check-package.mjs"], "打包结构门禁（阻断式）");

  // 2) 用便携 fnpack 打包
  const fnpack = requireFnpack();
  console.log(`🔨 用便携 fnpack 打包: ${dir}`);
  // 用 execFileSync（而非 execSync 拼字符串）：路径含空格/中文也不会被拆坏
  execFileSync(fnpack, ["build", "--directory", dir], { stdio: "inherit" });

  // 3) 找本次 fnpack 新产出的 .fpk（包目录内优先，其次项目根；releases/ 里的历史包不算）
  const projectRoot = path.resolve(dir, "..");
  const releasesDir = path.join(projectRoot, "releases");
  const candidates = [];
  for (const base of [dir, projectRoot]) {
    let entries = [];
    try { entries = fs.readdirSync(base, { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      if (!e.isFile() || !e.name.endsWith(".fpk")) continue;
      const p = path.join(base, e.name);
      if (path.resolve(p).startsWith(path.resolve(releasesDir))) continue;  // 历史包跳过
      candidates.push(p);
    }
  }
  candidates.sort(
    (a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs
  );
  const target = candidates[0];

  if (target) {
    const size = (fs.statSync(target).size / 1024).toFixed(1);
    console.log(`\n✅ 产物: ${target}  (${size} KB)`);
    console.log(`   查包内容: tar -tzf "${target}"`);
    console.log(`   解包断言: node scripts/build-fpk.js --unpack "${target}"`);

    // 4) 强制归档到 releases/：移动（不留残骸）+ 版本化命名 + 不覆盖历史
    const dst = archiveToReleases(dir, target);
    // 4b) 签名完整性守卫：checksums.json 必须与包内实际字节一致。
    //     禁止在签名后改动任何文件内容 —— checksums 连 app.tgz 本身都记录了哈希。
    //     编码与结构门禁已在签名前的 normalize-encoding.mjs / check-package.mjs 完成。
    const integrityCheck = `
import hashlib, json, sys, tarfile
fpk = sys.argv[1]
with tarfile.open(fpk, "r:gz") as t:
    sums = json.loads(t.extractfile("META-INF/checksums.json").read())
    rec = {x["path"]: x["sha256"] for x in sums["files"]}
    bad = []
    for n in rec:
        try:
            if hashlib.sha256(t.extractfile(n).read()).hexdigest() != rec[n]:
                bad.append(n)
        except Exception:
            bad.append(n + "(missing)")
    if bad:
        sys.exit("签名包校验和不一致: " + ", ".join(bad))
    print("签名完整性 OK：%d 项 checksums 全部匹配" % len(rec))
`;
    execFileSync(PY, ["-c", integrityCheck, dst], { cwd: ROOT, stdio: "inherit" });

    // 4c) Windows 上 fnpack 把 tar 头统一写成 0666，cmd/* 无执行位则 fnOS 起不来。
    //     实测：只改外层 cmd/* 的 mode、文件字节原样写回，16 项 checksums 仍全部匹配；
    //     旧的 finalize-fpk.py 会重压内层 app.tgz，必然破坏该哈希，不可用于签名包。
    runStep([PY, "scripts/fix-fpk-permissions.py", dst], "执行位修补与签名复核");
    // 5) 写入可追溯构建记录
    appendBuildLog(dir, {
      appname: path.basename(dir),
      version: readManifestVersion(dir) || "0.0.0",
      platform: guessPlatform(path.basename(target)),
      fpkFile: dst,
      note: opts.note,
    });
    // 6) 同步留档提醒：版本化 fpk 与构建记录必须提交 Git 并推双远端（只提醒、不自动提交）
    const builtVersion = readManifestVersion(dir) || "0.0.0";
    // 分支名以实况为准，不能写死 main —— 本项目实际分支是 master，写死会把人带沟里。
    let branch = "<当前分支>";
    try {
      const b = execFileSync("git", ["branch", "--show-current"], { cwd: ROOT, encoding: "utf8" }).trim();
      if (b) branch = b;
    } catch { /* 非 Git 仓库时保留占位符 */ }
    console.log(`\n🗄️  版本化 fpk 同步留档（只落 releases/、盘上不覆盖、git 里也留档）:`);
    console.log(`   git add releases/`);
    console.log(`   git commit -m "v${builtVersion}: <本次改动>"`);
    console.log(`   git tag -a v${builtVersion} -m "release v${builtVersion}"   # 版本号与 tag 强绑定，勿换号`);
    for (const r of listRemotes(ROOT)) {
      console.log(`   git push ${r} ${branch} --tags`);
    }
    console.log(`   # tag 推到 GitHub 后，CI 会把本版产物发到三平台「发行版」（fpk + 插件 zip）`);

    // 7) --tag：构建成功后自动打注解 tag，发版 tag 与包内版本号永远一致
    if (opts.tag) {
      createAnnotatedTag(tag, path.basename(dst));
      for (const r of listRemotes(ROOT)) {
        console.log(`   git push ${r} ${tag}   # 推送 tag 到远端 ${r}`);
      }
    }
  } else {
    console.error(`❌ 没找到构建产物 .fpk，请检查 fnpack build 是否成功`);
    process.exit(1);
  }
}

/** 极简参数解析：提取 --unpack / --bump / --set-version / --message / --tag 与位置参数 */
function parseArgs(argv) {
  const opts = { bump: "patch", setVersion: null, note: "", packDir: "myapp", unpack: null, tag: false };
  const consumed = new Set();
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--unpack") { opts.unpack = argv[i + 1]; consumed.add(i); consumed.add(i + 1); }
    else if (a === "--bump") { opts.bump = (argv[i + 1] || "patch").toLowerCase(); consumed.add(i); consumed.add(i + 1); }
    else if (a === "--set-version") { opts.setVersion = argv[i + 1]; consumed.add(i); consumed.add(i + 1); }
    else if (a === "--message") { opts.note = argv[i + 1] || ""; consumed.add(i); consumed.add(i + 1); }
    else if (a === "--tag") { opts.tag = true; }
  }
  const positional = argv.filter((_, i) => !consumed.has(i));
  if (opts.unpack === null && positional.length) opts.packDir = positional[0];
  if (!["major", "minor", "patch"].includes(opts.bump)) {
    console.error(`❌ --bump 取值非法：${opts.bump}（应为 major / minor / patch）`);
    process.exit(1);
  }
  return opts;
}

const opts = parseArgs(process.argv.slice(2));
if (opts.unpack !== null) {
  unpack(opts.unpack);
} else {
  build(opts.packDir, opts);
}
