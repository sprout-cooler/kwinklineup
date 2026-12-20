# 片单（kwinklineup）设计说明

> 版本：1.0.0 · 设计日期：2026-11-07
> 依据：`docs/RESEARCH.md` 的 GitHub 同类项目取证 + 用户需求。
> 边界：**只维护元数据**。不上传、不存储、不播放 mp4/mp3；封面/资料链接只是 URL 字符串，
> 服务端从不抓取、从不落盘任何媒体文件。

---

## 1. 技术选型与取舍

| 项 | 选择 | 理由 |
|---|---|---|
| 运行时 | Node.js 22（仅内置模块，`node:*`） | 零 npm 依赖 → 无 `node_modules`、无 `.node` 原生模块，满足 fpk 金标准 C1；本地 `npm start` 直接可跑 |
| 存储 | 单进程内存对象 + 原子落盘 JSON（`DATA_DIR/lineup.json`） | 家庭规模（千级条目）足够；写时 `tmp + rename` 保证不写坏；无原生 SQLite 依赖，x86/ARM 通用 |
| 前端 | 原生 HTML/CSS/JS 单页，无构建步骤 | 减少构建链路；相对路径 API + 服务端动态注入 `<base href>`，兼容 fnOS 网关前缀 |
| 鉴权 | 独立 Docker：账号密码 + Bearer 会话；fnOS 网关：`X-Trim-*` 自动开户 | 一份代码两种入口；网关形态不监听 TCP 直连端口，身份头只在 Unix Socket 上可信（金标准 B3） |
| 部署 | 一份源码 → fpk（统一网关 / Unix Socket）+ 独立 Docker（TCP / 根路径）两份 compose | 金标准 F1：两条线运行时契约不同，必须分开 |

**有意取舍（如实声明）**

1. **JSON 文件存储**：并发写由单进程事件循环串行化，不做跨进程/多实例并发；不支持多副本同时写。
   家庭单机部署足够，代价是不能水平扩容。
2. **条目与片单为一对多**：一个条目只属于一个片单（调研 §8）。同一部片若要进两个片单需建两条条目。
3. **个人记录严格私有**：每位成员的「待看/已看、评分、影评」**只有本人可读写**，
   其他成员（含管理员）无法读取内容；仅提供**不暴露归属的聚合统计**（人数、均分）。
   这是对需求「个人观看状态及影评的隔离」取的最严格解释。
4. **私有片单对管理员也不可见**：管理员能管理成员、能管理所有共享片单，但不能穿透他人的私有片单。
   代价是管理员无法代管他人私有数据，这是刻意选择的隔离强度。
5. **示例账号带公开演示密码**：为「含示例元数据」而种入；README 明确要求首次部署后改密或禁用。
   可用 `SEED_DEMO=0` 关闭种子。

---

## 2. 数据模型

```
families 1 ──< members
                 │
                 ├──< sessions            (仅独立 Docker 形态)
                 ├──< lists ──< list_collaborators
                 │       └──< items ──< member_items   (每人一条，唯一 member_id+item_id)
                 └──< member_items
```

所有实体都带 `family_id`（`list_collaborators` / `member_items` / `sessions` 通过外键归属推导），
查询一律先按当前成员的 `family_id` 过滤，杜绝跨家庭数据。

### 2.1 `families`

| 字段 | 类型 | 说明 |
|---|---|---|
| `id` | string | 主键 |
| `name` | string | 家庭名，1–40 |
| `created_at` | ISO string | 创建时间 |

### 2.2 `members`

| 字段 | 类型 | 说明 |
|---|---|---|
| `id` | string | 主键 |
| `family_id` | string | 所属家庭 |
| `username` | string | 唯一（同一家庭内），3–32，`[A-Za-z0-9_.-]` |
| `display_name` | string | 展示名 1–40 |
| `password_hash` | string \| null | `scrypt$<saltHex>$<hashHex>`；网关自动开户为 `null`（不可密码登录） |
| `role` | `admin` \| `member` | 家庭管理员 / 普通成员 |
| `trim_uid` | string \| null | fnOS 网关 `X-Trim-Userid` 映射，唯一 |
| `disabled` | boolean | 停用后所有凭证失效 |
| `created_at` | ISO string | 记录时间 |

### 2.3 `sessions`

`token_hash`(sha256) / `member_id` / `expires_at` / `created_at`；默认 7 天有效。

### 2.4 `lists`（片单）

| 字段 | 类型 | 说明 |
|---|---|---|
| `id` / `family_id` | string | 主键 / 家庭 |
| `owner_id` | string | 创建者 |
| `title` | string | 1–80 |
| `description` | string | ≤500 |
| `visibility` | `private` \| `shared` | 私有 / 家庭共享 |
| `created_at` / `updated_at` | ISO string | 记录时间 |

### 2.5 `list_collaborators`

