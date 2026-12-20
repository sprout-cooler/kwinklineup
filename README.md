# 片单 · kwinklineup

**当前版本：1.0.20**

一个只维护**元数据**的家庭影视片单应用：收藏和管理电影、剧集、纪录片、动画的标题、类型、年份、导演/演员、简介、封面链接、资料链接与标签。

> 🚫 **项目边界**：不上传、不存储、不抓取、不播放任何 mp4/mp3 等真实媒体文件。
> 封面链接与资料链接只是 URL 字符串，服务端从不请求它们；前端图片加载失败时降级为 CSS 占位块。

功能：片单创建/编辑/删除、影视条目管理、按类型/年份/标签/状态筛选与排序、家庭多用户与共享片单、协作者权限、每位成员私有的「待看/已看」+ 评分 + 影评（保留所属用户与记录时间）、基础数据校验、示例元数据、亮 / 暗双主题与海报优先的现代界面。

---

## 更新说明

| 版本 | 日期 | 变更要点 |
|---|---|---|
| 未发布（工具链） | 2026-12-20 | `scripts/publish-image.sh` **改为默认双架构**：分架构 `--load` 构建（`linux/amd64` + `linux/arm64`，带 `--network host`）→ 分别推 `:<版本>-<arch>` → `buildx imagetools create` 合成 `<版本>` 与 `latest`（同一 index digest）→ `docker manifest inspect` 回读断言。新增 `--dry-run` / `--no-push` / `--single-arch` / `--allow-overwrite`；已发布版本默认拒绝覆盖；任一架构失败立即非零退出，`latest` 不会被降级成残缺镜像。`scripts/release.mjs` 发版链路已接入（`--no-image` 跳过） |
| 未发布（镜像） | 2026-12-20 | 官方 Docker 镜像补推为**双架构**：`kwink/kwinklineup:1.0.20` 与 `latest` 为同一多架构 index（`linux/amd64` + `linux/arm64`）；应用代码与 fpk 无改动 |
| 1.0.18 | 2026-12-18 | 检查更新与共享胶囊的健壮性收口（不改版式、不改接口契约）：① 后端在更新源**响应体中途断连**时立即降级提示 —— 原来只监听了 `req` 的 error，`res` 的错误没人接，Promise 永不 settle（实测 3.5s 仍未返回，前端只能空转到自己 12s 超时）；② 响应体加 512 KiB 上限（实测现网发行版接口响应 2820 字节），异常大响应不再无上限缓冲；③ 版本号比较修正：`normalize()` 改为先 trim 再去 `v` 前缀（原来反着来，带空白的 tag 会被当成 0.x，且 `latest` 回给前端会变成 `vv1.2.3`）；④ 共享脚本：点 × 或点遮罩关闭弹窗后不再残留 document 级键盘监听，版本徽章请求加 `cache: 'no-store'` 不再显示升级前的旧版本号；⑤ 单测 7 → 13 条（补响应中断、超上限、非 JSON、版本比较边界）。 |
| 1.0.16 | 2026-12-13 | 为 /api/update-check 补 404 / 超时 / 无版本号三条负向单测，断言"降级返回而不是抛错" |
| 1.0.15 | 2026-12-12 | 顶栏标题旁新增带边框的版本徽章，右下角原来的「源码」浮动按钮收敛成同一个胶囊里的「源码 + 检查更新」两个按钮；新增服务端接口 `GET /api/update-check` 代理 Gitee 发行版查询（前端 CSP `connect-src 'self'` 不变，浏览器不直连外部）；有新版时弹窗说明并引导去飞牛应用中心更新（附发行版地址与复制），取不到更新源或外网不通时降级为「请到应用中心更新」，不白屏不报错；仓库入口的交互从项目内联实现换成项目群共享脚本 `app/www/assets/fn-app-chrome.js`（源文件 `_shared/fn-app-chrome.js`） |

---

## 1. 快速开始（本机，零依赖）

需要 Node.js ≥ 22。项目**没有任何 npm 依赖**，也无需 `npm install`。

```bash
git clone <本项目仓库> && cd kwinklineup
npm start
# 浏览器打开 http://127.0.0.1:8787
```

数据落在 `.dev-data/lineup.json`（首次启动自动种入示例数据）。想清空重来：删掉该文件重启即可。
不想种示例数据：`SEED_DEMO=0 npm start`（只创建一个空家庭，需用管理员账号无法登录时的处理见下）。

### 示例账号（演示密码统一 `lineup1234`）

| 用户名 | 展示名 | 角色 | 说明 |
|---|---|---|---|
| `parent` | 爸爸 | 家庭管理员 | 可管理成员、管理所有共享片单 |
| `mother` | 妈妈 | 普通成员 | 拥有一个**私有**片单「爸妈的深夜片单」 |
| `kid` | 小朋友 | 普通成员 | 被授权为「周末家庭放映」的 editor |
| `guest` | 访客 | 普通成员 | 被授权为 viewer（只读） |

> ⚠️ **首次部署请立即修改演示密码或停用演示账号**（顶栏「改密」/「成员」）。
> 示例数据含 3 个片单、10 条影视元数据、6 条个人记录，用于验证权限与隔离。

### 模拟 fnOS 网关（本地排障用）

```bash
npm run dev
# 浏览器打开 http://127.0.0.1:8788/app/kwinklineup/
```

