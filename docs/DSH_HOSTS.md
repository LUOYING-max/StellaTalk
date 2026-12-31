# DSH 远程主机

底部「主机」（`/settings/computer`）连接电脑上的 DeepSeek Harness。使用与 DSH Go 相同的 DSH HTTP 与 WebSocket 协议，不再运行本项目原来的 Claude CLI 桥接或配对程序。DSH Go 是参考客户端，无需另外安装；需要在电脑端安装并运行 DSH 引擎。

## 功能来源与致谢

樱绊的主机功能参考了 [DSH Go](https://github.com/ccch1mneyyy/dsh-go) 的远程连接与会话交互思路，并结合樱绊的使用场景重新设计与实现。感谢原项目作者 [ccch1mneyyy](https://github.com/ccch1mneyyy) 及贡献者提供的启发。主机任务由用户连接的 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 执行。樱绊为单独维护的第三方客户端，非 DSH Go 或 DeepSeek 官方产品。

「功能说明与致谢」放在主机使用提示末尾、主机管理区和会话连接选项中；「设置 → 关于樱绊」页底部提供同一份说明。打开后可查看完整说明、原项目与作者链接。来源说明描述功能思路参考，不声称使用 DSH Go 源码改版或已取得原项目官方授权。

上游本地参考仓库的代码许可证为 AGPL-3.0，品牌与美术素材另有使用范围，见原项目 [LICENSE](https://github.com/ccch1mneyyy/dsh-go/blob/main/LICENSE) 和 [ASSETS.md](https://github.com/ccch1mneyyy/dsh-go/blob/main/ASSETS.md)。思路参考声明不是代码或素材的使用许可；以后如引入上游代码或素材，应单独核对并履行实际适用的许可要求。

2026-11-17 的本地代码、依赖、主机界面和关联素材核查记录见 [主机功能来源核查](DSH_ORIGIN_REVIEW.md)。核查暂未发现主机代码直接复制的明显证据，角色参考图的权属仍需单独确认，不能把当前致谢说明当作整个产品的无侵权保证。

## 准备电脑

1. 按 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 的文档安装（`npm i -g @deepseek-ai/dsh`）并配置模型；先确认电脑上的 DSH 能正常对话与使用工具。
2. 在 Harness 中安装 `dsh-mobile-harness` 插件；也可在终端执行 `dsh plugin --profile desktop add dsh-mobile-harness`。安装后从托盘退出 Harness，再重新启动。
3. 打开 Harness 侧栏「远程」，开启「远程访问」，选择手机可访问的网络入口并显示二维码。同一 Wi-Fi 可选择局域网；跨网络需按实际入口配置隧道或虚拟组网。「仅本机」地址不能用于手机。
4. 在 樱绊「主机」中点击「扫一扫」，手动开启相机并扫描电脑上的二维码，按需要输入访问密码。出现六位配对码时，在电脑「远程」的设备准入区域核对并批准；应用会自动等待批准结果。
5. 保持电脑、Harness 和所选网络入口在线。手机与电脑处于不同网络时，电脑的局域网地址不能直接访问；选择已配置且可达的入口后重新显示二维码。

旧版直接连接仍可从扫码弹窗的「手动输入」使用：运行 `dsh web --help`，按所安装版本配置监听地址和 `--trusted-host`，例如 `dsh web --host 0.0.0.0 --port 3080 --no-open`。粘贴设备实际可达的完整启动地址并保留 `?token=...`。如果 DSH 拒绝外部 Host，可在表单「高级设置」填写其接受的 Host，例如 `127.0.0.1:3080`；这不会创建隧道或改变路由。让监听与防火墙只开放给实际使用的网络。

Windows 可在可运行 DSH 的终端启动；WSL 需同时处理 Windows 与 WSL 的网络可达性。本项目不提供自动安装 DSH 或启动远程 shell 的脚本。

## 在应用连接

Android APK 或 Windows 桌面应用进入“主机”，通过扫码连接；无相机或不方便授权时可手动粘贴。主机名称可选，留空使用「我的电脑」。可查看电脑已有会话、用指定工作目录创建会话、发送任务或中断执行。模型配置、API Key、工具与工作文件都留在电脑侧，由 DSH 管理。

相机仅在用户点击「开启相机」后申请权限；画面在本机解码，不上传。识别完成、关闭弹窗、切换到后台或离开页面时释放相机。Android 的相机及自动对焦硬件均为可选，没有相机的设备仍可手动连接。

聊天显示真实持久记录与临时流式输出。工具过程默认折叠，执行中的权限请求和提问由主机事件实时驱动。审批只对当前连接中仍有效的请求生效；断线会撤下旧请求，重连后按主机重新发送的请求展示。不会把本地卡片点击当成远端已完成，HTTP 超时后的操作可能已到达电脑，重试会保留同一请求编号。

DSH 也会把运行环境、技能目录和时间快照等模型上下文写成 `user/message`。聊天展示层按 `data.source.kind` 隐藏已核实的程序来源（如 `runtime-context`、`skill-catalog`、`time-context`），不按正文关键词删除。真实用户输入、未知/缺失来源及助手、工具、审批事件保留。过滤只影响页面投影，原始事件、序号、历史游标及模型实际收到的上下文保持完整；实现见 `src/core/dsh/presentation.ts`，来源契约核对自 DSH 0.2.2-rc.1 的 `dsh-llm`、`dsh-agent-loop`、`dsh-time-context` 等官方包。

手机会话页合并主机和会话顶部信息，连接操作收在「主机连接选项」中。输入框随草稿增高，短视窗限制最大高度；中文输入法确认键不发送，Shift+Enter 换行。进入页面、调整窗口及打开连接选项均不主动聚焦输入框。

连接需电脑持续运行，且当前设备能访问电脑。局域网地址不能直接从其他网络访问；公网 HTTPS、VPN 或用户自行配置的隧道可提供可达地址。本版未集成 DSHarness Remote 的 WebRTC/中继、SSH 隧道或自动 NAT 穿透。

## 浏览器

普通浏览器受 DSH 的 Cookie、Host 与 Origin 限制，本页提供打开电脑官方 DSH 网页的入口。Android 与 Electron 使用原生 HTTP/WebSocket 在应用内连接。云后台不代连用户的局域网电脑。

## 凭据和兼容

启动 token、插件的一次性二维码票据和访问密码只用于换取 cookie，不持久化或记录到日志。插件 `dsh-mobile-harness@1.2.0` 二维码使用 `?t=...`，客户端通过固定的 `POST /__verify` 与 `POST /__verify/status` 完成验证和设备准入，并在同一配对过程中保持设备标识稳定；不是将票据当作旧版 `?token=...` 使用。

主机元数据按当前登录账号存储，cookie 使用现有本机加密凭据库并绑定主机地址、Host 和认证类型。插件网关凭据为 `dsh-gw` 与 `dsh-device`，旧直接连接仍使用 `dsh-auth-*`。取消配对、账号变更和过期会使等待句柄失效，迟到的批准不能触发自动连接。断开连接会关闭实时通道；“移除主机”删除本机记录与凭据，不删除电脑上的会话或文件。原来电脑桥接的配对数据不会自动导入；旧程序的用户数据目录不会被本次源码清理删除。

兼容路径为 DSH 的 SessionV3 API、`/api/remote.mux` 与 `$events`。协议互通参考 [DSH Go 的 dsh_client 协议实现](https://github.com/ccch1mneyyy/dsh-go/tree/main/packages/dsh_client)。未适配的文件管理、终端、插件管理、会话删除等功能可在官方 DSH 网页中使用。

Android 与桌面原生连接使用系统 TLS 验证，不忽略证书错误；允许用户配置的 HTTP DSH 主机。连接 API 限制固定 DSH 路径、消息大小和超时，不暴露任意请求头或本机进程接口。

## 验证边界

自动验证覆盖协议消息、Cookie 加密与账号隔离、连接重建、流式提交去重、实时审批撤销、原生 HTTP/WebSocket 与桌面 IPC 隔离，以及扫码识别和相机生命周期。Android Java 编译与本机网络夹具能验证实际实现，不等于已连接用户的真实电脑、真实模型或完成手机锁屏验收。新增扫码功能尚未经过手机摄像头真机测试，本轮按用户要求仅修改和验证代码，未打包新 APK。上线前应按实际 DSH 版本完成一次扫码、密码、设备批准、发送、审批、停止和断网重连。
