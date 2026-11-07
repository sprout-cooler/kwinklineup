# 片单 · kwinklineup

**当前版本：1.0.2**

一个只维护**元数据**的家庭影视片单应用：收藏和管理电影、剧集、纪录片、动画的标题、类型、年份、导演/演员、简介、封面链接、资料链接与标签。

> 🚫 **项目边界**：不上传、不存储、不抓取、不播放任何 mp4/mp3 等真实媒体文件。
> 封面链接与资料链接只是 URL 字符串，服务端从不请求它们；前端图片加载失败时降级为 CSS 占位块。

功能：片单创建/编辑/删除、影视条目管理、按类型/年份/标签/状态筛选与排序、家庭多用户与共享片单、协作者权限、每位成员私有的「待看/已看」+ 评分 + 影评（保留所属用户与记录时间）、基础数据校验、示例元数据。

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
把 `.fpk` 内 `cmd/*` 的执行位补成 0755（Windows 打包的必修补）、回读产物做正反双向断言、
追加 `releases/build-log.json`。**不要手工 `fnpack build`**，会绕过版本递增与门禁。

安装到真机后的验证清单见 [`docs/VERIFICATION.md`](docs/VERIFICATION.md)（真机由你执行）。

---

## 3. 设计与字段

| 文档 | 内容 |
|---|---|
| [`DESIGN.md`](DESIGN.md) | 数据模型、字段校验规则、权限矩阵、完整 API 契约、身份与双形态、示例数据 |
| [`docs/RESEARCH.md`](docs/RESEARCH.md) | GitHub 同类项目（Yamtrack / MediaTracker / CineTrack / my-anime-watch-list 等）的真实取证与设计取舍 |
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
完整参数见 `DESIGN.md` §4。

---

## 4. 测试与验证（开发侧）

```bash
npm test                 # 单元测试：校验层 / 权限矩阵 / 存储与隔离
npm run smoke            # API 冒烟（含负向断言：未登录、越权、私有数据、参数校验）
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
├── docs/{RESEARCH.md,VERIFICATION.md}
├── releases/                        # 唯一产物落点（版本化 fpk + build-log.json）
├── DESIGN.md / AGENTS.md / README.md / package.json
└── .gitattributes / .gitignore / .env.example
```

---

## 关于与仓库地址

| 项目 | 用途 | 地址 |
|---|---|---|
| 官网 | 项目对外主页 | <https://blog.kwink.cn> |
| Gitee 仓库 | 主远端（`origin`） | ⏳ 待用户提供，不臆造 URL <!-- GITEE_URL --> |
| GitCode 仓库 | 镜像远端（`mirror`） | ⏳ 待用户提供，不臆造 URL <!-- GITCODE_URL --> |

> ⚠️ **待补事项（唯一未闭合项）**：按项目群铁律，仓库地址是每个项目专属的，
> 必须向用户索取、以 `git remote -v` 为唯一事实来源，**绝不臆造、绝不跨项目复用**。
> 用户提供后执行：
> ```bash
> node scripts/set-repo-urls.mjs --gitee <Gitee URL> --gitcode <GitCode URL>
> ```
> 该命令同步本表格、应用「关于」页数据源与 git 双远端，不执行 push。
> 在此之前，`npm run check` 里的官方扩展门禁会如实报告这一项未通过；
> **其余结构门禁、构建产物与全部开发侧验证均不受影响**。
> `manifest` 的 `maintainer_url` / `distributor_url` 已填真实官网，无 `example.com` 占位符。

---

## 6. 版本记录

| 版本 | 内容 |
|---|---|
| 1.0.0 | 源码基线（首次提交，未产出 fpk）：片单/条目 CRUD、筛选排序、家庭多用户与权限、共享片单协作者、个人状态评分影评隔离、示例元数据、基础数据校验、fpk + 独立 Docker 双形态 |
| 1.0.1 | 首个 fpk 产物。构建时 `finalize-fpk.py` 初版误判 fnpack 两层布局导致自检失败；按 `tar -tzf` 实测布局修正脚本后，对本产物做字节级修补并回读校验通过（`cmd/*` 全部 0755） |
| 1.0.2 | **当前交付版本**。修正产物修补脚本、SPA 无扩展名路由回落、网关非 ASCII 用户名容错；补齐协议层断言并重跑完整打包流水线。产物与构建记录见 `releases/` |