`scripts/fake-gateway.mjs` 只转发 `/app/kwinklineup/*` 内的请求，其余路径返回门户 404 HTML，
并注入 `X-Trim-Userid / X-Trim-Username / X-Trim-Isadmin`。这样「API 写成绝对路径 `/api/...`」
之类的网关前缀错误在本地就能暴露。

---

## 2. Docker 部署（两种形态共用同一份源码/镜像）

### 2.0 Docker Hub 官方镜像（推荐给第三方 NAS / 普通 Linux / Windows）

```bash
docker compose -f deploy/docker-compose.hub.yaml up -d
# 访问 http://<宿主IP>:8787；数据在 ./data，首次启动会种入演示账号，部署后请立即改密
```

发布线：`bash scripts/publish-image.sh`。脚本从 `kwinklineup/manifest` 读取版本，
**默认双架构**（`linux/amd64` + `linux/arm64`）：分架构 `--load` 构建 → 分别推
`kwink/kwinklineup:<版本>-<arch>` → `buildx imagetools create` 同时产出
`kwink/kwinklineup:<版本>` 与 `:latest`（同一 index digest），最后 `docker manifest inspect`
回读断言两架构齐全。任一架构失败立即非零退出，不会把 `latest` 指向残缺镜像。

```bash
bash scripts/publish-image.sh                  # 默认：双架构构建 + 推送
bash scripts/publish-image.sh --dry-run        # 只打印将执行的命令
bash scripts/publish-image.sh --no-push        # 只构建（本地校验）
bash scripts/publish-image.sh --single-arch    # 单架构快速出口（应急；会让 latest 降级）
```

> 前置：本机 `docker login`；`PUSH_PROXY`（或 `HTTP_PROXY`/`HTTPS_PROXY`）指向能访问
> `registry-1.docker.io` 的代理。已发布版本默认拒绝覆盖，需 `--allow-overwrite`。
> `node scripts/release.mjs` 发版时会自动调用本脚本（`--no-image` 跳过）。

### 2.1 独立 Docker · Linux / 第三方 NAS

```bash
docker compose -f deploy/docker-compose.standalone.yaml up -d --build
# 访问 http://<宿主IP>:8787
```

### 2.2 独立 Docker · Windows / Docker Desktop

```bash
docker compose -f deploy/docker-compose.windows.yaml up -d --build
# 访问 http://localhost:8787
```

> ⚠️ Windows 必须用 `docker-compose.windows.yaml`（bridge + 端口映射）。
> Docker Desktop 的 `network_mode: host` 指的是 WSL2 虚拟机而不是 Windows 宿主，
> 且命令会被接受、不报错，极易误判成「服务没起来」。

### 2.3 fnOS 应用中心（.fpk）

```bash
npm run check          # 打包门禁（含官方扩展检查）
npm run build:fpk      # 自动递增版本 → 同步版本 → 编码统一 → 结构门禁 → fnpack → 归档 → 产物自检
# 产物只落在 releases/，例如 releases/kwinklineup_1.0.1_all_20261107.fpk
```

构建脚本会自动：`manifest.version` 递增、同步 6 处版本声明、统一 UTF-8/LF、
结构门禁 → fnpack 签名打包 → 校验 `checksums.json` → 只把外层 `cmd/*` 的 tar 头执行位补成 0755
（不改任何文件字节，16 项校验和仍全部匹配；旧的 `finalize-fpk.py` 会重压内层而破坏签名，
不可用于签名包）→ 回读产物做正反双向断言、追加 `releases/build-log.json`。
**不要手工 `fnpack build`**，会绕过版本递增与门禁。

安装到真机后的验证清单见 [`docs/VERIFICATION.md`](docs/VERIFICATION.md)（真机由你执行）。

> **网络**：fpk 容器**不新建任何 Docker 网络**——compose 里不声明 `networks` / `ipam` / `subnet`，
> 而是 `network_mode: bridge` 直接复用 Docker 内置 bridge（不额外占用网段）。
> 对外入口只有 `${TRIM_APPDEST}/app.sock` 这一个 Unix Socket（由统一网关经绑定挂载访问），
> 既不需要容器入站端口，也不需要容器间互访；bridge 只承担出站（外部元数据检索）。
> 结构门禁 `scripts/check-package.mjs` 会拦下任何自建网络，防止回归。

---

## 3. 设计与字段

| 文档 | 内容 |
|---|---|
| [`DESIGN.md`](DESIGN.md) | 数据模型、字段校验规则、权限矩阵、完整 API 契约、身份与双形态、示例数据 |
| [`docs/RESEARCH.md`](docs/RESEARCH.md) | GitHub 同类项目（字段设计：Yamtrack / MediaTracker / CineTrack / my-anime-watch-list 等；界面参考：Yamtrack / Watcharr / Ryot）的真实取证与设计取舍 |
| [`docs/VERIFICATION.md`](docs/VERIFICATION.md) | 可照做的真机验证项目清单 |

### 数据模型速览

```
families → members → sessions
              ├── lists → list_collaborators(owner/editor/viewer)
              │              └── items（客观元数据，family + list 归属）
              └── member_items（每人私有：status want/watched、rating 1–10、review、created_at/updated_at）
```

- **条目与片单一对多**（有意简化，依据 `docs/RESEARCH.md` §8）。
- **个人记录严格私有**：只有本人可读写；他人（含管理员）看不到内容，
  仅提供不暴露归属的聚合统计（待看/已看人数、评分人数、平均分）。