`list_id` / `member_id` / `role`（`viewer` \| `editor`）/ `created_at`，复合唯一。
仅用于**显式授权**：共享片单默认所有家庭成员可读；私有片单只有 owner + 被邀请者可见。
`editor` 可编辑片单内任意条目并维护条目；`viewer` 只读。

### 2.6 `items`（影视条目，客观元数据）

| 字段 | 类型 | 校验 | 来源依据 |
|---|---|---|---|
| `id` / `family_id` / `list_id` | string | 必填 | — |
| `title` | string | 必填 1–120 | §3/§5/§6 |
| `original_title` | string | ≤120，可空 | §3 `title` 的补充 |
| `type` | `movie` \| `series` \| `documentary` \| `animation` \| `other` | 枚举必填 | §1 多类型、§3 `type` |
| `year` | number \| null | 整数 1888–(当前年+5) | §6 `type`/年份筛选 |
| `director` | string | ≤120（剧集填主创） | §6 `director` |
| `cast` | string[] | ≤30 项，每项 ≤60 | §6 `actor` |
| `synopsis` | string | ≤2000 | §3 `description`、§5 `description` |
| `cover_url` | string | ≤500；仅 `http/https` 或 `/` 开头相对路径 | §3 `poster_path` |
| `reference_links` | `{label,url}[]` | ≤10 项；`label` ≤60；`url` 仅 http/https | 需求「资料链接」 |
| `tags` | string[] | ≤20 项，每项 1–24，去空白、去重 | §6 `tags`、§7 `tags` |
| `region` | string | ≤60，可空 | 补充字段 |
| `created_by` | string | 创建成员 | §3 `user_id` |
| `created_at` / `updated_at` | ISO string | 记录时间 | §3/§5/§6 |

> `cover_url` / `reference_links` 只做字符串校验与存储，**服务端永不请求这些 URL**，
> 前端 `<img>` 加载失败时降级为 CSS 占位块（不依赖外部图片也能用）。

### 2.7 `member_items`（个人记录，严格私有）

| 字段 | 类型 | 校验 |
|---|---|---|
| `id` | string | 主键 |
| `member_id` / `item_id` | string | 唯一组合 |
| `status` | `want`(待看) \| `watched`(已看) | 枚举必填 |
| `rating` | number \| null | 整数 1–10 |
| `review` | string \| null | ≤2000 |
| `created_at` | ISO string | **首次记录时间**（需求「保留记录时间」） |
| `updated_at` | ISO string | 最近编辑时间 |

无记录 = 「未标记」。删除个人记录 = 回到「未标记」。

---

## 3. 权限矩阵

记 `O`=片单 owner，`A`=家庭管理员，`E`=被授权的 editor 协作者，`V`=viewer 协作者，
`M`=同家庭普通成员，`X`=其他成员（私有片单）。

| 操作 | A | O | E | V | M(shared) | X(private) |
|---|:--:|:--:|:--:|:--:|:--:|:--:|
| 看到片单 | ✅ 共享 + 自己的私有 | ✅ | ✅ | ✅ | ✅ | ❌ 404 |
| 创建片单 | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| 改片单标题/描述/可见性 | ✅ | ✅ | ❌ | ❌ | ❌ | ❌ |
| 删除片单 | ✅ | ✅ | ❌ | ❌ | ❌ | ❌ |
| 管理协作者 | ✅ | ✅ | ❌ | ❌ | ❌ | ❌ |
| 在共享片单新增条目 | ✅ | ✅ | ✅ | ❌ | ✅ | — |
| 在私有片单新增条目 | ❌(非自己) | ✅ | ✅ | ❌ | — | ❌ |
| 编辑/删除**自己创建**的条目 | ✅ | ✅ | ✅ | ❌ | ✅ | ❌ |
| 编辑/删除**他人创建**的条目 | ✅ | ✅ | ✅ | ❌ | ❌ | ❌ |
| 管理家庭成员（增/改/停用/设管理员） | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ |
| 读写**自己**的状态/评分/影评 | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| 读写**他人**的状态/评分/影评 | ❌ 403/404 | ❌ | ❌ | ❌ | ❌ | ❌ |
| 查看条目聚合统计（无归属） | ✅ | ✅ | ✅ | ✅ | ✅ | 仅可见条目 |

- 所有越权读返回 **404**（不泄露资源是否存在），越权写返回 **403**。
- 停用成员的所有会话立即失效；网关身份若映射到停用成员返回 403。
- 删除片单 → 级联删除其条目、协作关系、以及这些条目上的所有个人记录（明确提示不可恢复）。
- 删除条目 → 级联删除该条目的所有个人记录。

---

## 4. API 契约

统一：`Content-Type: application/json`；成功 `{ ok: true, data: ... }`；
失败 `{ ok: false, error: { code, message, fields? } }`；HTTP 400 / 401 / 403 / 404 / 409。

路径在两种形态下相同，只是前缀不同：

