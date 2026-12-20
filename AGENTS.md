# AGENTS.md · kwinklineup（片单）项目约定

> 项目群统一规则（元铁律 / 默认授权 / 真机验证 / Git 双远端 / 产物留档）见
> `E:\Project\FN\AGENTS.md`，与本文件冲突时**以项目群规则为准**。
> 本文件只记录本项目特有、且不会影响用户可观测行为的约定。

## 1. 项目边界（不可越界）

- **只维护元数据**：标题、类型、年份、导演/演员、简介、封面链接、资料链接、标签。
- **禁止**上传、存储、抓取、播放任何 mp4/mp3 等真实媒体文件；封面/资料链接只是 URL 字符串。
- **允许外部元数据数据源**（2026-11-09 用户明确放宽原「不接外部 API」边界）：
  只做影视元数据检索 / 一键补全 / **刷新已有条目**；取舍以「免费 + 可用性」优先，
  合规状态不作为筛选条件，允许第三方爬虫镜像与自建反代；
  **仍禁止播放链接类接口与任何真实媒体文件**。
  依据 `docs/RESEARCH.md` §9，设计见 `DESIGN.md` §8 / §9，使用与申请指引见 README「外部数据源」。
- 不做日历、通知、导入导出、播放进度同步。

## 2. 技术约束

- 后端 `kwinklineup/app/server/*.js` 只用 Node 内置模块，**零 npm 依赖**。
  引入任何依赖/技术栈属于「功能方案抉择」，必须先问用户。
- 外部数据源凭证只存 `DATA_DIR/metadata-sources.json`（独立文件、原子写、尽力 0600），
  不进 `lineup.json`、不进前端（只回显掩码）、不进日志 / `.fpk` / Git；
  所有外部请求由服务端代理发起，前端 CSP `connect-src 'self'` 不允许直连外部。
- 数据存 `DATA_DIR/lineup.json`，单进程原子写；损坏时拒绝启动，绝不静默重置。
- **fpk 容器网络（1.0.20，应用中心审核红线）**：`app/docker/docker-compose.yaml` 必须
  `network_mode: bridge` 复用 Docker 内置 bridge，**禁止声明 `networks` / `ipam` / `subnet`**
  —— 不写 network_mode 时 compose 会自动建 `<项目名>_default` 自定义 bridge，
  额外占用网段会被审核驳回。本形态对外只有 `${TRIM_APPDEST}/app.sock` 一个 Unix Socket，
  无入站端口、无容器间互访，独立网络没有必要性；`scripts/check-package.mjs` 已加阻断式断言。
  `deploy/` 两份 compose 属独立 Docker 形态（不进 fpk），不受此条约束。
- 前端无构建步骤，`app/www/` 即产物；`<base href>` 由服务端注入，页内 API 一律相对路径。
- 网关身份 `X-Trim-*` 只在 `GATEWAY_PREFIX` 已设置（Unix Socket 形态）时才可信；
  独立 Docker 的 TCP 入口必须完全忽略这些头，只认 Bearer。
- **刷新已有条目**（1.0.5）：`metadata-refresh.js` 是纯函数核心（不访问网络 / 不碰 Store），
  便于离线单测；`GET sources/refresh/plan` 只按权限算清单、**不发外部请求**；
  `POST items/:id/refresh` 由服务端重新检索 + 拉详情，**绝不信任前端回传的元数据字段**；
  只用当前 `active` 且 `enabled` 的源，写入前再跑一次 `validateItem`；
  前端逐条串行调用，单条失败不影响其它条目。策略与契约见 `DESIGN.md` §9。
- **前端 UI（1.0.6）**（用户拍板「亮暗双主题 + 结构重构」）：`app/www/` 保持零构建、零外部依赖；
  颜色一律走 `:root` / `[data-theme="dark"]` 同名 CSS 变量，组件里不写死色值；
  图标只用 `app.js` 的 `ICONS` 内联 SVG（不用 `<use href="#id">`，动态 `<base href>` 会让片段引用失效）；
  不引外部字体 / 图标库、不加内联脚本、不放宽 CSP；主题偏好键 `kwinklineup.theme` 存 `localStorage`、
  未手动选过时跟随系统主题，不写进 `lineup.json`、不随账号同步；
  操作层必须同时支持 `:hover` 与 `:focus-within`，触屏 `@media (hover: none)` 常驻；
  新增 `data-action` 必须同步加 switch case（现共 37 个）。设计契约见 `DESIGN.md` §10。
