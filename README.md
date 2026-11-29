# 番剧手账

记录看到哪一集、决定今天追哪部，把书签、短评和播放链接放进同一份片单。支持电脑、手机浏览器、PWA 和安卓 App。

- **免登录试用**：[打开本机片单](https://bangumi-journal.onrender.com/guest)。数据存放在当前浏览器或 App；清理数据、卸载或换设备前，可以手动导出 JSON。
- **跨设备追番**：[登录云端片单](https://bangumi-journal.onrender.com/login)。每个受邀账号都有独立片单，同一个账号可在电脑和手机上接着看。
- **安卓安装**：[下载番剧手账 APK](https://bangumi-journal.onrender.com/downloads/bangumi-journal-android.apk)。安卓客户端构建说明见[安卓版](android/README.md)。

## 可以做什么

- 首页「今天看什么」结合本篇放送日期、欠番集数和观看进度推荐最多三部，可打开播放链接或直接记一集。推算的日期和集数会标出「预计」。
- 点错 `+1` 后可在 10 秒内撤销，连同自动切换的观看状态一起恢复。如果另一台设备已经更新了该条目，页面会显示最新进度。

- 用番名、Bangumi 条目 ID 或链接导入，也可以按 Bangumi 用户名批量同步公开收藏。手动录入适合 OVA、自建条目和临时修订的集数。
- 按在看、想看、已看、搁置和抛弃整理片单。想看的番剧点 `+1` 即转为在看，到最后一集可确认完结并评分。
- 记录短评和精确到秒的分集书签，保存播放链接，按个人标签、年份、类型和观看状态组合筛选。连载周表高亮今日更新，欠番优先按本篇章节的放送日期统计，周更推算会标出“预计”。
- 在放送周表切换到「追番月历」，可按上海日期查看当天用 `+1` 记下的分集和对应短评。撤销进度时，对应的观看记录也会撤销。升级前的累计进度会保留，从升级后开始记录逐集观看日期。
- 看板汇总观看集数、类型和评分。「番剧观看时长榜」优先使用分集片长，缺少时采用该番的平均片长，并标明估算和缺失的集数。
- JSON v2 完整备份包含观看记录和片长，恢复前可预览冲突，也可导入旧版 v1 备份。CSV 单向导出，适合表格查看。

## 在 Windows 本机运行

安装 Node.js 24 和 PostgreSQL 18（含 `initdb`、`pg_ctl`、`psql`）。下载或克隆源码，在项目根目录打开 PowerShell，执行以下命令，将示例邮箱换成自己的登录邮箱。

```powershell
npm.cmd ci
npm.cmd run account:setup -- me@example.com
npm.cmd run dev
```

按提示设置至少 8 个字符的密码。初始化脚本写入本机 `.env.local` 和 `.journal-local/`，首次启动会下载 PostgREST 并初始化独立的本机数据库。在浏览器打开 [本机片单](http://localhost:3000)，用刚设置的邮箱和密码登录。用完后按 `Ctrl+C` 停止网页服务，运行 `npm.cmd run db:stop` 停止本机数据库服务。

## 部署到 Render 和 Neon

1. 先完成一次本机启动，创建自己的开发者账号。这个账号也是云端站点的邀请管理员，原来的片单继续归该账号所有。
2. 在自己的 Neon 组织创建专用 PostgreSQL 空库。在第二个本机终端把 Neon 管理员直连地址设置为 `JOURNAL_DB_ADMIN_URL`，保持本机数据库运行，然后执行下面的命令。它会应用迁移、创建受限运行角色，并复制现有本机片单。

   ```powershell
   node --experimental-strip-types scripts/prepare-render.mjs
   ```

3. 在 Render 导入自己的代码仓库，按仓库中的 `render.yaml` 创建 Web Service。依照部署指南设置生产环境变量，或将上一步生成的 `.journal-local/render-production.env` 作为名为 `journal.env` 的 Render Secret File。把管理员连接留在本机，应用只使用受限角色。完整步骤及验收请见[部署指南](./DEPLOY-RENDER.md)。

## 邀请朋友

使用 Render 与 Neon 直连部署后，管理员打开「设置与数据 → 邀请朋友」，生成并复制链接发给一位朋友。每条链接 7 天有效，可在使用前撤销。数据库记录邀请摘要，原始链接只在生成时显示。

朋友点开链接，设置密码即可创建自己的空片单。注册后保存 `bj-` 开头的登录号，也可以在注册时填写邮箱作为登录名。换设备时打开同一站点，用自己的登录名和密码登录。每个账号的进度、笔记、标签、同步任务和备份独立保存。只有管理员可以生成邀请。

## 安装到手机或电脑

在两台设备上打开同一生产站点的 HTTPS 地址并登录。

- iPhone 使用 Safari 的“分享 → 添加到主屏幕”。
- Android 使用 Chrome 菜单里的“安装应用”或“添加到主屏幕”。
- 桌面 Chrome 和 Edge 可通过地址栏或菜单安装。

首次在线加载后，断网启动会显示离线提示，片单读写需要联网。

验收同步时，在电脑新增一部测试番剧，用手机刷新并点 `+1`，再回到电脑刷新核对集数。

## 开发检查

```shell
npm test
npm run typecheck
npm run build
```

应用代码在 `src/`，数据库迁移和行级权限策略在 `supabase/migrations/`。Render 部署使用独立开发者账号、服务端会话和 Neon PostgreSQL。环境变量清单见[配置模板](./.env.local.example)。

## 许可证与素材

项目源码采用 [MIT 许可证](./LICENSE)。界面使用 Lucide 图标，适用其 [ISC 及部分 Feather 图标的 MIT 许可](https://lucide.dev/license)。通过 Bangumi 下载或显示的条目信息和封面来自外部服务，相关权利归相应权利人。

登录背景 `public/art/login-station.webp` 是为本项目生成的插画，随项目按同一 [MIT 许可证](./LICENSE) 分发。
