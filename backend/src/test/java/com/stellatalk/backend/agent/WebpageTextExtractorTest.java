package com.stellatalk.backend.agent;

import static org.junit.jupiter.api.Assertions.*;
import com.stellatalk.backend.common.ApiException;
import java.nio.charset.Charset;
import java.nio.charset.StandardCharsets;
import org.junit.jupiter.api.Test;

class WebpageTextExtractorTest {
    WebpageTextExtractor.Text html(String text) { return WebpageTextExtractor.extract(text.getBytes(StandardCharsets.UTF_8), "text/html; charset=UTF-8"); }

    @Test void prefersArticleAndRemovesScriptsStylesMenusFormsHiddenTextAndSurroundingContent() {
        var page = html("<html><head><title>阅读 &amp; 写作</title><style>secret-style</style><script>secret-script</script></head><body>站外推荐<nav>导航链接</nav><main><article><style>secret-body-style</style><script>secret-body-script</script><h1>正文标题</h1><p>公开文章<strong>技术细节</strong> &amp; 示例。</p><aside>广告</aside><form>登录表单</form><p hidden>隐藏内容</p><div aria-hidden='true'>屏幕隐藏</div><p style='display: none'>样式隐藏</p><p>第二段</p></article></main><footer>页尾菜单</footer></body></html>");
        assertEquals("阅读 & 写作", page.title());
        assertTrue(page.content().contains("正文标题")); assertTrue(page.content().contains("技术细节")); assertTrue(page.content().contains("第二段"));
        for (String absent : new String[] {"secret", "导航", "广告", "登录表单", "隐藏", "站外推荐", "页尾"}) assertFalse(page.content().contains(absent), page.content());
        assertFalse(page.truncated());
    }

    @Test void supportsLegacyChineseEncodingAndTextPages() {
        byte[] gbk = "<meta charset='gbk'><title>中文标题</title><p>中文正文。</p>".getBytes(Charset.forName("GBK"));
        assertTrue(WebpageTextExtractor.extract(gbk, "text/html").content().contains("中文正文"));
        var plain = WebpageTextExtractor.extract("纯文本\n第二行".getBytes(StandardCharsets.UTF_8), "text/plain; charset=UTF-8");
        assertEquals("纯文本\n第二行", plain.content()); assertEquals("", plain.title());
    }

    @Test void truncatesLongContentAndTitleAndRejectsScriptOnlyOrLoginPages() {
        var longPage = html("<title>" + "题".repeat(300) + "</title><article><p>" + "文".repeat(30_000) + "</p></article>");
        assertEquals(240, longPage.title().length()); assertEquals(WebpageTextExtractor.MAX_CONTENT, longPage.content().length()); assertTrue(longPage.truncated());
        assertEquals("WEBPAGE_EMPTY", assertThrows(ApiException.class, () -> html("<html><body><div id='app'></div><script>loadEverything()</script></body></html>")).getCode());
        assertEquals("WEBPAGE_ACCESS_DENIED", assertThrows(ApiException.class, () -> html("<title>Just a moment...</title><p>Checking your browser</p>")).getCode());
    }

    @Test void baiduChallengeRemainsAccessDeniedEvenWhenServedAsHttp200WithReadableText() {
        ApiException error = assertThrows(ApiException.class, () -> html("<title>百度安全验证</title><p>请完成安全验证后继续访问。</p>"));
        assertEquals("WEBPAGE_ACCESS_DENIED", error.getCode());
        assertTrue(error.getSafeMessage().contains("人机验证"));
        assertTrue(error.getSafeMessage().contains("尚未获取正文"));
    }
}