- **私有片单对管理员也不可见**（强隔离），共享片单全家庭可读，协作者可授予 `editor`/`viewer`。
- 「状态筛选」指**当前登录成员**的 `待看 / 已看 / 未标记`，不是条目自身的生产状态。

### 基础数据校验（服务端统一 400 + `fields` 明细）

标题/名称长度、类型与可见性等枚举、年份 `1888 – 当前年+5`、演员 ≤30 项、标签 ≤20 项、
简介/影评 ≤2000 字、评分 1–10 整数、封面/资料链接仅允许 `http(s)` 或 `/` 开头的站内路径
（拒绝 `javascript:` / `data:` / 协议相对 URL）、资料链接 ≤10 条、用户名格式与唯一性、密码 ≥8 位。
密码用 `scrypt` 摘要存储，会话令牌只以 sha256 摘要入库。

### 主要接口

`GET api/health`（带 `service: "kwinklineup"` 指纹）、`GET api/bootstrap`、
`POST api/auth/login|logout|password`、`GET/POST/PATCH/DELETE api/members`、
`GET/POST/PATCH/DELETE api/lists`、`api/lists/:id/collaborators`、
`GET/POST api/items`、`GET/PATCH/DELETE api/items/:id`、`api/items/:id/my`、`api/items/:id/family-stats`、`GET api/tags`。
外部数据源：`GET api/sources`、`PUT api/sources/:id`、`POST api/sources/active`、`POST api/sources/:id/test`、
`GET api/sources/search`、`POST api/sources/import`（见上文「外部数据源」与 `DESIGN.md` §8）。
刷新已有条目：`GET api/sources/refresh/plan`、`POST api/items/:id/refresh`（见下节与 `DESIGN.md` §9）。
完整参数见 `DESIGN.md` §4 / §8 / §9。

---

## 现代化界面（1.0.6 新增）

参考 GitHub 同类项目（Yamtrack / Watcharr / Ryot，真实截图与仓库取证见 `docs/RESEARCH.md` §10），
把「大段文字卡片」改成**海报优先的高密度网格**，并提供**亮色 / 深色双主题**。用户拍板的方向是
「亮暗双主题 + 结构重构」，**不改数据模型、不改 API 契约、不改权限矩阵**。

| 项目 | 做法 |
|---|---|
| 双主题 | `:root` 定义亮色变量，`[data-theme="dark"]` 覆盖同名变量；顶栏 / 登录页的月牙·太阳按钮切换，偏好存 `localStorage`，未手动选过时跟随系统 `prefers-color-scheme` |
| 图标 | 内联 SVG 常量表在启动时注入占位槽；不引外部字体 / 图标库，不用 `<use href="#id">`（`<base href>` 由服务端动态注入，片段引用会失效） |
| 结构 | 顶栏「品牌 + 居中搜索 + 图标按钮组」、侧栏片单带图标与计数、胶囊筛选工具栏、海报网格 |
| 卡片 | 正文只留标题 / 原名 / 年份·地区 / 个人状态；简介、标签、评分角标与操作按钮收进 hover / focus 浮层；触屏（`@media (hover: none)`）下浮层常驻，保证移动端可达 |
| 详情 | 海报 + 标题 + 状态 chip + 资料链接 + 元数据网格 +「简介 / 我的记录 / 家庭聚合」分区的 hero 布局 |

预览（本地浏览器实拍，非设计稿）：

<p>
  <img src="docs/preview/ui-light.png" alt="片单亮色主题" width="49%">
  <img src="docs/preview/ui-dark.png" alt="片单深色主题" width="49%">
</p>

约束不变：零 npm 依赖、零构建步骤、无内联脚本、CSP 仍是 `connect-src 'self'`（未放宽任何指令）；
所有 API 仍基于 `document.baseURI` 算相对路径，网关前缀 `/app/kwinklineup` 下同样可用；
主题只用 `localStorage`，不依赖仅在安全上下文可用的浏览器 API（局域网 IP 可用）。
主题是浏览器本地偏好，**不随账号同步**，换设备不跟随属预期行为。
设计契约见 `DESIGN.md` §10，真机验证项见 `docs/VERIFICATION.md` I 组。

> 亮色预览里第三张卡片鼠标正悬停，展示的是 hover 操作浮层。
> ⚠️ 预览中那些**纯色底 + 英文片名**的方块不是「封面加载失败」，而是 `seed.js` 用
> `placehold.co` 生成的**示例占位图**；示例条目本来就没有真实电影海报。
> 执行「全局刷新元数据」或「从数据源添加」后才会写入真实封面 URL，详见下一节。

### 封面为什么刷新后还是空的 / 点击封面进详情（1.0.8 更正）

**先更正 1.0.7 的归因。** 1.0.7 写过「防盗链不是根因，只是示例占位图」，当时测的是
**检索结果的签名 URL**（`qnmob3-sign.doubanio.com`），它不带 Referer 确实能加载。
但复跑一次真实全局刷新后取证发现：写进 `cover_url` 的是**详情接口的无签名静态 URL**
（`imgN.doubanio.com/view/photo/m_ratio_poster/…`），两者不是同一个 URL——
`normalizeDoubanDetail()` 用详情值把可用的检索值覆盖掉了。
**防盗链确实是「刷新之后还是没有封面」的根因**，1.0.7 那句「已撤回」属错误归因，在此更正。

