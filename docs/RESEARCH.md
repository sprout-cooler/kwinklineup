# 同类项目调研记录（GitHub）

> 本文记录「片单」项目在字段设计、功能组织、权限模型上的**真实取证**。
> 取证时间：2026-11-07。所有条目均来自实际抓取到的仓库 README / 文档内容，
> 未做任何推测性补全；只在最后一节写「借鉴了什么、没借鉴什么」的判断。

## 1. FuzzyGrim/Yamtrack（自托管媒体追踪，Django + SQLite/PostgreSQL）

来源：<https://github.com/FuzzyGrim/Yamtrack>（README 原文抓取）

README 功能条目原文（摘录）：

- `Track movies, tv shows, anime, manga, games, books, comics, and board games.`
- `Save score, status, progress, repeats (rewatches, rereads...), start and end dates, or write a note.`
- `Keep a tracking history with each action with a media, such as when you added it, when you started it, when you started watching it again, etc.`
- `Create custom media entries, for niche media that cannot be found by the supported APIs.`
- `Create personal lists to organize your media for any purpose, add other members to collaborate on your lists.`
- `Multi-users functionality allowing individual accounts with personalized tracking.`
- `Easy deployment with Docker via docker-compose with SQLite or PostgreSQL.`

**借鉴点**：媒体类型要多值枚举；`status / score / note / 时间戳` 是个人追踪记录的核心字段；
「个人列表 + 邀请成员协作」是共享片单的通行组织方式；多用户下追踪数据按账号隔离。

## 2. bonukai/MediaTracker（TypeScript + Express + SQLite/Knex + AJV）

来源：<https://github.com/bonukai/MediaTracker>；架构综述：<https://deepwiki.com/bonukai/MediaTracker>

README Features 原文：`notifications / calendar / multiple users / REST API / watchlist / docker image / import from Trakt / import from goodreads`；
Import 表格原文：`Trakt → Watchlist, watched history, ratings`。架构综述里记录的技术栈：
`Express.js`、`SQLite (default) or PostgreSQL via Knex.js`、`AJV schema validation`、`Passport.js local strategy`。

**借鉴点**：REST API + 明确的服务端输入校验（AJV）是这个规模项目的标准做法；
SQLite 足以支撑家庭规模；多用户是同级能力而非附加项。

## 3. thissaksham/CineTrack（原 CineWatch，React + Supabase，RLS）

来源：<https://github.com/thissaksham/CineTrack>（README `Database Schema` 原文抓取）

`watchlist` 表字段原文：

| 字段 | 类型 | 说明 |
|---|---|---|
| `id` | uuid | Primary Key |
| `user_id` | uuid | FK to `auth.users` (RLS Owner) |
| `tmdb_id` | int | ID from TMDB |
| `type` | varchar | `movie` or `show` |
| `title` | varchar | Title of the media |
| `poster_path` | varchar | TMDB image path |
| `vote_average` | decimal | Rating |
| `status` | varchar | Current watch status |
| `metadata` | jsonb | Full TMDB object cache |
| `last_watched_season` / `progress` | int | TV 进度 |
| `created_at` / `updated_at` | timestamp | 记录时间 |

Security 章节原文：`Row Level Security (RLS): Users can only access their own data`、`Input Validation: All user inputs are validated`。
早期版本的 `status` 枚举为 `plan_to_watch`（默认）/ `watched` / `dropped`。

**借鉴点**：`type / title / poster_path / status / metadata / created_at / updated_at` 的字段划分；
`user_id` 作为行级归属；状态使用小型字符串枚举；输入校验单独成层。

## 4. harinlim/my-anime-watch-list（协作式片单，Postgres + RLS）

来源：<https://github.com/harinlim/my-anime-watch-list>（README `Data Schema` 与 API 列表原文抓取）

Data Schema 原文：

- `anime`：Saved anime resources
- `users`：User profile information
- `user_reviews`：`User reviews on anime watch status and ratings`
- `watchlists`：User anime watchlists
- `watchlists_anime`：Anime added to watchlists
- `watchlists_users`：`Users (collaborators) added to watchlists as owner, editor, or viewer`

API 原文：`/api/watchlists/:watchlistId/users/:userId PATCH: Update collaborator role in the watchlist`、
`DELETE: Remove a collaborator from the watchlist`；请求体 `{ userId, role: 'editor' | 'viewer' }`。

