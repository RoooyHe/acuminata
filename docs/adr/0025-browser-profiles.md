---
status: accepted
---

# 浏览器用户的数据归属与系统集成

## Profile

默认用户沿用原数据库和会话。该库的用户列表负责选择 Profile，其他用户使用 `<DB_PATH>.profiles/<id>/tracker.db`。用户安装的适配器、本地副本和备份目录使用相同的目录后缀。切换用户会换掉数据库、Agent 网关、插件沙箱、采集和元数据任务，清空界面查询缓存并重建面板。切换前需保存设置草稿。普通下载回调始终写入发起下载的库。

旧库的书签、作品和访问缺少用户归属，保留在默认用户。其他用户首次使用独立库时，从旧库按用户 ID 复制标签快照、网页历史、播放进度、观看状态和下载记录。复制在目标库的事务内完成，成功后写入标志。原始数据保留，默认用户的下载列表和清理操作只匹配自己的 ID。用文件方式备份、移动或清理应用时，应同时考虑旧库和各用户目录。

Profile 供同一个操作系统用户区分不同浏览场景，切换无需口令。网络代理、应用版本和系统默认浏览器设置全局共用。删除 Profile 条目会保留磁盘数据。

## 密码与站点

在“设置 → 密码”手动录入账号。密码使用 [Electron safeStorage](https://www.electronjs.org/docs/latest/api/safe-storage) 的异步接口加密。站点来源和账号用于列表展示，按明文保存。系统安全存储不可用时禁用保存和填入。Windows 同一登录用户下的其他程序可能拥有相同的解密权限。

填入时，用户确认 HTTPS 来源和账号，主进程核对当前用户、标签、主框架与网址，由隔离预加载填入同源 POST 登录表单。只接受一个可见的现有密码输入框，不自动提交。隐私窗口没有这些接口。未实现 Passkey 管理及第三方密码库导入。

“设置 → 隐私与权限”可指定完整网址。网页历史按来源和最近访问时间过滤。清除站点存储时，Cookie 的清理可能波及同一可注册域名下的其他子域，见 [Electron Session](https://www.electronjs.org/docs/latest/api/session#sescleardataoptions)。

## Windows 发布

NSIS 安装程序通过 [RegisteredApplications](https://learn.microsoft.com/en-us/windows/win32/shell/default-programs) 登记 HTTP 和 HTTPS 处理能力，卸载时移除。用户从“设置 → 浏览器”进入 Windows 默认应用设置完成选择。应用接收首次启动参数和第二实例传入的链接。

使用已有的 Windows 代码签名环境运行 `npm run dist:signed`，构建强制签名且不上传。发布前验证应用与安装程序的 Authenticode 签名，并检查安装目录下 `resources/app-update.yml` 的 `publisherName`。需要发布时，将版本号递增后生成的安装程序、对应的 blockmap 和 latest.yml 一起放入 RoooyHe/acuminata 的正式 GitHub Release。

只有 Windows 安装版在更新配置匹配仓库且包含发布者时启动 [electron-updater](https://www.electron.build/docs/features/auto-update/)。启动时和每六小时检查稳定版本，下载完成后在退出时安装。开发版和没有发布者的测试包不联网检查更新。

## 验证范围

`npm test` 覆盖旧库复制和模拟更新事件。`npm run test:e2e` 使用临时用户目录、测试 HTTPS 页面和虚拟音视频设备，覆盖外部链接、账号填入、跨来源拒绝、弹窗回调、支付表单 POST、单站清理与设备授权。真实登录提供商、支付网关、会议服务和签名升级仍需在相应环境验收。