同一张 `p2614988097.jpg`，2026-11-14 `curl` + 真实浏览器实测：

| URL 形态 | 无 Referer | `Referer: http://127.0.0.1:8787/` | `Referer: https://m.douban.com/` | 浏览器 `<img>` |
|---|---|---|---|---|
| 检索签名 `qnmob3-sign…?sa_cv=…&sa_ct=…` | `200 image/jpeg 5848 B` | `403` | `200 image/jpeg` | **加载成功** `120×175` |
| 详情静态 `img3.doubanio.com/…/m_ratio_poster` | **`418`（14 B 假图）** | **`403`** | `200 image/jpeg 83 KB` | **加载失败**，Console `418` |

浏览器无法伪造 Referer（`<img>` 的 `referrerpolicy` 只能「不发 / 发同源」），
服务端 `Referrer-Policy: no-referrer` 也救不了静态 URL，所以修法不是加响应头，
而是**别把静态 URL 写进库**。

**1.0.8 修复**：`normalizeDoubanDetail()` 改为
`pickUrl(hit.coverUrl || d.cover_url || d.pic.large)`，优先保留检索命中的签名 URL；
详情静态值只在检索没给封面时兜底。每次重新检索都会签发新 URL，等同于续期。
签名 `sa_cv` / `sa_ct` 不能剥（剥掉只回 12 字节占位 PNG）；实测 30 分钟前签发的旧 URL
仍返回 200，**小时 / 天级长期有效性未验证**，过期后按设计降级并重新刷新即可。
实测刷新后 6 张卡片封面全部加载成功、静态 URL 0 张、Console 0 错误。

> ⚠️ **从 1.0.7 或更早版本升级后，要再跑一次「⟳ 全局刷新元数据」**：
> 已经写进库的静态 URL 不会被自动改写，重新刷新才会换成可用签名 URL
> （这次可直接点「全部采用最佳候选」一次跑完，见下节）。
> 另外示例条目本来就是 `seed.js` 的 `placehold.co` 纯色英文文字占位图，
> 从未从豆瓣取过海报——这与上面的 bug 是两回事。

**点击封面直接进详情**（1.0.7 起）：卡片封面整体是 `data-action="item-detail"` 的
`role="button" tabindex="0"` 区域，鼠标点击、触屏点击封面、键盘 Enter / Space
都打开详情弹窗；浮层里的「详情 / 状态·影评 / 编辑 / 删除」各自独立，不会被封面点击吞掉。
跳外部站点仍只发生在详情弹窗的资料链接（新标签打开）。

---

## 外部数据源（真实影视元数据检索与补全）

> 2026-11-09 用户明确放宽原「不接外部 API」边界，取舍标准改为
> **免费优先、可用性优先、合规状态不作为筛选条件、允许第三方爬虫镜像**。
> 放宽只覆盖**元数据**：仍禁止播放链接类接口、真实媒体文件，封面/资料链接仍只是 URL 字符串。

### 平台对比（2026-11-09 公开信息核实 + 本机实测连通性）

| 平台 | 覆盖资源 | 主要元数据字段 | 更新 | 接入条件 / 鉴权 | 费用与额度 | 使用限制 | 文档 / 申请入口 | 优先级 |
|---|---|---|---|---|---|---|---|---|
| **豆瓣网页端接口** | 电影 / 剧集 / **综艺** / 动画 / 纪录片，中文最全 | 标题、原名、年份、类型、导演、演员、简介、封面、评分、国家、集数 | 随站点实时 | **零注册零密钥**；需 `Referer: m.douban.com` + 浏览器 UA | **免费**，无公布额度 | 非公开承诺接口，可能改版 / 风控；2026-11-14 实测 `movie.douban.com` 整域超时，检索已切到 `m` 域 | `m.douban.com/rexxar/api/v2/search/movie`、`m.douban.com/rexxar/api/v2/{movie\|tv}/{id}`；旧 `subject_suggest` 保留为兼容回退 | **P1 默认** |
| **WMDB 第三方镜像** | 电影 / 剧集，中英双语 | 原名、年份、IMDb / 豆瓣 ID、评分、时长、集数、中文简介、类型、海报 | 社区维护，无承诺 | **零注册零密钥** | **免费**，无公布额度 | 公益镜像稳定性无保证；实测不返回导演 / 演员 | `api.wmdb.tv/api/v1/movie/search?q=&lang=Cn` | P2 |
| **TMDB** | 电影 / 剧集 / 分集，综艺按 TV | 标题、原名、日期、类型、海报、评分、简介 | 社区持续维护，无 SLA | **需免费注册 + 申请 Key**（v3 `api_key` 或 v4 Bearer） | 个人非商用免费，约 40 req/s 软上限 | `api.themoviedb.org` 实测超时；**`api.tmdb.org` 实测可达**；`image.tmdb.org` 实测不通，图片地址可填反代 | `themoviedb.org/settings/api`、`developer.themoviedb.org` | P2 |
| **TVmaze** | 欧美剧集为主，无电影 / 综艺 | 名称、类型、首播、评分、海报、简介、IMDb ID | 社区维护 | **零注册零密钥** | **免费**，无公布额度 | 中文剧弱，简介含 HTML（导入前剥离） | `api.tvmaze.com/search/shows?q=` | P3 |
| Bangumi | 动画最强 | 条目、评分、角色 | 社区维护 | 零密钥 | 免费 | 本机实测 `api.bgm.tv` **000 超时，境内直连不通** | `api.bgm.tv/v0` | 排除 |
| 聚合数据 / 阿里云智 / 猫眼专业版 | — | — | 实名充值 / 企业资质 / 商务合同 | **付费或企业** | — | 与「免费」诉求冲突 | — | 排除 |

