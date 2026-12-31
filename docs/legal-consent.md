# 运行实例的协议与隐私说明

项目代码适用 [Apache License 2.0](../LICENSE)。客户端显示的用户协议和隐私政策用于说明账号和服务的实际运行方式，模板见 `src/core/legal/documents.ts`。

公开部署前，填写 `VITE_LEGAL_OPERATOR` 和 `VITE_LEGAL_CONTACT_EMAIL`，核对服务提供者、数据处理、保留与删除流程，按实际情况更新文本和 `src/core/legal/consent.ts` 的版本号。未配置时界面会提示联系本实例管理员。

开源版关闭账号活跃度心跳和默认服务端采集。账号登录、同步与防滥用限流仍会处理必要数据。模型连接密钥在用户确认后可以同步到所配置的后端。请只使用可信实例。
