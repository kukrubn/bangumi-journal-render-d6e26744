# 番剧手账 · Render 与 Neon

电脑和手机都用生产站点的 HTTPS 地址登录。应用用已有开发者邮箱和密码验证身份，在同一个 Neon PostgreSQL 数据库保存观看进度、笔记和书签。本机 `localhost:3000` 仍使用原来的本地数据库。

## 首次部署

已有 Windows 本机开发者账号时，可在本机终端仅注入 Neon 管理员直连地址 `JOURNAL_DB_ADMIN_URL`，运行 `node --experimental-strip-types scripts/prepare-render.mjs`。脚本完成下面第 1 步并将第 3 步所需的六项生产设置写入已忽略的 `.journal-local/render-production.env`。以 `journal.env` 为文件名上传至专用 Render 服务的 Secret Files 后即可按配置启动。重复运行脚本会复用同一运行角色和会话密钥。

1. 在自己的 Neon 免费组织选择专用空库。保管管理员的非连接池 TLS 地址，将它设为本机迁移进程的 `JOURNAL_DB_ADMIN_URL`。在同库的连接池地址中换上一个新的小写运行角色名及至少 32 位的随机密码，得到 `JOURNAL_DATABASE_URL`。从本机 `.env.local` 取原来的 `JOURNAL_DEV_OWNER`。在本机数据库运行时执行下面两行，核对输出中各表的记录数。第二个命令保留目标库已有的记录，遇到冲突会回滚，请在站内 JSON 恢复界面逐条处理。

   ```powershell
   node scripts/cloud-db.mjs --initialize
   node --experimental-strip-types scripts/copy-developer-shelf.mjs
   ```