- 独立 Docker：`/api/...`、`/`
- fnOS 网关：`/app/kwinklineup/api/...`、`/app/kwinklineup/`（服务端在路由前剥离前缀）

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `api/health` | `{status:'ok', service:'kwinklineup', version, mode}`（服务指纹，金标准 C8） |
| GET | `api/bootstrap` | 当前身份、形态、家庭成员摘要、枚举字典；未登录返回 `member:null` |
| POST | `api/auth/login` | `{username,password}` → `{token, member}`（网关形态返回 400） |
| POST | `api/auth/logout` | 销毁当前会话 |
| POST | `api/auth/password` | 本人改密 |
| GET/POST | `api/members` | 成员列表（admin 全量，其他仅 id/display_name/role）/ 新增成员（admin） |
| PATCH/DELETE | `api/members/:id` | 改角色/展示名/停用（admin）；删除仅允许无数据的成员，否则停用 |
| GET/POST | `api/lists` | 片单列表（按可见性过滤）/ 创建 |
| GET/PATCH/DELETE | `api/lists/:id` | 片单详情 / 修改 / 删除 |
| GET/PUT/DELETE | `api/lists/:id/collaborators[/:memberId]` | 协作者管理 |
| GET/POST | `api/items` | 条目查询（筛选/排序/分页）/ 在指定片单创建条目 |
| GET/PATCH/DELETE | `api/items/:id` | 条目详情 / 修改 / 删除 |
| GET/PUT/DELETE | `api/items/:id/my` | 本人状态/评分/影评（严格私有） |
| GET | `api/items/:id/family-stats` | 聚合：待看数、已看数、评分人数、平均分（不含任何归属信息） |
| GET | `api/tags` | 当前成员可见条目的标签词表（用于筛选下拉） |
| GET | `api/sources` | 数据源配置视图（admin；只回显密钥掩码，无明文凭证） |
| PUT | `api/sources/:id` | 修改协议 / 接入地址 / 详情地址 / 图片地址 / 鉴权 / 密钥 / 超时 / 启停（admin） |
| POST | `api/sources/active` | 切换当前检索源（admin） |
| POST | `api/sources/:id/test` | 真实联调：服务端代理请求，返回 HTTP 状态、上游错误原文、耗时、样例标题（admin） |
| GET | `api/sources/search?q=` | 用当前启用源检索，返回归一化结果（不落库；所有登录成员可用） |
| POST | `api/sources/import` | `{q, externalId, listId}` → 重新拉真实详情 → 归一化 → 校验 → 创建条目（受片单权限约束） |
| GET | `api/sources/refresh/plan?scope=list\|all` | 按权限算出待刷新清单（`listId` 在 `scope=list` 时必填）；**不发外部请求**，上限 200 条 |
| POST | `api/items/:id/refresh` | `{q?, externalId?}` → 服务端重新检索 + 拉详情 → 自动写入或返回 `ambiguous` 候选；不接收前端元数据字段 |

### 4.1 `GET api/items` 查询参数

| 参数 | 取值 | 默认 |
|---|---|---|
| `listId` | 片单 id | 全部可见片单 |
| `type` | `movie,series,documentary,animation,other`，逗号分隔多值 | 全部 |
| `yearFrom` / `yearTo` | 整数 1888–当前年+5 | 不限 |
| `tag` | 单个标签（精确匹配，大小写不敏感） | 不限 |
| `status` | `want` / `watched` / `none`（按**当前成员**的 `member_items` 过滤） | 不限 |
| `q` | 标题/原名/导演/演员/简介 模糊搜索 ≤80 | 不限 |
| `sort` | `created_at` / `updated_at` / `year` / `title` / `type` / `my_rating` | `created_at` |
| `order` | `asc` / `desc` | `desc` |
| `page` / `pageSize` | 1–10000 / 1–100 | `1` / `20` |

响应：`{ items: [...], total, page, pageSize, my: { <itemId>: {status,rating,review,...} } }`
（`my` 只含当前成员自己的记录，服务端不会附带他人记录。）

### 4.2 `POST/PATCH` 校验错误格式

```json
{
  "ok": false,
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "数据校验未通过",
    "fields": [
      { "field": "year", "message": "年份必须是 1888 到 2031 之间的整数" },
      { "field": "cover_url", "message": "只允许 http(s) 链接或以 / 开头的站内路径" }
    ]
  }
}
```

---

## 5. 身份与双形态

```
GATEWAY_PREFIX 已设置 且 请求带 X-Trim-Userid
    → 网关身份（Unix Socket 可信）：按 trim_uid 自动开户/更新 display_name/role
    → X-Trim-Isadmin=true ⇒ role=admin
GATEWAY_PREFIX 未设置（独立 Docker）
    → 完全忽略 X-Trim-*（防伪造），只认 Authorization: Bearer <token>
```