- **封面与点击（1.0.7）**：示例数据封面是 `seed.js` 的 `placehold.co` 占位文字图，
  **不是**电影海报，也不是「豆瓣源没有封面数据」；真实海报只在刷新 / 导入后写入 `cover_url`。
  服务端 `baseHeaders()` 已有 `Referrer-Policy: no-referrer`，4 处外部封面 `<img>`
  仍必须显式写 `referrerpolicy="no-referrer"`（防反向代理覆盖响应头），不得放宽 CSP；
  豆瓣 URL 的 `sa_cv` / `sa_ct` 签名必须原样保留（剥掉只回 12 字节占位 PNG）。
  `.cover-wrap` 是 `data-action="item-detail"` 的 `role="button" tabindex="0"` 区域，
  新增内部元素时别破坏 `closest('[data-action]')` 的优先级（浮层按钮须先命中自身）。
- **封面 URL 优先级与批量采用（1.0.8，归因更正）**：豆瓣返回两类封面，
  `normalizeDoubanDetail()` 必须优先保留检索命中的 `qnmob3-sign…?sa_cv=…` 签名 URL
  （`hit.coverUrl || d.cover_url || d.pic.large`），详情的 `imgN.doubanio.com` 静态值
  只在检索无封面时兜底——静态 URL 在浏览器无 Referer 返回 418、本地 Referer 403，
  写进库就显示不出来；`Referrer-Policy` / `referrerpolicy` 都救不了，
  别再当成根因或修复手段（1.0.7 曾错误地把防盗链整体撤回，已更正，见 `docs/RESEARCH.md §10.4`）。
  每次刷新会重新签发 URL；存量静态 URL 需重跑一次刷新改写。
  刷新弹窗的 `refresh-accept-all` 把剩余 ambiguous 按 `candidates[0]` 自动写入，
  无候选计 `skipped` 并继续；单个 `refresh-pick` 与批量路径共用 `writeConfirmed()`、
  推进统一走 `advanceRefresh()`，改状态机时必须保证「点单个采用后继续下一条」。

## 3. 版本与产物

- 版本唯一事实来源 = `kwinklineup/manifest` 的 `version`；由 `scripts/build-fpk.js` 递增，
  `scripts/sync-version.mjs` 同步到 `version.js` / 三份 compose / `package.json` / README。
  禁止手改版本号、禁止复用旧版本。
- `.fpk` 唯一落点 = 仓库根 `releases/`，命名 `<appname>_<version>_<platform>_<YYYYMMDD>[_n].fpk`。
- `npm run build:fpk` 会依次跑：版本递增 → 版本同步 → 编码统一 → **阻断式结构门禁**
  → fnpack → 归档 → **产物字节级修补 + 回读自检** → build-log。
- 官方扩展门禁 `python scripts/check_fpk_package.py kwinklineup` 单独运行；
  它包含「关于与仓库地址」检查（B7），本项目该检查已通过。

## 🔺 0-E. 产物唯一落点（与铁律 0、0-B、0-C、0-D 同层）

**所有「最终打包产物」只能落在项目自己的 `releases/` 里，其余目录一律不留最终包。**

**「最终打包产物」= 能直接交给用户安装 / 上传 / 分发的成品包**，共三类：

| 类别 | 典型文件 | 唯一落点 |
| --- | --- | --- |
| 应用安装包 | `*.fpk` | `<项目根>/releases/` |
| 浏览器插件分发包 | `*-chrome.zip` / `*-edge.zip` / `*-firefox.zip` | `<项目根>/releases/` |
| 容器镜像归档 | `*.oci.tar` / `*.tar`（docker save 输出） | `<项目根>/releases/` |

**✅ 必须做的：**
- **一律不得留在**项目根目录、包目录（`myapp/`）、`dist/`、`build/`、`extension/dist/`、
  插件各子目录的 `dist/`、家目录 / 桌面 / 下载目录或任何全局临时目录。
- **归档用「移动」而非「复制」** —— 搬进 `releases/` 后原处不留同名残骸，
  杜绝双份真相源（同一个包在两处、版本对不上是排障最耗时间的坑）。
- **命名带版本 + 日期**（`<name>_<version>_<target>_<YYYYMMDD>[_n]`），
  同日同版本追加 `_n`，**绝不覆盖**。
