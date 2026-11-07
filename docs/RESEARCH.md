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
| **不采纳**：外部元数据 API（TMDB/Trakt/IGDB）、日历、通知、导入导出、播放进度同步、真实媒体文件 | §1/§2/§3 均有这些能力 | 需求明确「不上传、存储或播放真实 mp4/mp3 文件，只维护元数据」「不要偏离范围的额外复杂需求」；本项目不接任何外部 API，封面/资料链接只作为 URL 字符串保存，服务端绝不抓取 |
| **不采纳**：Redis/PostgreSQL/Celery 等多服务编排 | §1/§2 | 家庭规模、单进程、纯 JS JSON 存储即可，避免原生模块（金标准 C1） |

### 需求里「状态」一词的解释（有依据的判断）

需求写「按类型、年份、标签、**状态**的筛选和排序」，但条目本身是客观元数据、没有生产状态；
§3/§5/§6 里 `status / watched_status` 都指**用户维度的观看状态**。
因此本项目把「状态筛选」定义为「**当前登录成员**对该条目的 `待看 / 已看 / 未标记`」，
不引入条目级别的额外状态字段。此为设计判断，已在 `DESIGN.md` 明示。