- 服务端 `SOCKET_PATH` 非空 → 监听 Unix Socket；否则监听 `0.0.0.0:${PORT:-8787}`。
- **网络（1.0.20）**：fpk compose 用 `network_mode: bridge` 复用 Docker 内置 bridge，
  不声明 `networks` / `ipam` / `subnet`，不新建网络、不占用额外网段。
  原因是本形态只经 `${TRIM_APPDEST}/app.sock` 一个 Unix Socket 对外（绑定挂载共享给统一网关），
  既无入站端口也无容器间互访需求，独立网络没有任何必要性；
  `scripts/check-package.mjs` 对该契约做阻断式断言，防止 compose 默认网络回归。
- `DATA_DIR` 默认 `./.dev-data`；容器里为 `/data`（fpk 挂 `${TRIM_PKGVAR}/data`，升级保留）。
- 前端 `<base href>` 由服务端按 `GATEWAY_PREFIX` 动态注入；请求恰好等于前缀且无尾斜杠 → 302 补斜杠。
- 页内 API 一律用 `new URL('api/', document.baseURI)` 计算的相对基址，绝不写死 `/api/...`。
- 前端不使用 `crypto.subtle` / `crypto.randomUUID` / `navigator.clipboard`（局域网 IP 非安全上下文，金标准 C11）。

---

## 6. 示例数据（`app/server/seed.js`）

- 1 个家庭「Kwink 家」，4 位成员：`parent`(管理员) / `mother` / `kid` / `guest`，
  演示密码统一 `lineup1234`（README 明示需修改）。
- 3 个片单：
  - 「周末家庭放映」（shared，parent 所有，kid 被授权 editor）
  - 「爸妈的深夜片单」（private，mother 所有）
  - 「自然与纪实」（shared，kid 所有）
- 10 条真实影视元数据，覆盖 5 种类型与 1994–2019 年份，带导演/演员/简介/标签/封面链接/资料链接。
- 6 条个人记录，分布在 3 位成员上，含评分、影评与不同记录时间，用于验证隔离。

---

## 7. 目录结构

```
kwinklineup/                        # 仓库根（布局 A：包目录在子目录）
├── kwinklineup/                    # fpk 包目录（= appname）
│   ├── manifest, ICON.PNG, ICON_256.PNG
│   ├── config/{privilege,resource}
│   ├── app/ui/{config,images/}
│   ├── app/docker/{docker-compose.yaml,Dockerfile,.dockerignore}
│   ├── app/server/*.js              # 后端（零依赖）
│   ├── app/www/*                    # 前端（静态）
│   ├── cmd/*                        # 9 个生命周期脚本
│   └── wizard/
├── deploy/                         # 独立 Docker 两份 compose（Linux / Windows）
├── docs/{RESEARCH.md,VERIFICATION.md}
├── scripts/                        # 打包、门禁、版本同步、产物修补、假网关
├── tests/                          # 单测 / API 冒烟 / 协议冒烟
├── releases/                       # 唯一产物落点（版本化 fpk + build-log.json）
└── README.md / DESIGN.md / AGENTS.md / package.json
```

---

## 8. 外部元数据数据源（2026-11-09 放宽边界后新增）

### 8.1 选型与约束

用户明确要求「免费优先、可用性优先、合规状态不作为筛选条件、允许第三方爬虫镜像」。
内置 5 个平台槽位、4 种协议适配器（`douban` / `wmdb` / `tmdb` / `tvmaze`），
第 5 个 `custom` 用于任意兼容镜像或自建反代。取舍与实测连通性见 `docs/RESEARCH.md` §9。

硬边界不变：只读写元数据字段，**不引入播放链接、不碰真实媒体文件**；
封面 / 资料链接仍只是 URL 字符串，服务端不下载图片、不抓取视频。

### 8.2 配置数据模型

独立文件 `DATA_DIR/metadata-sources.json`（与 `lineup.json` 物理隔离，原子写，尽力 0600）：

```json
{
  "schema": 1,
  "active": "douban",
  "sources": [
    {
      "id": "douban", "protocol": "douban", "enabled": true,
      "baseUrl": "https://movie.douban.com",
      "detailBaseUrl": "https://m.douban.com",
      "imageBaseUrl": "",
      "authMode": "none",
      "token": "",
      "timeoutMs": 8000,
      "lastTest": { "ok": true, "status": 200, "message": "连接成功（HTTP 200）", "sample": "肖申克的救赎", "elapsedMs": 292, "at": "..." }
    }
  ]
}
```

- `authMode`：`none` / `api_key`（查询参数）/ `bearer`（请求头）。
- 凭证**不进** `lineup.json` / 前端 / 日志 / `.fpk` / Git；`publicView()` 只输出掩码。
- 掩码回传保留原值，显式空串清空；配置文件损坏时**拒绝启动**，与 `store.js` 口径一致。
- 接入地址只接受 `http(s)` 绝对 URL（拒绝 `javascript:` / `data:` / 协议相对 URL）；
  错误信息经 `safeTarget()` 只输出 `origin + pathname`，`api_key` 不外泄。

### 8.3 权限与请求流