- **插件 zip 与 fpk 同等对待** —— 插件包不是「副产物」，它同样是最终交付物：
  必须进 `releases/`、必须 Git 留档、必须写进 `build-log.json`。
- **`.gitignore` 必须放行 `releases/` 下的成品包**（`!releases/**/*.zip` 等），
  否则「盘上有、git 里没有」= 等于没留档，换台机器 clone 下来就找不到。
- **构建脚本负责整条链路**：产出 → 立即移动到 `releases/` → 记 `build-log.json` →
  清理原处残骸。**不依赖人工事后拷贝。**

**✅ 不误伤源码编译产物**：前端 `dist/`、插件解包目录 `extension/dist/chrome/` 这类是
**构建输入**，留在原处、按 `.gitignore` 忽略即可，**不算违规**。
**判据一句话：「这个文件能不能直接发给用户装？」** 能 → 最终包，必须进 `releases/`；
不能（还要编译 / 解压 / 上传才成包）→ 编译产物，留在原地无妨。

**❌ 禁止：**
- **禁止把最终包留在 `dist/`、插件 `dist/`、项目根或包目录。**
- **禁止用「复制」代替「移动」。**
- **禁止只产出不归档** —— 插件包停在 `dist/` 而该目录被 `*.zip` 排除，
  等于这个包**从未被留档**，任何人 clone 仓库都拿不到。
- **禁止靠 `.gitignore` 藏最终包** —— 忽略规则只用来挡编译产物，不用来挡最终交付物。

**落地检查**：`scripts/check_fpk_package.py`（或 `tools/check_fpk_package.py`）的落点检查
覆盖 `.fpk` / `.tgz` / 插件 `.zip` / 镜像 `.tar`，发现 `releases/` 之外有最终包即报 ERROR。

**判定口诀：**

> **「能直接发给用户的包，一律回 `releases/`；发不出去的编译产物，才可以留在原地。」**

---

## 🔺 0-F. 发行版发布纪律（与铁律 0、0-B、0-C、0-D、0-E 同层）

**打包完成必须能「一键发发行版」：产物自动挂到三平台「发行版」页面，幂等、令牌不入库。**

**tag ≠ 发行版** —— tag 是指针，用户实际下载的是发行版页面上的附件。
**只打 tag 不发发行版，等于把包留在没人拿得到的地方。**

**标准链路**：

```
构建（版本自动递增，产物落 releases/）
  → 打注解 tag（版本号与 tag 强绑定）
  → 推 tag 到各远端
  → 创建发行版 + 上传附件（GitHub / Gitee / GitCode）
```

**触发方式：本地一键入口**（`node scripts/release.mjs`，见铁律 0-G）。
**本项目群不走 CI 发布路线** —— 不需要 Actions、不需要配 Secrets。

**✅ 必须做的：**

- **平台覆盖**：至少 GitHub + Gitee（国内下载入口），有 GitCode 则一并。
- **附件范围**：`.fpk` 应用安装包 **与** 浏览器插件分发 zip，缺一不可。
- **幂等**：发行版已存在 → 复用并补齐缺失附件；同名附件 → 跳过不覆盖。**重跑必须安全。**
- **令牌来源**：只从环境变量 / 用户级令牌文件读，**绝不写进仓库、文档、提交记录、日志**。
- **预演**：发布前先跑 `--dry-run` 确认附件清单与平台映射，失败即中止 —— 不发半成品。
- **体积预检**：发布前校验附件体积（GitHub 单件 2GiB、Gitee 单件 100MB、仓库总额 1GB）。
- **失败可见**：平台返回的原始错误必须打出来，**不许把「上传失败」说成「已发布」**。

**❌ 禁止：**

- **禁止把 tag 当成发行版** —— 用户不会 clone 仓库翻 `releases/`。
- **禁止把令牌写进仓库 / 提交信息 / 文档 / 日志。**
- **禁止覆盖同名附件** —— 已发布的包被换掉是严重事故。
- **禁止只在 GitHub 发** —— 国内用户从 Gitee 下载。
- **禁止只发 fpk 不发插件 zip** —— 插件是独立交付物。
- **禁止不做 dry-run 就直接发。**

**三平台 API 差异必须各自适配**（别想当然，形状不一样）：