**推荐理由**：P1 豆瓣是唯一同时满足「免费 + 零注册 + 国内直连 + 中文电影/剧集/综艺/动画全覆盖 +
字段与 `items` 一一对应」的源；实测 `search_subjects?type=tv&tag=综艺` 返回《现在就出发 第二季》
《花儿与少年·丝路季》，综艺确实覆盖。WMDB 是可直接换域名的镜像备份，TMDB 用「可填接入地址」
绕开主域名不可达，TVmaze 补欧美剧。

### 注册、密钥与联调（这几步只能你本人做）

**免注册、免密钥、免额度确认（豆瓣 / WMDB / TVmaze）**：直接用默认接入地址，
在「数据源」页点「测试连接」即可，无需账号、无需申请、无需充值。

**TMDB（唯一需要凭证的，免费）**：
1. 注册 `themoviedb.org` → **必须点验证邮件**（否则申请 API 会 401）。
2. `themoviedb.org/settings/api` → 接受 API Terms of Use → 用途选 **Developer / 非商用**、可填「个人家庭片单，无站点」。
3. 复制 `API Key (v3)` 或 `API Read Access Token (v4)`；v3 选「API Key（查询参数）」，v4 选「Bearer Token（请求头）」。
4. 接入地址填 `https://api.tmdb.org/3`（本机实测可达；主域名 `api.themoviedb.org` 超时）。
5. 点「测试连接」：通过标准是状态区变绿并显示 `HTTP 200` + 样例标题；
   失败会显示真实状态码与上游错误原文，例如无 Key 时的 `HTTP 401 · Invalid API key`。

> **资质 / 付费提示**：本批内置平台**没有需要企业资质或付费的**。
> 需企业资质（支付宝企业认证、商务合同）或付费充值的阿里云智、猫眼专业版、聚合数据等已被排除；
> TMDB 个人非商用免费，**一旦商用需与其签书面协议**。

**联调验证**（开发侧已完成的真实链路，非模拟接口）：
测试连接 → 检索 → 一键补全，共 23 项全绿。实测数据：豆瓣 `HTTP 200` / 样例「肖申克的救赎」/ 292ms；
检索「流浪地球」返回 4 条；一键补全落库条目为 `2019 / 导演郭帆 / 演员 28 人 / 封面有 / 真实简介 / 豆瓣条目链接`；
TMDB 无 Key 返回真实 `HTTP 401 · Invalid API key: You must be granted a valid key.`。
**NAS 真机网络可达性请按 `docs/VERIFICATION.md` G / H 节自行确认**，本地沙箱实测不等于真机。

**2026-11-14 端点复测**：`movie.douban.com` 在本机整域超时（连首页也超时，旧 `subject_suggest`
因此不可用），而 `m.douban.com/rexxar/api/v2/search/movie` 与详情端点仍返回 200。
检索已改为「rexxar 主通道 + `subject_suggest` 兼容镜像回退」，详情地址不变；
自定义兼容镜像仍可只实现旧端点，两路都失败会把真实原因一起显示出来。
逐端点实测记录见 `docs/RESEARCH.md` §9.4。

### 配置页能做什么

顶栏「数据源」（仅家庭管理员可见）→ 选择 / 切换平台、设为当前检索源、启用 / 停用、
填写接入地址 / 详情地址 / 图片地址 / 协议 / 鉴权方式 / 密钥 / 超时，保存并「测试连接」。
状态区展示 `✓ 连接正常` / `✗ 连接失败`、真实 HTTP 状态、耗时、样例标题、上次测试时间与上游错误原文。
工具栏「＋ 从数据源添加」所有登录成员可用：检索 → 预览真实结果 → 选片单 → 一键补全创建条目。

### 刷新已有条目的元数据（1.0.5 新增）

两个入口：片单横幅「⟳ 刷新本片单元数据」、工具栏「⟳ 全局刷新元数据」。
点击后服务端用**当前启用数据源**逐条检索，**只有高置信度才自动写入**；
遇到不确定的影片才弹窗让你确认，不会闷头把片名改掉。

| 判定 | 触发条件 | 行为 |
|---|---|---|
| 自动写入 | 标题 / 原名规范化后一致 + 年份一致或缺失 + 没有第二个相近候选 | 直接更新，不打扰 |
| 弹窗确认 | 无结果 / 年份冲突 / 多个相近候选 / 只有模糊匹配 | 列出最多 6 个候选与原因，可「采用这条」「跳过」「换关键词重试」 |

**「全部采用最佳候选」（1.0.8 新增）**：待确认条目多时不必逐条点。弹窗里这个按钮会把
**剩余所有待确认条目**按各自评分最高的候选自动写入；没有可用候选的条目自动跳过，
不阻塞后续条目。服务端仍重新检索并二次确认写入，不信任前端回传的元数据字段。
统计单独列「批量采用 N」。进度条下方显示「还剩 N 条」，点单个「采用」后会
**继续处理下一条**（不会跳过其余）；中途关闭弹窗会提示剩余条数。