| 动作 | 权限 | 说明 |
|---|---|---|
| 读 / 改 / 切换 / 测试 / 启停配置 | **仅 admin** | 普通成员读配置 403、改配置 403 |
| 检索 `GET api/sources/search` | 所有登录成员 | 只认当前 `active` 且 `enabled` 的源，成员不能借参数换接入地址 |
| 导入 `POST api/sources/import` | 所有登录成员 + `canCreateItem` | 复用片单权限矩阵，越权 403 / 不可见 404 |

```
配置页(admin) ──PUT/POST──> sources-config.js ──> metadata-sources.js ──fetch──> 外部平台
检索弹窗 ──GET search────> 服务端代理 ────────────────────────────────────────────┤
            └─POST import─> 重新拉详情 → 归一化 → validateItem → insertItem → lineup.json
```

前端 CSP `connect-src 'self'`，外部请求**只能**由服务端发起；
`api.js` 的 `handle()` 已改为 async 以支持 await 检索 / 测试连接 / 导入。

### 8.4 字段归一化映射

| 应用字段 | 豆瓣 rexxar 详情 | WMDB | TMDB | TVmaze |
|---|---|---|---|---|
| `title` | `title` | `data[0].name` | `title` / `name` | `name` |
| `original_title` | `original_title` | `originalName` | `original_title` / `original_name` | — |
| `year` | `year` | `year` | `release_date` / `first_air_date` | `premiered` |
| `type` | `type` + `genres` 推导 | `type` | `media_type` | `type`（Reality→other） |
| `director` | `directors[].name` | — | — | — |
| `cast` | `actors[].name` | — | — | — |
| `synopsis` | `intro` | `data[0].description` | `overview` | `summary`（剥 HTML） |
| `cover_url` | `cover_url` / `pic.large` | `data[0].poster` | `imageBaseUrl + /t/p/w500 + poster_path` | `image.medium` |
| `tags` | `genres[]` | `data[0].genre` | — | `genres[]` |
| `reference_links` | 豆瓣条目页 | 豆瓣 + IMDb | TMDB 条目页 | TVmaze + IMDb |

归一化后统一按 `validate.js` 约束裁剪（标题 120、简介 2000、演员 30×60、标签 20×24、
资料链接 10 条且必须 http(s)），保证外部脏数据不会导致导入失败或写入越界值。
现有 `type` 五值枚举没有「综艺」，真人秀归 `other` 并保留「真人秀」标签。

### 8.5 失败语义

- 测试连接**不抛异常**，返回 `{ok, status, message, sample, elapsedMs}`，写回 `lastTest`；
  `message` 含真实 HTTP 状态与上游错误体（如 `HTTP 401 · 上游：Invalid API key`）。
- 检索 / 导入遇上游失败 → `502 UPSTREAM_ERROR`，`message` 含真实原因与不含 query 的目标地址。
- 停用 → `409 SOURCE_DISABLED`；未填接入地址 → `400 SOURCE_NOT_CONFIGURED`；
  缺关键词 → `400` + `fields`；找不到条目 → `404`。
- 豆瓣详情接口不可用时**降级**：仍按检索结果创建条目，响应回传 `warning`，
  前端提示「主创/简介可能为空」，不阻断可用性。
- 豆瓣**检索**双通道（2026-11-14 端点复测后新增）：主通道 `detailBaseUrl + /rexxar/api/v2/search/movie`
  （单独限 6s），失败自动回退 `baseUrl + /j/subject_suggest`（第三方兼容镜像通常只实现旧端点）；
  两路都失败时把两条真实原因一起回传，不吞成笼统 502。实测依据见 `docs/RESEARCH.md` §9.4。

---

## 9. 已有条目刷新元数据（1.0.5 新增）

### 9.1 用户拍板的三条策略

| 维度 | 选择 | 理由 |
|---|---|---|
| 字段覆盖 | **覆盖客观字段** | 年份 / 类型 / 导演 / 演员 / 简介 / 封面 / 地区以数据源为准；标题与标签要保护手工整理成果 |
| 匹配判定 | **高相似才自动** | 只有确定是同一部片才静默写入，其余一律弹窗让人确认 |
| 检索数据源 | **仅当前启用源** | 与「从数据源添加」行为一致，请求量可控、结果可预期 |

### 9.2 两阶段流程

```
① GET  api/sources/refresh/plan?scope=list&listId=... | ?scope=all
        └─ 只按 canViewList + canEditItem 算清单，不发任何外部请求，上限 200 条
                       ↓ 前端逐条串行
② POST api/items/:id/refresh   { q?, externalId? }
        ├─ 服务端用当前启用源重新检索（q 缺省用条目标题）
        ├─ chooseBest → auto 时：enrich → toItemInput → mergeMetadata → validateItem → 原子落盘
        └─ chooseBest → ambiguous 时：返回 { status, q, reason, candidates }，不写库
                       ↓ 用户在弹窗里选一条
   POST api/items/:id/refresh   { q, externalId }
        └─ 服务端再次检索并用 externalId 定位，**不接收前端传来的任何元数据字段**
```