| 平台 | 建发行版 | 传附件 | 认证 |
| --- | --- | --- | --- |
| GitHub | `POST /repos/{o}/{r}/releases` | `POST https://uploads.github.com/.../assets?name=` | `Authorization: Bearer` |
| Gitee | `POST /api/v5/repos/{o}/{r}/releases` | `POST .../releases/{id}/attach_files`（multipart，`file`） | `access_token` query |
| GitCode | `POST /api/v5/repos/{o}/{r}/releases` | **两段式**：`GET .../releases/{tag}/upload_url` → `PUT` | `access_token` query |

**落地做法**：

- `scripts/release.mjs` —— 一键入口（提交 → 打 tag → 推 tag → 发三平台发行版），见铁律 0-G。
- `scripts/publish-release.mjs` —— 平台无关的发布脚本（owner/repo 从 `release.config.json`
  或环境变量取；附件从 `releases/` 按版本推断，fpk 按应用版本筛、插件 zip 按插件版本筛）。
- `scripts/release-tokens.mjs` —— 令牌读写（用户级文件 + 环境变量优先）。
- **不使用 CI**（无 `.github/workflows/`，不需要 Actions Secrets）。

**判定口诀：**

> **「tag 是指针，发行版才是货架；包进不了货架，用户就拿不到货。」**

---

## 🔺 0-G. 本地一键发三平台（与铁律 0、0-B、0-C、0-D、0-E、0-F 同层）

**发版不该是一串需要人记的手工命令 —— 一条命令走完提交 → 打 tag → 推 tag → 发三平台发行版。**

**标准入口**：`node scripts/release.mjs`

**令牌存用户级目录，不进项目**：

| 项 | 值 |
|---|---|
| 位置 | `~/.workbuddy/credentials/fpk-release/tokens.enc（Windows DPAPI 加密）` |
| 理由 | 令牌是**账号级**的（一个账号管多个项目），不是项目级 |
| 安全 | 项目内不可能被 git 收进去；不写进仓库 / 文档 / 提交记录 / 日志 |
| 读取优先级 | 环境变量 > 令牌文件（本地发版用令牌文件；环境变量可临时覆盖） |
| 写入命令 | `node scripts/release.mjs --set-token gitee <令牌>` |
| 查看状态 | `node scripts/release.mjs --show-tokens`（不显示内容，只显示来源与长度） |

**常用开关**：

| 开关 | 作用 |
|---|---|
| `--dry-run` | 只预演，不做任何实际改动 |
| `--no-commit` | 不自动提交 |
| `--no-push` | 不推 tag |
| `--no-publish` | 只提交与推 tag，不发发行版 |
| `--platform <p>` | 只发一个平台 |
| `--tag <tag>` | 指定 tag（默认按 manifest 版本推算） |
| `--yes` | 跳过交互确认 |

**✅ 自动提交必须带安全护栏**：

- 工作区里若存在「**文件被删除**」状态的项 —— 那是别的流程留下的删除意图，
  **本次发布不得把它们一起提交**。
- 理由：提交即从 Git 历史移除，且**未必有备份**（实测某项目 39 项旧归档删除只有 3 项有备份）。
  这类操作必须由用户单独拍板，不能被发版流程顺手带走。
- 实现要点：**不能**用「先 `git add -A` 再 `git reset -- <path>`」——
  reset 撤的是「暂存的修改」，对已暂存的删除不起作用（实测：删除照样被提交）。
  正确做法：逐个 add 非删除项，删除项用 `git rm --cached` 移出索引并 `git checkout` 恢复文件。

**其他必须处理的现实约束**：

- **git 身份兜底**：注解 tag 需要 committer 身份，仓库没配 `user.name`/`user.email` 时
  `git tag -a` 直接失败。脚本用**仓库级**兜底身份（不动全局配置）。
- **令牌缺失不该拦住提交**：令牌只影响「发发行版」那一步。
  提交与打 tag 照常执行，最后一步才报「没有可用令牌」。
- **不许谎报成功**：全部平台被跳过时，退出码用 **3**（区别于 1 = 有平台失败），
  调用方据此判定「一个发行版都没建」。

**判定口诀：**

> **「发版一条命令，令牌不进项目，删除不进提交。」**

---

## 🔺 0-H. 开发完直接发三平台（与铁律 0、0-B、0-C、0-D、0-E、0-F、0-G 同层）