**借鉴点**：`owner / editor / viewer` 三级协作角色；影评与片单成员关系各自独立成表；
协作成员管理用 `PATCH/DELETE` 单资源接口。本项目把它收敛成 `list_collaborators(list_id, member_id, role)`。

## 5. Watchlist-SQL-Project（最小 MySQL 片单表）

来源：<http://github.cc/MilanBeharee27/Watchlist-SQL-Project>（搜索结果中的 README 原文）

字段原文：`id / title / description / review TEXT / rating INT(0 to 5) / watched_status ENUM('watched','skipped','pending') / created_at TIMESTAMP`。

**借鉴点**：`review`、`rating`、`watched_status`、`created_at` 的最小集合；评分使用有界整数。

## 6. xwcyg6 书影清单管理工具（Flask + SQLite）

来源：<https://www.webkkk.net/xwcyg6/Computer-based-book-and-movie-list-management-tool>（README 数据库模型原文）

`items` 表：`id / title VARCHAR(200) / category / type / author / director / actor / rating INTEGER 1-5 / status want|watching|finished / remark VARCHAR(500) / progress(JSON) / tags VARCHAR(200) 逗号分隔 / create_time DATETIME`。
`users` 表：`id / username VARCHAR(50) UNIQUE / hashed_password / created_at`。

**借鉴点**：`director / actor / tags / 备注 / 创建时间` 的中文场景字段；用户名唯一 + 密码摘要存储。

## 7. subhnet/subh-movie-tracker（CSV 字段）

来源：<https://git.codeproxy.net/subhnet/subh-movie-tracker>（README CSV Schema 原文）

`title, rating, watchedDate, scrapedDate, notes, tags (semicolon-separated), rewatched`。

**借鉴点**：把「标签」和「个人备注/观看日期」与客观元数据分开存。

---

## 8. 归纳：本项目采纳 / 不采纳

| 结论 | 依据 | 本项目做法 |
|---|---|---|
| 客观元数据与个人追踪必须分表 | §1 `personalized tracking`、§3 `user_id` RLS、§4 `user_reviews` 独立表、§7 个人 notes 独立列 | `items`（家庭元数据）与 `member_items`（每人私有：状态/评分/影评/时间）分开 |
| 类型用枚举、状态用小型枚举 | §1 多类型、§3 `type=movie\|show`、§5 `watched_status ENUM`、§6 `status` | `type` 五值；`status` 两值 `want/watched`（严格按需求「待看/已看」，不加 `dropped/watching`） |
| 片单要有协作者角色 | §1 `add other members to collaborate`、§4 `owner/editor/viewer` | `list_collaborators` + `visibility(private/shared)` |
| 时间戳不少于 `created_at / updated_at` | §3、§5、§6 | 所有实体均带；个人记录额外带 `created_at`（首次记录时间） |
| 服务端输入校验单独成层 | §2 AJV、§3 Input Validation | `app/server/validate.js` 纯函数层 + 统一 400 响应 |
| 用户名唯一 + 密码摘要 | §6 `username UNIQUE / hashed_password` | `members.username` 唯一 + `scrypt` 摘要 + 会话令牌 |
| **不采纳**：多对多「条目 ↔ 片单」 | §4 `watchlists_anime` | 采用一对多（条目归属唯一片单）。理由：多对多会让「私有片单的条目可见性」向全家庭目录传播，需额外一整套可见性推导；需求只要求片单内条目管理与跨片单筛选，一对多即可满足且不引入额外复杂度 |
| **改为采纳**：外部元数据数据源（仅检索 / 补全，不含播放链接） | 用户 2026-11-09 明确放宽原边界，要求「免费、可用性优先，合规状态不作为筛选条件，第三方爬虫镜像可用」 | 见 §9：服务端代理检索、平台可切换、凭证隔离；只写入元数据字段，绝不引入播放链接与真实媒体文件。日历 / 通知 / 导入导出 / 播放进度同步仍不采纳 |
| **不采纳**：Redis/PostgreSQL/Celery 等多服务编排 | §1/§2 | 家庭规模、单进程、纯 JS JSON 存储即可，避免原生模块（金标准 C1） |

### 需求里「状态」一词的解释（有依据的判断）

需求写「按类型、年份、标签、**状态**的筛选和排序」，但条目本身是客观元数据、没有生产状态；
§3/§5/§6 里 `status / watched_status` 都指**用户维度的观看状态**。
因此本项目把「状态筛选」定义为「**当前登录成员**对该条目的 `待看 / 已看 / 未标记`」，
不引入条目级别的额外状态字段。此为设计判断，已在 `DESIGN.md` 明示。