字段覆盖策略（用户拍板）：`type / year / director / cast / synopsis / cover_url / region`
以数据源为准更新；`original_title / tags` **只在为空时补齐**；资料链接合并去重；
`title` **永不改写**；上游缺字段保留原值；个人状态 / 评分 / 影评完全不碰。

其他行为：清单先按权限算出（最多 200 条）再逐条刷新，每条间隔 140ms，
前端展示真实进度与逐条日志，可随时「中止」，连续 3 次失败自动停；
关闭弹窗即停止后续请求。只能刷新自己创建的条目，或由片单 owner / 编辑者 / 管理员刷新；
停用 / 未配置数据源会明确报错，上游失败显示真实 HTTP 状态与错误原文。
完整契约见 `DESIGN.md` §9，真机验证项见 `docs/VERIFICATION.md` H 组。

### 敏感信息与边界

- 凭证只写 `DATA_DIR/metadata-sources.json`（独立文件、原子写、尽力 0600），
  **不进** `lineup.json`、前端、日志、`.fpk`、Git；前端只显示掩码（`ab••••••wxyz`）。
- 接入地址只接受 `http(s)` 绝对 URL；错误信息只输出 `origin + pathname`，
  不会把 `api_key` 带进日志或页面；外部请求一律由服务端代理发起。
- 导入时服务端重新拉取真实详情并归一化，不信任前端传来的元数据，
  且复用 `validate.js` 的长度 / 枚举 / URL 校验与片单权限矩阵。

> ⚠️ **如实风险提示**（按你的要求不作为筛选条件，也不阻塞功能）：
> 豆瓣网页端接口与第三方镜像都是非公开承诺通道，存在改版、反爬风控与稳定性风险；
> 这正是「测试连接 + 明确错误提示」被做成必须功能的原因。接口失效时切换平台或改填自建反代即可。

---

## 4. 测试与验证（开发侧）

```bash
npm test                 # 单元测试：校验层 / 权限矩阵 / 存储与隔离 / 数据源配置与归一化
npm run smoke            # API 冒烟（含负向断言：未登录、越权、私有数据、参数校验、凭证掩码、数据源启停）
npm run smoke:protocol   # 协议级冒烟：网关前缀、Unix Socket、静态资源、SPA fallback
npm run verify           # 以上全部 + 打包结构门禁
npm run check            # 结构门禁 + 官方扩展检查 check_fpk_package.py
```

五层验证矩阵里，前四层由开发侧完成；**真机安装 / 启停 3 次 / 桌面打开 / 局域网 IP 访问**
由你按 [`docs/VERIFICATION.md`](docs/VERIFICATION.md) 执行。

---

## 5. 目录结构

```
kwinklineup/                         # 仓库根
├── kwinklineup/                     # fpk 包目录（= appname）
│   ├── manifest / ICON.PNG / ICON_256.PNG
│   ├── config/{privilege,resource}
│   ├── cmd/                         # 9 个生命周期脚本
│   ├── wizard/
│   └── app/
│       ├── ui/{config,images/}      # 桌面入口与图标
│       ├── docker/{docker-compose.yaml,Dockerfile,.dockerignore}
│       ├── server/*.js              # 后端（零依赖）
│       └── www/{index.html,assets/} # 前端（静态，无需构建）
├── deploy/                          # 独立 Docker 两份 compose（Linux / Windows）
├── scripts/                         # 打包、门禁、版本同步、产物修补、假网关
├── tests/                           # 单测 / API 冒烟 / 协议冒烟
├── docs/{RESEARCH.md,VERIFICATION.md,preview/}   # preview/ 为亮暗主题实拍图
├── releases/                        # 唯一产物落点（版本化 fpk + build-log.json）
├── DESIGN.md / AGENTS.md / README.md / package.json
└── .gitattributes / .gitignore / .env.example
```

---

## 关于与仓库地址

| 项目 | 用途 | 地址 |
|---|---|---|
| 官网 | 项目对外主页 | <https://blog.kwink.cn> |
| Gitee 仓库 | 主远端（`origin`） | <https://gitee.com/cool_fashion_palace_2514978304/kwinklineup.git> | <!-- GITEE_URL -->
| GitCode 仓库 | 镜像远端（`mirror`） | <https://gitcode.com/qq_38832318/kwinklineup.git> | <!-- GITCODE_URL -->

> ✅ **已落位（2026-11-14）**：以上地址由用户提供，是本项目**专属**仓库，经 `git remote -v` 核对，
> 绝不臆造、绝不跨项目复用。两种地址各司其职：
> - 本表格与应用「关于」页展示 **HTTPS 可点击地址**（官方门禁 B7 检查的就是这里）；
> - `git remote` 按项目群 `AGENTS.md §2`「remote URL 不含 token 明文、一律走 SSH」使用
>   `git@gitee.com:...` / `git@gitcode.com:...`，由 `~/.ssh/config` 的部署密钥鉴权。
>
> 落位命令（同步本表格、`app/server/repo-links.js` 与 git 双远端，**不执行 push**）：
> ```bash
> node scripts/set-repo-urls.mjs --gitee <Gitee URL> --gitcode <GitCode URL>
> ```
> 官方扩展门禁 `npm run check` 的「关于与仓库地址」检查现为 **errors 为空**；
> `manifest` 的 `maintainer_url` / `distributor_url` 已填真实官网，无 `example.com` 占位符。

---