**开发完成的标志不是「代码写完」，而是「用户能下载到这一版」。**
本地一键发布已就绪（`node scripts/release.mjs`），**不要停在「代码写完、等你发版」**。

**标准收尾链路**（一次开发做完，直接走完）：

```
构建（版本自动递增，产物落 releases/）
  → 提交 + 打 tag
  → 推 tag 到所有远端
  → 发三平台发行版（GitHub / Gitee / GitCode）
```

**执行方式**：

```bash
node scripts/release.mjs --dry-run     # 先预演，确认附件与平台映射
node scripts/release.mjs --yes         # 提交 → 打 tag → 推 tag → 发三平台
```

**✅ 应当直接执行、不要停下来问**：

- 构建成功且版本号已递增 → 直接跑一键发布
- 幂等重跑（补传缺失附件）→ 直接跑
- 令牌已配置 → 直接跑

**❌ 必须先停下来报告的**：

- **某个平台缺令牌** → 该平台会跳过。此时**明确报告「哪几个平台发了、哪几个没发」**，
  不得说成「已发布三平台」。
- **平台返回错误**（如 GitCode 401）→ **原始错误如实转述**，附上处置指引。
- **工作区有「文件被删除」状态的项** → 已被安全护栏自动排除；
  **明确告诉用户「这 N 项删除没有跟着提交，需要你单独拍板」**。
- **附件体积超平台上限** → 报告具体文件与上限值，不硬发。

**发布后必须验证（不是「命令没报错」就算完）**：

1. **匿名**读回发行版元数据（不带任何令牌）
2. **匿名**下载每个附件，与仓库正本**比对 sha256**
3. 插件 zip 另看：条目数 / `manifest.json` 在根 / 压缩包完整性
4. **重跑一次**验证幂等（发行版数量不变、附件数不变）

**发版是「对外发布」，但它属于本条授权范围**（用户 2026-12-09 明确要求：
「后续开发完你就直接执行本地一键发三平台」）。
**默认放行 ≠ 免验证** —— 上面的发布后验证是强制的。

**若某平台令牌缺失**：Gitee 令牌已配置，可正常发；
GitHub 需 **PAT**（`repo` + `workflow` 权限）；
GitCode 需 **AtomGit 用户访问令牌**（`atomgit.com/setting/token-classic`）——
git 能用的个人访问令牌在 API 层会 401，两者不是同一种凭证。

**判定口诀：**

> **「开发完成的标志，是用户能下载到这一版。」**

---

## 🔺 0-I. releases/ 只保留最新版本（与铁律 0、0-B~0-H 同层）

**仓库内 releases/ 目录只保留每个应用/插件的最新版本包，历史版本不留仓库。**

- **fpk 应用**：按应用名分组，只留版本号最高的那一个（如 `omnioffice` 只留 1.0.49）。
- **插件 zip**：按「插件名 + 目标浏览器」分组，每组只留最高版本（同版本保留带日期戳的）。
- **旧品牌归一**：kwinkmater→kwinkstock、fnosvault→kwinkvault，避免同应用留两条线。
- **元数据不动**：build-log.json / CHECKSUMS.txt 是完整历史追溯记录，**不得删改**，
  里面引用旧版本包名是正常的，不影响「只留最新包」。
- **发行版不受影响**：附件在平台侧独立存储；清理只动仓库内 releases/ 的历史包，
  当前发行版引用的最新包一律保留。

**执行方式**：发版链路已内置——`node scripts/release.mjs` 在**发布成功后**自动清理
（`--no-prune` 可跳过）；也可单独运行 `node scripts/prune-releases.mjs --apply`。
清理前先 dry-run：`node scripts/prune-releases.mjs` 看清单。

**铁律**：每次构建/发版后 releases/ 必须满足「每个应用/插件仅最新一版」；
不得手工把旧包重新加回仓库。

---

## 🔺 0-K. Docker Hub 镜像同步（本项目落地）

> 完整规则见上级 `FN/AGENTS.md` 铁律 0-K（0-J 亦见上级），本节只列本项目事实，不抄全文。

| 项 | 值 |
|---|---|
| 镜像 | `kwink/kwinklineup`（独立部署 compose 用 `kwink/kwinklineup:latest`） |
| 架构 | `linux/amd64` + `linux/arm64`；`scripts/publish-image.sh` **默认双架构**（2026-12-20 脚本改造） |
| 版本来源 | `kwinklineup/manifest` 的 `version` |
| 发布入口 | `bash scripts/publish-image.sh`（默认双架构构建 + 推 `<版本>` 与 `latest`） |
| 校验 | 脚本内置：`docker manifest inspect` 断言两架构齐全 + 版本/latest 的 index digest 必须相同 |