---

## 9. 外部数据源调研（2026-11-09，边界放宽后补做）

用户明确把取舍改为「免费优先、可用性优先、合规状态不作为筛选条件、第三方爬虫镜像也可以」，
因此 §8 里「不采纳外部元数据 API」的结论被覆盖。本节为重新检索与**实测**的结果。

### 9.1 本机连通性实测（`curl` + Node 22 内置 `fetch`，2026-11-09）

| 端点 | HTTP | 结论 |
|---|---|---|
| `movie.douban.com/j/subject_suggest?q=流浪地球` | 200 | 免费、无 key、直连可用 |
| `m.douban.com/rexxar/api/v2/movie/1292052?for_mobile=1` | 200 | 免费、无 key；需 `Referer: m.douban.com/` |
| `m.douban.com/rexxar/api/v2/tv/36540851?for_mobile=1` | 200 | 综艺《现在就出发 第二季》详情可返回 |
| `movie.douban.com/j/search_subjects?type=tv&tag=综艺` | 200 | 综艺覆盖确认 |
| `m.douban.com/j/subject_suggest` / `movie.douban.com/rexxar/...` | 404 / HTML | **单域名不能同时覆盖搜索与详情** → 需两个可填地址 |
| `api.wmdb.tv/api/v1/movie/search?q=英雄本色&lang=Cn` | 200 | 中英双语镜像可用；第二次请求出现 SSL 偶发失败 |
| `api.tvmaze.com/search/shows?q=breaking bad` | 200 | 免费、无 key、直连可用 |
| `api.tmdb.org/3/movie/550`（无 key） | 401 | `status_code:7 Invalid API key` → **域名可达，只差免费凭证** |
| `api.themoviedb.org/3/movie/550` | 000 超时 | 主域名不可达 |
| `image.tmdb.org/t/p/w500/...` | 000 | 图片域名不可达 → 图片地址需可配置 |
| `api.bgm.tv/...` | 000 超时 | 境内直连不通，排除 |

> 「本机实测」是开发侧沙箱证据，**不等于 NAS 真机**；真机网络可达性按
> `docs/VERIFICATION.md` G 节由客户验证。

### 9.2 取舍

| 结论 | 依据 | 本项目做法 |
|---|---|---|
| 默认源选豆瓣网页端 | 唯一同时满足免费 + 零注册 + 国内直连 + 中文电影/剧集/综艺/动画全覆盖 | `active=douban`，搜索 `subject_suggest` + 详情 `rexxar v2` |
| 搜索与详情拆成两个可填地址 | 实测 `m/j` 404、`movie/rexxar` 返回 HTML | `baseUrl` + `detailBaseUrl` 双字段，第三方镜像填同一地址即可 |
| 不绑定单一平台 | 免费镜像随时可能失效、TMDB 域名可达性因网络而异 | 5 个平台槽位 + 4 种协议适配器 + `custom` 兼容镜像 |
| 合规状态不筛选，但风险如实写清 | 用户明确要求 | 文档与应用「关于」页如实提示改版 / 风控 / 稳定性风险，不阻塞功能 |
| 仍排除播放链接与真实媒体 | 原项目硬边界未被放宽 | 聚合数据（返回播放链接）、阿里云智（企业资质）、猫眼（商务合同）全部排除 |
| TMDB 需 Key、图片需反代 | 实测 401 / 图片域名 000 | `authMode` 可切 `api_key` / `bearer`，`imageBaseUrl` 可填反代 |

### 9.3 真实联调结果（非模拟接口）

服务端代理真实请求跑通「配置保存 → 测试连接 → 检索 → 一键补全」全链路，23 项断言全绿：
豆瓣 `HTTP 200` / 样例「肖申克的救赎」/ 292ms；检索「流浪地球」4 条；
补全落库为 `2019 / 导演郭帆 / 演员 28 人 / 封面 / 真实简介 / 豆瓣条目链接`；
TMDB 无 Key 返回真实 `HTTP 401 · Invalid API key`。
凭证掩码、`lineup.json` 隔离、权限、启停、502 错误提示均通过。

### 9.4 端点复测与检索通道切换（2026-11-14，Node 22 内置 `fetch`）

开发「批量刷新元数据」时真实联调出现 `502`，取服务端错误体后确认是上游超时，
逐端点复测结果如下（同一台机器、同一进程、相同 UA / Referer）：