清单与写入分离的好处：进度是真实的、可随时中止、单条失败不拖垮整批；
刷新过程中数据源变更也不会让前半批和后半批用不同源而毫不知情（每次请求都重取当前启用源）。

### 9.3 自动 / 不确定判定（`metadata-refresh.js`）

标题先做 NFKC + 小写 + 去括号内容 + 去标点空白的规范化，再用字符二元组 Dice 相似度评分。

| 结果 | 条件 |
|---|---|
| **auto（自动写入）** | 候选标题或原名与条目规范化后一致 **且** 年份一致或任一侧缺失 **且** 没有第二个相近候选（相似度 ≥ 0.6 且与最佳分差 ≤ 18） |
| **ambiguous（弹窗）** | 无检索结果 / 年份冲突 / 存在多个相近候选 / 只有模糊匹配 |

弹窗返回最多 6 个候选（含标题、原名、年份、封面、来源链接），以及人能读懂的 `reason`。

### 9.4 字段合并策略

| 策略 | 字段 |
|---|---|
| 覆盖（上游有值且不同） | `type` `year` `director` `cast` `synopsis` `cover_url` `region` |
| 仅在为空时补齐 | `original_title` `tags` |
| 永不改写 | `title` |
| 合并去重 | `reference_links`（最多 10 条） |

上游缺字段时**保留原值**；`type: 'other'` 兜底值不覆盖已有有效类型；
合并结果会再跑一次 `validateItem`，避免上游脏数据写进库。
`member_items`（个人状态 / 评分 / 影评）完全不参与刷新。

### 9.5 权限与边界

- 清单与写入都要求 `canViewList` + `canEditItem`；越权读 404、越权写 403。
- 只用当前 `active` 且 `enabled` 的源；停用返回 `409 SOURCE_DISABLED`，未配置返回 `400 SOURCE_NOT_CONFIGURED`。
- 一次最多 200 条（超出时 `truncated: true`）；不自动跨源兜底；不引入播放链接或真实媒体文件。
- 前端 CSP 仍是 `connect-src 'self'`，外部请求一律服务端代理。

### 9.6 前端批量状态机

`refreshUi` 单例 + `processNext()` 串行推进；每条之间间隔 140ms（降低触发上游风控概率）；
展示进度条、当前条目、成功 / 跳过 / 需确认 / 失败计数与逐条日志；
支持「跳过本条」「换关键词重试」「采用这条候选」「**全部采用最佳候选**」「中止」；
**连续 3 次失败自动中止**，关闭弹窗即置 `running = false` 并提示剩余条数，不再发后续请求。

**批量采用（1.0.8）**：`refreshUi.autoAccept` 为 `true` 时，`processNext()` 收到
`ambiguous` 不再设置 `ui.pending`，而是取 `candidates[0]`（服务端已按匹配分降序）
走 `writeConfirmed()` 再发一次 `POST items/:id/refresh`（带 `q` + `externalId`），
仍由服务端重新检索定位并写入；`candidates` 为空则计 `skipped` 并继续下一条。
计数单列 `stats.autoAccepted`（界面「批量采用 N」）。单条「采用」与批量路径
复用同一个 `writeConfirmed()`，推进统一走 `advanceRefresh()`，因此
**点单个「采用」后仍会继续处理下一条**，不会跳过其余待确认条目；
进度文案显示「还剩 N 条」，避免误以为队列已结束。

### 9.7 失败语义

上游失败 → `502 UPSTREAM_ERROR`（含真实原因与不含 query 的目标地址）；
候选里找不到 `externalId` → `404`；条目缺标题 → `400` + `fields`；
权限不足 → `403` / `404`。所有失败都只影响当前这一条，已成功写入的条目不会被回滚。

---

## 10. 前端界面架构（1.0.6 UI 现代化改版）

用户拍板的方向是「**亮暗双主题**」+「**结构重构**」：允许重排 HTML 骨架与卡片渲染模板，
但**不改数据模型、不改 API 契约、不改权限矩阵**（1.0.3 数据源、1.0.5 刷新功能零改动）。
参考依据与取舍见 `docs/RESEARCH.md` §10。

### 10.1 不破的硬约束

| 约束 | 落点 |
|---|---|
| 零 npm 依赖 / 零构建 | `app/www/{index.html,assets/app.js,assets/styles.css}` 即产物，无框架、无打包器、无外部字体 / 图标库 |
| 相对路径 | `API_BASE = new URL('api/', document.baseURI).href`；`<base href="__BASE_HREF__">` 由服务端按 `GATEWAY_PREFIX` 动态注入 |
| CSP | `server.js` 仍是 `script-src 'self'` / `connect-src 'self'` / `base-uri 'self'`；**没有内联脚本、没有内联事件处理器**，统一事件委托 |
| 局域网 IP 可用 | 只用 `localStorage` / `matchMedia`，不依赖 `crypto.subtle` / `clipboard` 等仅在安全上下文可用的 API |
| 服务端占位符 | `__BASE_HREF__` / `__APP_VERSION__` 保持不动 |

