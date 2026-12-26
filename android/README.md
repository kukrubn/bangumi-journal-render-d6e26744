# 番剧手账安卓版

1.2.0 版支持在设置里检查更新、选择头像图片和打开一次性密码重置链接。免登录的片单仅保存在当前 App，进入「设置与数据」可将 JSON 备份保存到自己选择的位置。使用云端账号时，可在电脑和手机上同步同一份片单。

用安卓手机浏览器[下载安装包](https://bangumi-journal.onrender.com/downloads/bangumi-journal-android.apk)，打开文件后点「安装」。支持 Android 8.0 及以上，需要能访问片单站点的网络和新版 Android 系统 WebView。已有账号使用原登录名和密码，新用户通过管理员发来的一次性邀请注册。

应用使用系统 WebView 连接现有云端服务。播放链接交给系统浏览器，JSON 恢复和备份导出使用系统文件选择器。安装包与邀请链接可分开发送。网站的公开关联文件位于 `public/.well-known/assetlinks.json`。

## 本地构建

准备 JDK 17、Android SDK Platform 36 和 Build Tools 36，在此目录执行：

```powershell
.\gradlew.bat :app:assembleDebug
```

调试 APK 输出到 `app/build/outputs/apk/debug/`。正式版使用环境变量 `JOURNAL_ANDROID_KEYSTORE` 指定 PKCS12 密钥库的绝对路径，`JOURNAL_ANDROID_SIGNING_PASSWORD` 指定库和密钥密码，别名为 `journal-release`。配置后运行 `.\gradlew.bat :app:assembleRelease`，使用 SDK 的 `apksigner verify --verbose --print-certs` 验签，把正式 APK 放到 `public/downloads/bangumi-journal-android.apk`。下一版本递增 `versionCode` 并沿用相同密钥，已安装用户即可覆盖升级。

每次发版同时更新 `app/build.gradle` 和 `public/downloads/android.json` 的版本号与版本代码。客户端启动时检查版本，也可从设置手动触发。新版通过浏览器下载，由系统确认覆盖安装，保留原 App 的本机数据。更新前建议导出 JSON，切勿先卸载。旧版 1.0 和 1.1 的内置浏览器仅支持站内备份下载，因此通过项目 GitHub 下载 APK，也可复制站点链接到系统浏览器。

自行部署其他站点时，同时修改 MainActivity 的域名、AndroidManifest 中的邀请和密码重置域名，以及 `src/lib/domain/android.ts` 的旧版下载地址。把自己的签名证书 SHA-256 登记到该站点的 `/.well-known/assetlinks.json`。
