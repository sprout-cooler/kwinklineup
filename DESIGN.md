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