| 端点 | 结果 | 结论 |
|---|---|---|
| `movie.douban.com/j/subject_suggest?q=星际穿越` | 8s / 12s 两次均 `TimeoutError` | 旧检索端点在本机网络下已不可达 |
| `movie.douban.com/`（首页） | 9s `TimeoutError` | 是**整域**不通，不是某个路径被拒 |
| `m.douban.com/j/subject_suggest` / `www.douban.com/j/subject_suggest` | 404 / 404 HTML | 不能靠换子域延用旧路径 |
| `m.douban.com/rexxar/api/v2/search/movie?q=星际穿越` | **200，约 0.6s** | 可用替代检索通道 |
| `m.douban.com/rexxar/api/v2/search/tv?q=黑镜` | 404 | 剧集也在 `/search/movie` 里返回，`target_type=tv` |
| `m.douban.com/rexxar/api/v2/movie/1889243?for_mobile=1` | **200** | 详情端点未受影响 |
| `api.wmdb.tv/api/v1/movie/search?q=星际穿越&lang=Cn` | 200，`total=4` | 备份源仍可用 |
| `api.tvmaze.com/search/shows?q=Interstellar` | 200 `[]` | 可达但不覆盖电影 |

实测 `/search/movie?q=黑镜` 返回 `target_type=tv` 的《黑镜 第一季》，
`/search/movie?q=舌尖上的中国` 返回纪录片，`/search?q=` 通用端点会混入小组讨论等内容行。
因此检索归一化新增两条约束：**只保留 `target_type` 为 `movie|tv`（或 `layout=subject`）的行**；
用 `target_type` 决定先拉 `movie` 还是 `tv` 详情。

**落地做法**：`metadata-sources.js` 的豆瓣适配器改为双通道——
主通道 `detailBaseUrl + /rexxar/api/v2/search/movie`（单独限 6s），
失败自动回退 `baseUrl + /j/subject_suggest`（第三方兼容镜像通常只实现旧端点），
两路都失败时把两条真实原因一起回传，不吞成笼统 502。
修复后「测试连接 → 检索 → 自动刷新 → 确认候选 → 无结果弹窗」真实联调 11/11 通过。

> 结论只覆盖**本机网络**。NAS 真机可达性仍按 `docs/VERIFICATION.md` G / H 组由客户验证。

---

## 10. 界面参考调研（2026-11-14，UI 现代化改版）

用户要求「去 GitHub 搜索类似的项目，参考 UI 对现有项目 UI 做现代化改版」。
检索方式：GitHub 仓库检索（复合 query 返回 0 条后拆成 `topic:watchlist stars:>500`、
`media tracker in:name,description stars:>1000` 等简单检索式）+ 读取候选仓库 README 中的
**真实界面截图**；仓库元数据再用 `api.github.com/repos/<owner>/<repo>` 逐条复核，避免凭印象写错名字。

### 10.1 候选与取证（stars 为 2026-11-14 实测快照）