## 发行版发布（一条命令发三平台）

打包产物（`releases/` 下的 fpk 与浏览器插件 zip）通过**本地一键入口**发布到
GitHub / Gitee / GitCode 三个平台的「发行版」页面，并挂上附件供用户下载。

**开发完成的标志不是「代码写完」，而是「用户能下载到这一版」** —— 所以构建成功后
直接跑一键发布，不必停在「等你发版」。

### 用法

```bash
# 1) 构建（自动递增版本号，产物落在 releases/）
node scripts/build-fpk.js <包目录> --tag      # KwinkGuide 用：bash scripts/build.sh --tag

# 2) 一键发布：提交 → 打 tag → 推 tag 到所有远端 → 发三平台发行版
node scripts/release.mjs --dry-run     # 先预演，确认附件与平台映射
node scripts/release.mjs --yes         # 真发布
```

一键发布会做四件事：

1. **预演**：先跑一次 `--dry-run`，确认附件清单与三平台映射正确（失败即中止，不会发半成品）
2. **提交 + 打 tag**：版本号与 tag 强绑定；已有 tag 则复用，不重复打
3. **推 tag**：推到所有远端
4. **发布 + 幂等**：创建发行版并上传附件；发行版已存在就复用，同名附件跳过不覆盖 —— 重跑安全

### 令牌

令牌存在**用户级目录**（不在项目里，不可能被 git 收进去）：

```
~/.workbuddy/credentials/fpk-release/tokens.enc（Windows DPAPI 加密）
```

```bash
node scripts/release.mjs --set-token gitee <Gitee 令牌>      # 首次配置，配一次 6 个项目通用
node scripts/release.mjs --set-token gitcode <GitCode 令牌>
node scripts/release.mjs --set-token github <GitHub PAT>
node scripts/release.mjs --show-tokens                        # 查看状态（不显示内容）
```

读取优先级：环境变量 > 令牌文件。令牌**绝不写进仓库、文档、提交记录或日志**。

未配置某个平台的令牌时，该平台会被跳过（不影响其余平台），**并且会明确告诉你
「哪几个平台发了、哪几个没发」**。

> **GitCode 注意**：git 用的个人访问令牌与 API 用的 AtomGit 用户访问令牌是**两种凭证**。
> git 层能用不代表 API 能用（API 会 401）。API 令牌请到
> <https://atomgit.com/setting/token-classic> 创建。

### 常用开关

| 开关 | 作用 |
|---|---|
| `--dry-run` | 只预演，不做任何实际改动 |
| `--no-commit` | 不自动提交（自己先提交好） |
| `--no-push` | 不推 tag |
| `--no-publish` | 只提交与推 tag，不发发行版 |
| `--platform gitee` | 只发一个平台 |
| `--tag v1.2.8` | 指定 tag（默认按 manifest 版本推算） |
| `--yes` | 跳过交互确认 |

### 发布后验证

一键发布后会做验证（不是「命令没报错」就算完）：

1. **匿名**读回发行版元数据（不带任何令牌）
2. **匿名**下载每个附件，与仓库正本**比对 sha256**
3. 插件 zip 另看：条目数 / `manifest.json` 在根 / 压缩包完整性
4. **重跑一次**验证幂等（发行版数量不变、附件数不变）

### 附件体积限制

| 平台 | 单附件上限 | 仓库总额 |
|---|---|---|
| GitHub | 2 GiB | 无限制 |
| Gitee | 100 MB（GVP 200 MB） | 1 GB（GVP 20 GB） |

超过上限时脚本会在**发布前**报错，而不是上传到一半才失败。

> 注：飞牛应用中心上架是另一条链路（需人工提交审核），不由本流程覆盖。

### 踩坑与经验

22 条真坑的症状→根因→修法→判据，见项目群根目录的
`发行版发布-踩坑与经验.md`。

## 6. 版本记录

| 版本 | 内容 |
|---|---
| 1.0.14 | 2026-12-09 | releases/ 只保留最新版本：新增 `scripts/prune-releases.mjs`（按应用/插件分组只留最高版本，旧品牌归一，元数据不动），`release.mjs` 发布成功后自动清理（`--no-prune` 可跳过）；清理 releases/ 历史包 166 个，仅留 14 个当前版本包，三平台发行版附件不受影响 |
| 1.0.14 | 移除 CI 发布路线，只保留本地一键发三平台：删除 `.github/workflows/publish-release.yml`（不再需要 Actions 与 Secrets），改由 `node scripts/release.mjs` 一键完成提交 → 打 tag → 推 tag → 发三平台发行版；发布流程与踩坑文档同步更新 |

| 1.0.14 | 发版流程收拢：新增铁律 0-H「开发完直接发三平台」——开发完成的标志是用户能下载到这一版，`node scripts/release.mjs` 一键走完提交 → 打 tag → 推 tag → 发发行版；发布后强制匿名读回 + 下载比对 sha256 + 重跑验幂等；另附《发行版发布-踩坑与经验》22 条真坑文档（项目群根目录） |

| 1.0.14 | 新增本地一键发三平台入口 `scripts/release.mjs`：一条命令完成提交 → 打 tag → 推 tag → 发三平台发行版；令牌存用户级目录（`~/.workbuddy/credentials/fpk-release/tokens.enc（Windows DPAPI 加密）`，项目内不可能被 git 收进去）；自动提交带安全护栏，工作区里「文件被删除」的项不会被顺手提交 |