2. 用个人私有 Git 仓库存放应用源码，将 Render 的仓库访问权限授予这一个仓库。项目根目录的 `render.yaml` 声明了免费 Node Web Service、Node 24、启动命令及健康检查。可通过 Render 的 **New → Blueprint** 使用此配置。托管账号只供部署时使用。[Render 的 Next.js 部署说明](https://render.com/docs/deploy-nextjs-app)
3. 在 Render 的 Environment 设置生产值。沿用本机的 `JOURNAL_DEV_EMAIL`、`JOURNAL_DEV_OWNER`、`JOURNAL_DEV_PASSWORD_HASH` 和 `BANGUMI_USER_AGENT`；`JOURNAL_DATABASE_URL` 使用第 1 步的受限运行角色。Blueprint 自动生成独立的 `JOURNAL_DEV_JWT_SECRET`。CLI 部署也可以将这六项放进仅运行时读取的 `journal.env` Secret File。管理员连接仅供迁移。生产账号配置随环境注入，源码和 Git 历史仅包含变量名称。[Render 密钥配置](https://render.com/docs/configure-environment-variables)
4. 服务达到 **Live** 后，从 Dashboard 复制实际的 `https://…onrender.com` 域名。免费 Web Service 无访问 15 分钟后休眠，再次打开约需一分钟唤醒。片单保存在 Neon，服务重启后仍可读取。[Render 免费服务](https://render.com/docs/free) · [Neon 免费计划](https://neon.com/docs/introduction/plans)

## 升级到 v1.5.0

从 v1.4.0 升级需要一份[书架迁移](./supabase/migrations/20261227001300_reading_studio.sql)。迁移按原账号和书目 ID 将旧书架拆分成书目、分卷、笔记和每日阅读记录，并保留系列和提醒。免登录书架仍留在原设备。

1. 在所有设备联网同步，处理待上传记录和冲突，导出 JSON。记录片单和书架数量，选几本有笔记的书记录进度，另做可恢复的数据库备份。先备好新版构建，再安排短暂的维护窗口，暂停旧客户端写入和备份恢复。
2. 从待发布分支的可信终端使用原有的 `JOURNAL_DB_ADMIN_URL`、`JOURNAL_DATABASE_URL` 和 `JOURNAL_DEV_OWNER`，执行 `node scripts/cloud-db.mjs`。已有库不要加 `--initialize`。从完整 v1.4 库升级应应用一份迁移，重跑应为零份。如有错误请先排查，暂停发布。
3. 迁移成功后立即部署对应版本。旧服务读写书架的方式已改变，请勿在迁移后的数据库上继续运行旧服务。在「设置与数据 → 关于应用」核对 v1.5.0，联网重新打开手机和电脑上的应用，核对片单、书架、阅读进度、笔记与统计。确认完成后再恢复日常写入。
4. 用测试账号在两台设备给同一本书添加不同笔记，确认离线端重连后两条笔记都在。再试分卷、追更、养书以及计时保存，核对第二账号不可见。用新版导出的 JSON 预览恢复，检查完整 CSV 包中的分卷表。
5. 若必须回退，先暂停写入并单独保留升级后的数据，再配套恢复升级前数据库备份和旧构建。仅退回旧代码无法恢复旧版书架结构。恢复备份会丢失备份之后的写入，操作前需核对并保留增量记录。

## 升级到 v1.3.0

从 v1.2.1 升级只增加 [20261226001200_series_reminders.sql](./supabase/migrations/20261226001200_series_reminders.sql)。迁移为 `user_settings` 增加可空的 `organizer` 列，沿用现有账号行级权限、版本和备份策略。首次读取包含该列，后续仅在设置变化时同步。无需新增环境变量、计划任务或安卓安装包。

1. 先在常用设备完成同步，保留数据库备份并导出个人 JSON。从待发布分支的可信终端沿用原库的 `JOURNAL_DB_ADMIN_URL`、`JOURNAL_DATABASE_URL` 和 `JOURNAL_DEV_OWNER`，执行 `node scripts/cloud-db.mjs`。已有库不要加 `--initialize`。从 v1.2.1 升级预期应用一份迁移，重跑应为零份。Windows 本机开发库由 `npm.cmd run dev` 的启动脚本按顺序补齐。
2. 确认迁移通过后合并并部署相同提交。在「设置与数据 → 关于应用」核对 v1.3.0 和离线页面。联网刷新两台设备，确认旧片单数量、进度和笔记。
3. 使用测试账号新建系列，另一端同步后调整顺序和免打扰时间。回到首台设备同步核对，再断网重开检查缓存。用另一账号确认系列互不可见。导出 JSON 后在当前片单预览恢复，应无额外冲突。检查「新番探索」及「续作与外传」能加载公开条目。
4. 如需回退，先保存当前数据库和新版备份，回退 Web 构建并保留新增列及函数。旧版不识别新备份字段，回退期间暂停恢复和修改新设置，保留原会话和数据库配置。

## 升级到 v1.2.1

已有 v1.2.0 站点只新增 [20261226001100_incremental_shelf.sql](./supabase/migrations/20261226001100_incremental_shelf.sql)。它为每个账号维护变化记录和操作回执，增加两个通过账号权限检查的同步函数。已有账号、原片单和观看记录保留。首次读取会包括迁移前写入的数据。

1. 请用户在旧版先完成同步，保留数据库备份。从待发布版本的源码运行迁移。已有数据库沿用同库的 `JOURNAL_DB_ADMIN_URL`、`JOURNAL_DATABASE_URL` 和 `JOURNAL_DEV_OWNER`。在可信终端执行 `node scripts/cloud-db.mjs`，已有站点不要传 `--initialize`。脚本核对历史迁移并按文件名补齐缺失的 SQL。从 v1.2.0 升级应显示应用一份迁移，重跑应为零份。
2. 迁移成功后，合并 PR 并部署相同提交。保留原始会话密钥与数据库配置。管理员连接仅用于迁移。无需更新 APK 或重建数据库。
3. 打开 HTTPS 站点，首次升级时先联网关闭并重开旧窗口。在「设置与数据 → 关于应用」核对版本、上次同步和离线页面。设备使用过旧缓存时可点「刷新缓存」。以后每次发布新页面，需同步递增 `package.json`、锁文件、`public/version.json` 和 `public/sw.js` 的 Web 版本。
4. 如需回退，保留新增数据库对象，先让用户联网完成队列上传。旧网页仍可使用原来的接口。已安装的客户端可能继续使用缓存页面，回退时需提供版本更高的修复发布和对应的 Service Worker，避免继续运行过时页面。请勿为回退清除用户的网站数据。

### 离线数据和安全边界

公共页面由 Service Worker 使用无凭证请求准备。仅缓存标记为公共的四个云端页面、四个本机页面、构建资源、公共离线页和有限数量的 Bangumi 公开封面。认证页面、API、邀请、重置和备份不写入 Cache Storage。私人片单及待传操作存放在同源 IndexedDB，按登录标记和用户 ID 区分。登录标记本身没有接口权限。主动退出会清理当前账号缓存，登录过期时待传队列留给原账号再次登录后处理。

## 升级到 v1.2

保留原数据库、运行角色、管理员 ID 和生产环境变量。先备份片单和数据库。在可信终端从新版本源码执行迁移，再合并到自动部署分支。给终端设置同库的 `JOURNAL_DB_ADMIN_URL`、`JOURNAL_DATABASE_URL` 和原 `JOURNAL_DEV_OWNER`，运行 `node scripts/cloud-db.mjs`。已有数据库请勿使用初始化参数。脚本核对已应用的文件并按顺序执行缺少的迁移。

由 v1.1 升到 v1.2.0 的两份 SQL 如下，更高版本还会执行其对应的迁移。第一份 `20261129000900_episode_history.sql` 添加记录区间的函数和索引，保留旧片单和现有观看日期。第二份 `20261129001000_account_settings.sql` 添加私有账号设置和重置函数。成功后再部署 Web 服务和同一次构建的 APK 与版本文件，避免新代码依赖的数据库函数缺失。

### 管理员找回密码

站点不依赖邮件服务。管理员在网页首次换密后，数据库记录的新密码摘要优先于环境变量中的初始摘要。保留原有变量和签名密钥。修改密码会使其他登录会话失效，使用链接重置后需在所有设备重新登录。

如果管理员也无法登录，可在可信的交互式终端设置本站运行角色的 `JOURNAL_DATABASE_URL` 和 `JOURNAL_DEV_OWNER`，将下方域名换成本站 HTTPS 地址并执行命令。终端会显示一条有效期 30 分钟的管理员专用链接，打开后设置新密码即可。请勿在构建任务、共享日志或工单中运行。

```powershell
node scripts/owner-reset.mjs https://your-site.example
```

## 两台设备验收

管理员可在「设置与数据 → 邀请朋友」生成链接。让朋友用另一浏览器打开链接并设置密码，保存自己的登录号，进入空片单。在自己的另一台设备登录后应能读到同一份数据。管理员原有片单应保持原样。

1. 用电脑打开生产站点并登录，核对原片单。用手机浏览器打开同一地址，也用原来的开发者账号登录。
2. 在电脑新建测试番剧，在手机刷新并点一次 `+1`。回到电脑刷新，应显示同一观看集数。删除测试条目后，手机刷新应同步消失。
3. iPhone 用 Safari 的分享菜单选择“添加到主屏幕”；Android 用 Chrome 菜单选择“安装应用”或“添加到主屏幕”。桌面 Chrome 和 Edge 可从地址栏或菜单安装。在「关于应用」确认离线页面已就绪，再关闭网络重新启动，点一次 `+1` 并写一条笔记，关闭后重开仍应可见。联网后等待上传归零，另一台设备应只增加一集，并能看到同一条笔记。