- **builder 固定 `fn-push`（2026-12-21 定稿）**：本机只此一个 docker-container builder，同时构建
  `linux/amd64` + `linux/arm64`；`scripts/publish-image.sh` 的 `BUILDX_BUILDER` 默认值就是 `fn-push`。
  **不要再按项目或架构新建 builder**。它的 `buildkitd.toml` 含 `[dns] nameservers`
  （223.5.5.5 / 119.29.29.29 / 180.76.76.76）与 docker.io mirrors（docker.fnnas.com / docker.1ms.run），
  **创建时固化 —— 改配置只能 `docker buildx rm fn-push` 后按新配置重建**。
- **构建必须 `--network host`**：不加会因 buildkit 容器网络质量差导致 apt 类构建失败（实测 `exit 100`）。
- **合成 index + 回读验证通过后删本地中间镜像** `:<版本>-amd64` / `:<版本>-arm64`
  （曾把 Docker 数据盘顶到 89.83GB，清理后降到 17.30GB）；`--keep-intermediate` 可跳过；
  **只删本机，远端分架构 tag 保留**；删前先判断镜像存在，不得因不存在而报错退出。
- **2026-12-20 已补推 1.0.20 双架构**：`1.0.20` 与 `latest` 同一 index digest
  `sha256:4d440bbe…`，平台 `linux/amd64` + `linux/arm64`（匿名回读核对）。
  分架构 tag `1.0.20-amd64` / `1.0.20-arm64` 保留作为来源凭证。
- **脚本已改造为双架构（2026-12-20）**：`scripts/publish-image.sh` 现在是
  「分架构 `--load` 构建（amd64 / arm64，带 `--network host`）→ CLI 分别 push `:<版本>-<arch>`
  → `buildx imagetools create` 同时产出 `<版本>` 与 `latest`」。
  - 默认双架构 + 推送；`--single-arch [amd64|arm64]` 是显式单架构快速出口（会让 `latest` 降级）。
  - `--dry-run` 只打印命令；`--no-push` 只构建。已发布版本默认禁止覆盖（`--allow-overwrite` 才放行）。
  - 任一架构失败立即非零退出，不进合成步骤，`latest` 不会被指向残缺镜像。
- `scripts/release.mjs` 第 6 步已接入该脚本（`--no-image` 可跳过）；镜像失败则整次发版返回非零。

---

## 4. 仓库地址（2026-11-14 已落位）

按项目群铁律，**绝不臆造、绝不跨项目复用仓库 URL**。本项目专属地址（用户提供、
以 `git remote -v` 为唯一事实来源）：

| 远端 | 用途 | 文档 HTTPS 地址 | git remote（SSH 部署密钥） |
|---|---|---|---|
| `origin` | Gitee 主远端 | `https://gitee.com/cool_fashion_palace_2514978304/kwinklineup.git` | `git@gitee.com:cool_fashion_palace_2514978304/kwinklineup.git` |
| `mirror` | GitCode 镜像 | `https://gitcode.com/qq_38832318/kwinklineup.git` | `git@gitcode.com:qq_38832318/kwinklineup.git` |

- 文档 / 应用「关于」页展示 HTTPS 可点击地址（门禁 B7 正则要求）；
  `git remote` 按项目群 `AGENTS.md §2`「URL 不含 token 明文、一律走 SSH」用 `git@host:...`。
- 落位命令：`node scripts/set-repo-urls.mjs --gitee <Gitee URL> --gitcode <GitCode URL>`，
  同步 README 表格、`app/server/repo-links.js` 与 git 双远端；**不执行 push**。
- 发版流程：`commit → tag v<version> → git push origin <branch> --tags → git push mirror <branch> --tags`。

## 5. 验证分工

- 我（开发侧）负责：单测、API 冒烟（含负向断言）、协议级冒烟、浏览器 E2E、打包门禁。
- 真机（fnOS 装机、启停、桌面打开、局域网 IP 访问）由客户执行，
  逐项清单见 `docs/VERIFICATION.md`。禁止把「本地测过了」当作真机通过。