### 10.2 双主题

- `styles.css` 的 `:root` 定义亮色变量（`--bg / --surface-* / --text* / --primary* / --border* / --shadow-* / --overlay-* / --want-* / --watched-* / --radius*` 等），
  `[data-theme="dark"]` **同名覆盖**；组件不写死色值。`color-scheme` 同步设为 `light` / `dark`，原生控件配色一致。
- `app.js` 的 `applyTheme(theme, persist)` 在 `<html data-theme="…">` 上切换，并同步把所有 `.theme-btn` 的
  SVG 图标（`moon` / `sun`）、`title`、`aria-label` 一起更新；`toggleTheme()` 由 `data-action="theme-toggle"` 事件委托触发。
- 偏好键 `THEME_KEY = 'kwinklineup.theme'` 存 `localStorage`；`preferredTheme()` 在未手动选过时跟随
  `window.matchMedia('(prefers-color-scheme: dark)')`；存储不可用时静默降级为本次会话生效。
- 入口顺序固定：`hydrateIcons(); applyTheme(preferredTheme(), false); boot();` —— 先注入图标再定主题再启动。
- **不给 `body` 加背景色过渡**：切换瞬间变量已变而计算样式仍在动画中，会出现「深色组件 + 亮背景」割裂
  （浏览器实测后已移除该 transition）。
- 主题是**浏览器本地偏好**，不写进 `lineup.json`、不随账号同步；换设备 / 换浏览器不跟随是预期行为。

### 10.3 图标系统

`ICONS` 是冻结的内联 SVG path 常量表（`film / moon / sun / search / plus / refresh / users / database /
key / logout / info / grid / sliders / folder`）；`icon(name)` 生成 `<svg class="icon">`，
`hydrateIcons()` 把带 `data-icon` 的占位槽一次性填入并移除该属性。
**不用 `<use href="#id">`**：`<base href>` 被服务端动态注入后，片段标识符会被解析到带前缀的地址而失效；
也不引外部图标库 / 字体，避免离线与 CSP 问题。

### 10.4 结构与渲染模板

| 区域 | 结构 |
|---|---|
| 顶栏 | 品牌（小号）+ 居中 `.topbar-search` + `.topbar-actions` 图标按钮组（主题 / 关于 / 数据源 / 成员 / 改密 / 退出）；按钮 ID 与 `data-action` 全部保留 |
| 侧栏 | 「我的片单」+ 方形新建按钮；`renderListNav()` 每个片单带 `folder` 图标、`.ln-name`、条目计数 |
| 工具栏 | 胶囊筛选（类型 / 标签 / 状态 / 年份 / 排序 / 方向 / 重置）+ 第二行「从数据源添加」「全局刷新元数据」+ 结果计数；所有筛选控件 ID 不变 |
| 卡片 | `itemCard()` 输出 `.cover-wrap`（封面 / 降级块 / `.type-badge` / `.score-badge` 评分 / `.card-overlay`）与 `.item-body`（标题 / 原名 / 年份·地区 / 个人状态） |
| 详情 | `showItemDetail()` 输出 `.detail-hero`（海报 + `.detail-kicker` + 标题 + chips + 资料链接）+ `.detail-meta-grid` +「简介 / 我的记录 / 家庭聚合」三个 `.detail-section`；海报加载失败降级为片名前两字 |

`index.html` 仍只有 1 个 `data-action` 事件委托入口；改版后静态检查确认 **36 个 `data-action` 全部有 switch case**、
所有 `data-icon` 都在 `ICONS` 中定义、关键 ID 无缺失。登录页也放了浮动主题按钮，未登录时即可切换。

### 10.5 可访问性与窄屏

- 操作层同时响应 `:hover` 与 `:focus-within`，键盘 Tab 可达；按钮保留文字标签（详情 / 状态·影评 / 编辑 / 删除）。
- `@media (hover: none)`：`.card-overlay` 常驻并收窄到底部，隐藏简介与标签但保留全部操作按钮。
- `@media (max-width: 1080px)` 收窄搜索、隐藏排序；`@media (max-width: 860px)` 单列布局、搜索换行独占、详情 hero 纵向排列。
- `@media (prefers-reduced-motion: reduce)` 关闭过渡与动画。
- `data:` SVG favicon 消除浏览器默认 `favicon.ico` 请求产生的 404；CSP `img-src` 本就允许 `data:`，**未放宽任何 CSP 指令**。

### 10.6 验证边界

