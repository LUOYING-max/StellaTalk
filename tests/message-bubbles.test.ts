import { describe, expect, it } from "vitest";
import MarkdownIt from "markdown-it";
import { renderMessageBubbles } from "../src/views/chat/messageBubbles";

function render(content: string) {
  return renderMessageBubbles(
    new MarkdownIt({ html: false, linkify: true, breaks: true }),
    content,
  );
}

function bubbleText(content: string) {
  return render(content).map((html) => {
    const element = document.createElement("div");
    element.innerHTML = html;
    return element.textContent!.trim();
  });
}

describe("自然分句消息气泡", () => {
  it("按中英文句末标点和换行分句，保留逗号及连续标点", () => {
    expect(
      bubbleText(
        "今天好吗？可以的话，我们去散步吧。太好了！！\nSee you! Have fun; bye.",
      ),
    ).toEqual([
      "今天好吗？",
      "可以的话，我们去散步吧。",
      "太好了！！",
      "See you!",
      "Have fun;",
      "bye.",
    ]);
  });

  it("将句末引号、括号、连续省略号保留在前一个气泡", () => {
    expect(
      bubbleText("她说：“出发吧！”接着走。(Really?) Yes... 等等……好了。"),
    ).toEqual([
      "她说：“出发吧！”",
      "接着走。",
      "(Really?)",
      "Yes...",
      "等等……",
      "好了。",
    ]);
  });

  it("不拆分小数、版本、缩写、姓名首字母和链接", () => {
    expect(
      bubbleText(
        "Dr. A. Smith uses v1.2.3 and 3.14. Read e.g. the guide at https://example.com/a.b?q=1.2. Then go.",
      ),
    ).toEqual([
      "Dr. A. Smith uses v1.2.3 and 3.14.",
      "Read e.g. the guide at https://example.com/a.b?q=1.2.",
      "Then go.",
    ]);
  });

  it("完整解析引用式链接，内联代码和链接标签保留完整", () => {
    const bubbles = render(
      "运行 `a.b(); x!`。[文档。说明！][docs]再试一次。\n\n[docs]: https://example.com/docs",
    );
    expect(bubbles).toHaveLength(2);
    expect(bubbles[0]).toContain("<code>a.b(); x!</code>。");
    expect(bubbles[1]).toContain(
      '<a href="https://example.com/docs">文档。说明！</a>再试一次。',
    );
  });

  it("跨句子的加粗、斜体、删除线在每个气泡中都正确闭合", () => {
    expect(render("**第一句。 *第二句！* 第三句。** ~~结束。再见。~~")).toEqual([
      "<p><strong>第一句。</strong></p>\n",
      "<p><strong><em>第二句！</em></strong></p>\n",
      "<p><strong>第三句。</strong></p>\n",
      "<p><s>结束。</s></p>\n",
      "<p><s>再见。</s></p>\n",
    ]);
  });

  it("代码块、列表、引用、标题和表格保持完整结构", () => {
    const content = [
      "开头。继续。",
      "",
      "## 标题。不能拆。",
      "",
      "- 第一项。还在列表中。",
      "- 第二项。",
      "",
      "> 引用。继续引用。",
      "",
      "```js",
      "const answer = 3.14; // 不分句。",
      "```",
      "",
      "| A | B |",
      "| - | - |",
      "| 你好。 | 世界。 |",
      "",
      "结束。",
    ].join("\n");
    const bubbles = render(content);
    expect(bubbles).toHaveLength(4);
    for (const selector of ["h2", "ul", "blockquote", "pre", "table"]) {
      const element = document.createElement("div");
      element.innerHTML = bubbles[2]!;
      expect(element.querySelectorAll(selector)).toHaveLength(1);
    }
    expect(bubbles[2]).toContain("const answer = 3.14; // 不分句。");
  });

  it("沿用原渲染器的链接策略并转义不可信 HTML", () => {
    const markdown = new MarkdownIt({ html: false, linkify: true });
    markdown.renderer.rules.link_open = (
      tokens,
      index,
      options,
      _env,
      self,
    ) => {
      tokens[index]!.attrSet("target", "_blank");
      tokens[index]!.attrSet("rel", "noopener noreferrer nofollow");
      return self.renderToken(tokens, index, options);
    };
    const html = renderMessageBubbles(
      markdown,
      '<img src=x onerror="alert(1)">。 [危险](javascript:alert(1))。https://example.com',
    ).join("");
    const element = document.createElement("div");
    element.innerHTML = html;
    expect(element.querySelector("img")).toBeNull();
    expect(element.querySelector('a[href^="javascript:"]')).toBeNull();
    expect(element.querySelector("a")?.getAttribute("rel")).toBe(
      "noopener noreferrer nofollow",
    );
    expect(element.querySelector("a")?.getAttribute("target")).toBe("_blank");
    expect(element.textContent).toContain('<img src=x onerror="alert(1)">');
  });

  it("流式追加保留已结束的句子，未结束的尾句不会丢失或重复", () => {
    const first = render("第一句。第二句尚未");
    const next = render("第一句。第二句尚未结束。第三句");
    expect(next[0]).toBe(first[0]);
    expect(bubbleText("第一句。第二句尚未结束。第三句")).toEqual([
      "第一句。",
      "第二句尚未结束。",
      "第三句",
    ]);
    for (const content of ["", " \n ", "你好", "。", "**你好。再见。**"]) {
      expect(bubbleText(content).join("")).toBe(content.replace(/\*|\s/g, ""));
    }
  });
});