| 1.0.14 | 发行版自动发布：新增 `scripts/publish-release.mjs` 与 `.github/workflows/publish-release.yml`，推 tag 后由 CI 把 fpk 与插件 zip 发到 GitHub / Gitee / GitCode 三平台「发行版」并挂附件（幂等，不覆盖同名附件） |

| 1.0.14 | 产物落点统一：最终打包产物（fpk / 插件分发 zip / 镜像归档）只落 `releases/`，其余目录不留最终包；落点校验覆盖 zip/tar |
| 1.0.0 | 源码基线（首次提交，未产出 fpk）：片单/条目 CRUD、筛选排序、家庭多用户与权限、共享片单协作者、个人状态评分影评隔离、示例元数据、基础数据校验、fpk + 独立 Docker 双形态 |
| 1.0.1 | 首个 fpk 产物。构建时 `finalize-fpk.py` 初版误判 fnpack 两层布局导致自检失败；按 `tar -tzf` 实测布局修正脚本后，对本产物做字节级修补并回读校验通过（`cmd/*` 全部 0755） |
| 1.0.2 | 修正产物修补脚本、SPA 无扩展名路由回落、网关非 ASCII 用户名容错；补齐协议层断言并重跑完整打包流水线 |
| 1.0.3 | 放宽外部 API 边界，接入免费影视元数据数据源：豆瓣网页端 / WMDB 镜像 / TMDB / TVmaze / 自定义兼容镜像，服务端代理检索、测试连接、一键补全；新增数据源配置页（平台切换、接入地址与密钥、状态与错误提示、启停）；凭证独立文件 + 掩码隔离，admin 才可改配置。真实联调 23/23，单测 43 / API 67 / 协议 22 / 门禁全绿。详见「外部数据源」章节 |
| 1.0.4 | 落位本项目专属 Gitee / GitCode 双远端地址，README「关于与仓库地址」与应用「关于」页同步；包内 `repo-links.js` 一并更新。官方扩展门禁 errors 清空，双远端首次推送。`set-repo-urls.mjs` 固化「文档 HTTPS / remote SSH」分离，`build-fpk.js` 的 push 提示改为取真实分支名 |
| 1.0.5 | 新增「刷新本片单元数据 / 全局刷新元数据」两阶段批量刷新：高相似自动填充、不确定才弹窗确认；客观字段覆盖、标题永不改、标签只在为空时补齐。2026-11-14 复测发现 `movie.douban.com` 整域超时，豆瓣检索改为 rexxar 主通道 + `subject_suggest` 兼容回退。本地单测 60 / API 冒烟 77 / 协议 22 / 真实外网联调 11 项全绿，官方门禁 errors 清空。见 README「刷新已有条目的元数据」、`DESIGN.md` §9、`docs/VERIFICATION.md` H 组 |
| 1.0.6 | 现代化 UI 改版：亮 / 暗双主题（变量驱动、偏好记忆、系统主题跟随）、内联 SVG 图标、居中搜索 + 图标按钮顶栏、海报优先高密度网格、hover / focus 操作浮层（触屏常驻）、详情 hero 弹窗、`data:` SVG favicon。零依赖 / 零构建 / CSP / 相对路径 / API 契约全部不变，后端与数据模型零改动。GitHub 同类项目 UI 调研见 `docs/RESEARCH.md` §10，设计契约见 `DESIGN.md` §10，真机验证项见 `docs/VERIFICATION.md` I 组，预览图见 `docs/preview/`。本地单测 60 / API 冒烟 77 / 协议 22 / 结构门禁与官方门禁全绿；浏览器在独立 TCP 与网关前缀两种形态下复查亮暗主题、hover 浮层、详情 hero、窄屏常驻操作层，控制台 0 错误 |
| 1.0.7 | 新增「点击封面直接进详情」：封面整体为可点击 / 可聚焦区域，鼠标、触屏、键盘 Enter / Space 均可打开详情弹窗，浮层按钮不被吞；4 处外部封面 `<img>` 显式声明 `referrerpolicy="no-referrer"`（防反向代理覆盖响应头的双保险）。当时把「没有封面」归因为示例占位图并撤回防盗链判断，**1.0.8 已用真实刷新链路取证更正**：刷新写入的是详情静态 URL，浏览器 418/403 加载失败。真机项见 `docs/VERIFICATION.md` I11–I13 |
| 1.0.8 | **当前交付版本**。修复「刷新后仍无封面」：`normalizeDoubanDetail()` 优先保留检索命中的带签名封面 URL，不再被详情的 `imgN.doubanio.com` 静态海报（无 Referer 418 / 本地 Referer 403）覆盖，并补单测断言；升级后需再跑一次全局刷新以改写存量 URL。新增「全部采用最佳候选」批量确认按钮：一键按各条最佳候选写完剩余待确认条目，无候选自动跳过；进度文案补「还剩 N 条」，关闭弹窗提示未处理条数。实测真实刷新后 6 张豆瓣封面全部加载成功、控制台 0 错误；5 条连续待确认的模拟回归验证「点单个采用继续下一条 / 中途切全部采用跑完 5/5」。取证与归因更正见 README「封面为什么刷新后还是空的」、`docs/RESEARCH.md` §10.4，设计契约 `DESIGN.md` §9 / §10.7，真机项 `docs/VERIFICATION.md` I14–I16 |