本地已验证：单测 / API 冒烟（含负向断言）/ 协议冒烟 / 结构门禁；
浏览器验证覆盖独立 TCP 与网关前缀两种形态下的亮暗主题切换、hover 浮层 `opacity 0 → 1`、
详情 hero、窄屏常驻操作层、控制台 0 错误。
真机（fnOS 桌面、局域网 IP、手机浏览器）按 `docs/VERIFICATION.md` I 组由客户执行。

### 10.7 封面来源、Referrer 与「点击封面进详情」（1.0.7）

**封面数据的三条来源互不混淆**（都只是 URL 字符串，服务端不请求、不下载、不缓存）：

| 来源 | `cover_url` 内容 | 视觉 |
|---|---|---|
| `seed.js` 示例条目 | `https://placehold.co/300x450/<色>/f8fafc?text=<片名>` | 纯色底 + 英文片名文字图，**不是电影海报** |
| 「从数据源添加」 | `META.toItemInput()` 把 `hit.coverUrl` 映射为 `cover_url` | 数据源返回的真实海报 |
| 「刷新元数据」 | `applyRefresh()` → `mergeMetadata()`，`OVERWRITE` 含 `cover_url` | 覆盖示例占位图 |

浏览器直连图片地址；加载失败走 `img.error` → `.broken` → `.cover-fallback`
（片名前两字的渐变占位块）。

**封面 URL 优先级（1.0.8，含归因更正）**：豆瓣返回两类封面，只有一类能在浏览器直接显示
（2026-11-14 `curl` + 真实浏览器实测，同一张 `p2614988097.jpg`）：

| 来源 | 形态 | 无 Referer | 本地 / NAS IP Referer | 豆瓣站内 Referer | 浏览器 `<img>` |
|---|---|---|---|---|---|
| 检索 `target.cover_url` | `qnmob3-sign.doubanio.com/…?sa_cv=…&sa_ct=…` | `200` 真图 | `403` | `200` 真图 | **加载成功** `120×175` |
| 详情 `d.cover_url` / `d.pic.large` | `imgN.doubanio.com/…/m_ratio_poster/…` | **`418`（14 B 假图）** | **`403`** | `200` 真图 | **失败**，Console `418` |

`normalizeDoubanDetail()` 取 `pickUrl(hit.coverUrl || d.cover_url || d.pic.large)`：
优先保留检索签名 URL，详情静态值只在检索没给封面时兜底。
**1.0.7 写的「防盗链不触发、已撤回」只对签名 URL 成立，对详情静态 URL 不成立，在此更正**——
刷新时正是详情值覆盖了检索值，才导致「刷新后还是没有封面」。
浏览器无法伪造 Referer（`<img referrerpolicy>` 只能不发 / 发同源），
`server.js` 的 `Referrer-Policy: no-referrer` 与 4 处 `<img referrerpolicy="no-referrer">`
用途是**防止统一网关或用户反向代理覆盖 / 移除响应头**，不是本问题的修复手段，也不放宽 CSP。
签名 `sa_cv` / `sa_ct` 必须原样保留（剥掉只回 12 字节占位 PNG）；实测 30 分钟前签发的
URL 仍 200，**小时 / 天级长期有效性未验证**，失效后走上述降级路径，重新刷新即可续期。
**存量条目不会自动改写**：从 1.0.7 及更早版本升级后需再跑一次刷新。

**封面清晰度（2026-12-07 补充）**：上表里的 `120×175 / 5.8 KB` 不是图片源上限，
而是检索接口在 `imageView2` 参数里写死了 `h/120`。签名 `sa_cv` / `sa_ct` 不覆盖该参数；
同一张图把 `h` 改成 `600` 返回 `600×873 / 105 KB`，改成 `1200` 返回 `1080×1572 / 289 KB`，
两者均 HTTP 200 且签名逐字不变。`normalizeDoubanSuggest()` 与 `normalizeRexxarSearch()`
统一经 `upscaleDoubanCover()` 把小于 600 的 `h` 提到 600；静态 `imgN` URL、
`placehold.co` 占位图与不含 `imageView2` 的地址不走这条路径。
改动只影响新写入的 `cover_url`，存量条目仍需重跑一次刷新才能换成大图；
单图体积由约 6 KB 增至约 100 KB，这是清晰度提升的确定代价。

**点击封面进详情契约**：`.cover-wrap` 带 `data-action="item-detail" data-id` +
`role="button" tabindex="0"` + `aria-label` / `title`，CSS 给 `cursor: pointer`
与 `:focus-visible` 焦点环。仍走全局 `document` click 委托：命中浮层按钮时
`closest('[data-action]')` 先命中按钮本身，4 个操作按钮不受影响；命中浮层空白 /
图片 / fallback / 角标时向上命中 `.cover-wrap` → `showItemDetail(id)`。
新增 `keydown` 委托补 Enter / Space，仅当 `e.target === el` 时 `el.click()`，
避免与浮层原生按钮的默认 click 重复触发。详情仍是应用内弹窗，不是独立页面；
跳外链只发生在弹窗里的资料链接（`target="_blank" rel="noopener noreferrer"`）。