| 仓库 | GitHub API 描述 | stars | README 截图里的界面特征 | 是否采纳 |
|---|---|---|---|---|
| [FuzzyGrim/Yamtrack](https://github.com/FuzzyGrim/Yamtrack) | `A self hosted media tracker.`（Python / Django） | 3823 | 深色图标侧栏；8 列高密度海报网格；封面评分角标；标题一行截断；紧凑顶部搜索 | **采纳**：海报密度、评分角标、图标侧栏 |
| [sbondCo/Watcharr](https://github.com/sbondCo/Watcharr) | `Open source, self-hostable watched list for all your content ... modern and clean UI`（Go + SvelteKit） | 1601 | 亮 / 暗双主题；纯色底、无边框海报墙；顶部居中搜索；hover 才出现状态操作 | **采纳**：双主题、居中搜索、hover 操作层 |
| [IgnisDa/ryot](https://github.com/IgnisDa/ryot) | `Roll your own tracker!`（TypeScript） | 3666 | 深色分组侧栏；详情页大海报 + 彩色状态 chip + tab + 演员头像横排 | **采纳**：详情 hero、状态 chip、内容分区 |
| [jamcalli/Pulsarr](https://github.com/jamcalli/Pulsarr) | Plex watchlist 实时监控与自动获取（TypeScript） | 766 | 自动化配置 / 监控面板 | 不采纳：偏自动化，与「只存元数据」边界不符，UI 参考性低 |
| [Tautulli/Tautulli](https://github.com/Tautulli/Tautulli) | Plex 播放统计与监控（Python） | 6640 | 表格 / 图表为主的监控界面 | 不采纳：偏统计监控，无海报墙 |

> stars 仅用于判断项目活跃度，**不作为功能取舍依据**；本项目不复制任何代码或样式资源。

### 10.2 归纳：本项目采纳 / 不采纳

| 结论 | 依据 | 本项目做法 |
|---|---|---|
| 以海报为视觉主体，弱化边框与文字密度 | Yamtrack / Watcharr 海报墙 | `.items-grid` 改 `repeat(auto-fill, minmax(172px, 1fr))`；卡片正文只留标题 / 原名 / 年份·地区 / 个人状态 |
| 操作藏进 hover / focus 浮层 | Watcharr hover 状态操作 | `.card-overlay` 渐变层放简介、标签与 4 个操作按钮；`:hover` / `:focus-within` 显示 |
| 触屏不能依赖 hover | 参考项目多为桌面自托管场景 | `@media (hover: none)` 下浮层常驻（隐藏简介 / 标签，保留全部按钮） |
| 亮 / 暗双主题是基础能力 | Watcharr 亮暗主题；Yamtrack / Ryot 的深色影院感 | `:root` 亮色变量 + `[data-theme="dark"]` 同名覆盖；`localStorage` 记忆 + 系统主题跟随 |
| 详情页用 hero 而不是表单 | Ryot 大海报 + chip + 分区 | `showItemDetail()` 改 `.detail-hero` + 元数据网格 + 三个 `.detail-section` |
| **不采纳**：引入前端框架 / 图标库 / 外部字体 | 参考项目分别用 Django 模板、SvelteKit、React | 保持零 npm 依赖、零构建，图标用 `app.js` 内联 SVG 常量表 |
| **不采纳**：无限滚动、拖拽排序、看板 / 日历视图 | 超出「片单元数据」需求 | 保留现有分页与筛选排序，API 契约不变 |

### 10.3 用户拍板的方向

交互选项中用户选 **「C 亮暗双主题」** + **「结构重构」**：允许重排 HTML 骨架与卡片渲染模板，
但**不改数据模型 / API 契约 / 权限矩阵**。落地细节见 `DESIGN.md` §10，
真机验证项见 `docs/VERIFICATION.md` I 组。
`docs/preview/ui-light.png` / `ui-dark.png` 是本地浏览器实拍，不是设计稿。

### 10.4 封面可用性实测与归因更正（2026-11-14，回答「刷新后为什么还是没封面」）

**这是一次归因更正。** 1.0.7 调研时只测了**检索结果的签名 URL**，据此写下
「豆瓣图片域只在带本地 Referer 时 403，而本项目 `Referrer-Policy: no-referrer`
不发 Referer，所以防盗链不触发；真正原因只是 `seed.js` 的 placehold 占位图」。
用户反馈「刷新后还是没有封面」后，复跑一遍真实全局刷新，发现落库的 `cover_url`
是**详情接口的无签名静态 URL**，与当时测的签名 URL 不是同一个地址。
1.0.7 的结论**只对签名 URL 成立**，对详情静态 URL 不成立，在此更正。

**① 豆瓣接口确实返回封面。** `m.douban.com/rexxar/api/v2/search/movie?q=星际穿越`
→ HTTP 200，每条 `target` 带 `cover_url`（带 `sa_cv` / `sa_ct` 签名）；
详情 `m.douban.com/rexxar/api/v2/movie/{id}` 另返回 `cover_url` / `pic.large`
（`imgN.doubanio.com` 无签名静态图）。

**② 字段链路完整。** `META.toItemInput()` 把 `hit.coverUrl` 映射为 `cover_url`；
`applyRefresh()` → `mergeMetadata()` 的 `OVERWRITE` 含该字段。真实刷新探针落盘结果为
`img3.doubanio.com/view/photo/m_ratio_poster/public/p2614988097.jpg`
（说明写入的**不是**签名 URL）。所以「豆瓣源没有封面数据」与「字段没写进库」都不成立，
`normalizeDoubanDetail()` 用详情静态值覆盖了检索签名值才是问题所在。

**③ 两类 URL 的可用性**（`curl` + 真实浏览器，同一张 `p2614988097.jpg`）：

| URL 形态 | 无 Referer | `http://127.0.0.1:8787/` | `http://192.168.1.10/app/kwinklineup/` | `https://m.douban.com/` | 浏览器 `<img>` |
|---|---|---|---|---|---|
| 签名 `qnmob3-sign…?sa_cv=…` | `200 jpeg 5848 B` | `403` | `403` | `200 jpeg` | **加载成功** `120×175` |
| 静态 `img3.doubanio.com/…/m_ratio_poster` | **`418` 14 B 假图** | **`403` 238 B** | **`403`** | `200 jpeg 83810 B` | **失败**，Console `418` |

`img9` / `img2` 同源静态 URL 同样 418 / 403；换成真实 Chrome UA 结果不变（排除 UA 因素）。
`sa_ct` 是签发时间戳的十六进制（`6af83c99` → 2026-11-14 18:48:57 GMT+8），
30 分钟前签发的旧 URL 仍 `200`；**小时 / 天级长期有效性未验证**，不写成结论。

**④ 浏览器侧无法修复。** `<img referrerpolicy>` 只能「不发 / 发同源」，
无法伪造 `https://m.douban.com/`；服务端 `Referrer-Policy: no-referrer` 让浏览器
不发 Referer，静态 URL 仍返回 418。1.0.7 那句「`referrerpolicy` 是防反向代理覆盖
响应头的双保险、不是根因修复」依然属实，但**当时把整个防盗链都排除掉是错的**。

**⑤ 1.0.8 修复与实测。** `normalizeDoubanDetail()` 改为
`pickUrl(hit.coverUrl || d.cover_url || d.pic.large)`，优先保留检索签名 URL；
补单测断言「详情静态值不得覆盖检索签名值」。真实浏览器跑完整全局刷新：
6 张卡片封面全部为 `qnmob3-sign…?sa_cv=…` 且 `complete && naturalWidth > 0`
（`120×170~180`），静态 URL 0 张，Console 0 错误、图片错误 0 条。

**⑥ 附带发现（如实记录，不做超范围推断）**：

- 剥掉 `sa_cv` / `sa_ct` 签名 → HTTP 200 但 `image/png` 仅 **12 字节**（1×1 占位图），签名必须原样保留。
- 无签名的 `img1.doubanio.com` / `img9.doubanio.com/view/photo/...` 返回 `418`，
  `qnmob3.doubanio.com` 隧道失败，不能替代签名 URL。
- `static.tvmaze.com` 无 Referer 返回 200；`image.tmdb.org` 本机 SSL 握手失败（与 §9 一致）。
- 示例条目仍是 `seed.js:33` 的 `placehold.co` 纯色英文文字占位图，与本次 bug 是两回事；
  是否换成真实海报属数据内容取舍，**未经用户拍板不擅自改动**。
- 未采用「服务端图片代理」方案：能彻底绕开防盗链与签名过期，但要新增 API 端点，
  属契约变更，留待用户决定；当前方案零新增端点、每次刷新自动续期签名。

**⑦ 2026-12-07 追加实测：糊的根因是 `h/120`，不是图片源本身。**
用户以 IMDb `tt5281626`（《小别离》）的高清海报作对照后，复测同一批豆瓣签名 URL：
`h/120` → `120×175 / 5,848 B`，`h/600` → `600×873 / 105,087 B`，
`q/95&h/1200` → `1080×1572 / 289,188 B`，三者均 HTTP 200 且签名无需重签。
另取两张不同封面重复验证，`h/600` 得到 `600×840` 与 `600×920`，
`h/1200` 得到 `1071×1500` 与 `1043×1600`。完全去掉 `imageView2` 只回 12 字节 PNG，
再次印证签名参数不可剥。

对照的 IMDb 链路：`www.imdb.com/title/tt5281626/` 本机返回 202 / 0 字节（反爬拦截）；
`v3.sg.media-imdb.com/suggestion/x/小别离.json` 返回 200，带 `tt5281626` 与原图
`900×1260`（`m.media-amazon.com/…._V1_.jpg`，无 Referer 200 / 211,147 B），
加 `._V1_QL75_UX600_.jpg` 后缀返回 `600×840 / 62,064 B`。中文名、拼音与英文名
三种查询都能命中该条目；另取 7 个中文片名测试，7 个都命中对应影视条目。
IMDb 建议接口不返回简介、导演、地区与标签，中文片单体验会退化，
因此本次**不引入为新数据源**，只采用改动更小的豆瓣参数放大方案。
飞牛影视刮削主源的公开口径是 TMDB（飞牛产品同学，2025-07-24），
「飞牛用 IMDb 做主刮削源」未取得官方证据，未写成结论。
