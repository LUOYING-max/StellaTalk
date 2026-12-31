export interface McpCatalogItem {
  id: string;
  name: string;
  description: string;
  category: string;
  icon: string;
  url: string;
  website: string;
  needsToken: boolean;
  tokenLabel?: string;
  note?: string;
  tags: string[];
  featured?: boolean;
}

/** Official hosted HTTP endpoints; adding one never installs a local process. */
export const MCP_CATALOG: McpCatalogItem[] = [
  {
    id: "commonkite",
    name: "Commonkite 图片搜索",
    description:
      "查找 Openverse、NASA 和开放博物馆图片，返回图片、来源与授权信息。",
    category: "图片与素材",
    icon: "search",
    url: "https://commonkite.cybermaxtools.com/mcp",
    website: "https://commonkite.cybermaxtools.com",
    needsToken: false,
    note: "免 Key，每 IP 每分钟最多 20 次。动态配图建议使用 no-attribution 授权筛选；部分图源可能暂时不可用。",
    tags: ["图片搜索", "动态配图", "免 Token"],
    featured: true,
  },
  {
    id: "exa",
    name: "Exa 搜索",
    description: "查找网页和最新资料，读取搜索结果中的页面内容。",
    category: "搜索与阅读",
    icon: "search",
    url: "https://mcp.exa.ai/mcp",
    website: "https://docs.exa.ai/reference/exa-mcp",
    needsToken: false,
    note: "基础搜索和网页读取无需 Token，有免费速率限制。",
    tags: ["网页搜索", "资料查找", "免 Token"],
    featured: true,
  },
  {
    id: "jina",
    name: "Jina 网页阅读",
    description: "将网页、PDF 等资料转成便于伙伴阅读和整理的正文。",
    category: "搜索与阅读",
    icon: "scan-text",
    url: "https://mcp.jina.ai/v1",
    website: "https://github.com/jina-ai/MCP",
    needsToken: false,
    tokenLabel: "Jina API Key（选填）",
    note: "网页和 PDF 阅读可免 Key 限流使用；API Key 可提高额度，部分工具需要 Key。",
    tags: ["网页阅读", "PDF", "资料整理"],
  },
  {
    id: "tavily",
    name: "Tavily 搜索",
    description: "搜索网络、提取网页正文，帮助查资料和整理出行信息。",
    category: "搜索与阅读",
    icon: "radar",
    url: "https://mcp.tavily.com/mcp/",
    website: "https://github.com/tavily-ai/tavily-mcp",
    needsToken: true,
    tokenLabel: "Tavily API Key",
    note: "使用你自己的 Tavily API Key，调用消耗账户额度。",
    tags: ["网页搜索", "正文提取", "需 Key"],
  },
  {
    id: "deepwiki",
    name: "DeepWiki",
    description: "阅读公开项目的知识库，就项目功能和使用方法提问。",
    category: "知识与文档",
    icon: "book-open",
    url: "https://mcp.deepwiki.com/mcp",
    website: "https://docs.devin.ai/work-with-devin/deepwiki-mcp",
    needsToken: false,
    note: "面向公开 GitHub 仓库，无需注册或额外访问凭据。",
    tags: ["项目知识库", "文档问答", "免 Token"],
    featured: true,
  },
  {
    id: "microsoft-learn",
    name: "Microsoft Learn",
    description: "查阅 Microsoft 官方产品文档、操作说明和代码示例。",
    category: "知识与文档",
    icon: "library",
    url: "https://learn.microsoft.com/api/mcp",
    website: "https://github.com/MicrosoftDocs/mcp",
    needsToken: false,
    note: "只检索 Microsoft Learn 官方资料，无需额外访问凭据。",
    tags: ["官方文档", "Microsoft", "免 Token"],
  },
  {
    id: "context7",
    name: "Context7",
    description: "查询开发库和框架的最新文档、用法与代码示例。",
    category: "知识与文档",
    icon: "file-code",
    url: "https://mcp.context7.com/mcp",
    website: "https://context7.com",
    needsToken: false,
    tokenLabel: "Context7 API Key（选填）",
    note: "基础额度可免 Token 使用，填写 Context7 API Key 可提高限额。",
    tags: ["开发文档", "代码示例", "免 Token"],
  },
  {
    id: "gitmcp",
    name: "GitMCP",
    description: "读取和搜索公开 GitHub 项目的文档与代码资料。",
    category: "知识与文档",
    icon: "git-branch",
    url: "https://gitmcp.io/docs",
    website: "https://gitmcp.io",
    needsToken: false,
    note: "通用文档入口，适合查询公开 GitHub 项目。",
    tags: ["GitHub", "项目文档", "免 Token"],
  },
  {
    id: "apify",
    name: "Apify",
    description: "连接网页数据提取与自动化工具，按需整理公开网站资料。",
    category: "数据与自动化",
    icon: "database",
    url: "https://mcp.apify.com",
    website: "https://docs.apify.com/platform/integrations/mcp",
    needsToken: true,
    tokenLabel: "Apify API token",
    note: "需要 Apify API token；运行 Actor 任务会使用平台额度。",
    tags: ["网页数据", "自动化", "需 Token"],
  },
];
