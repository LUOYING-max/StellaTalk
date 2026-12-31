package com.stellatalk.backend.agent;

import com.stellatalk.backend.common.ApiException;
import java.io.IOException;
import java.io.StringReader;
import java.nio.charset.Charset;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import javax.swing.text.MutableAttributeSet;
import javax.swing.text.html.HTML;
import javax.swing.text.html.HTMLEditorKit;
import javax.swing.text.html.parser.ParserDelegator;
import org.springframework.http.HttpStatus;

/** Text only: no DOM execution, resource loads, XML entities or authenticated browser session. */
final class WebpageTextExtractor {
    static final int MAX_CONTENT = 20_000;
    record Text(String title, String content, boolean truncated) { }
    private static final Pattern CHARSET = Pattern.compile("(?i)charset\\s*=\\s*[\"']?([a-z0-9._-]+)");
    private static final Set<String> IGNORE = Set.of("script", "style", "noscript", "nav", "header", "footer", "aside",
            "form", "button", "select", "textarea", "svg", "canvas", "iframe", "object", "template", "menu");
    private static final Set<String> BLOCK = Set.of("p", "div", "article", "main", "section", "h1", "h2", "h3", "h4",
            "h5", "h6", "li", "ul", "ol", "blockquote", "pre", "tr", "table", "br");
    private static final Pattern NOISE = Pattern.compile("(?i)(^|[-_\\s])(nav|menu|sidebar|footer|toolbar|breadcrumb|cookie|advertisement|advert|social|share|comments?)([-_\\s]|$)");
    private static final Pattern ARTICLE = Pattern.compile("(?i)(^|\\s)(article[-_]?(body|content)|post[-_]?(body|content)|markdown-body|entry-content)(\\s|$)");
    private WebpageTextExtractor() { }

    static Text extract(byte[] bytes, String contentType) {
        String decoded = decode(bytes, contentType);
        if (contentType.toLowerCase(Locale.ROOT).startsWith("text/plain")) {
            String text = clean(decoded);
            if (text.isBlank()) throw empty();
            return new Text("", clip(text, MAX_CONTENT), text.length() > MAX_CONTENT);
        }
        Collector collector = new Collector();
        // The legacy HTML parser can emit body-level style/script contents as ordinary text.
        String readable = decoded.replaceAll("(?s)<!--.*?(?:-->|$)", "")
                .replaceAll("(?is)<(script|style|noscript|template)\\b[^>]*>.*?</\\1\\s*>", "")
                .replaceAll("(?is)<(script|style|noscript|template)\\b[^>]*>.*$", "");
        try { new ParserDelegator().parse(new StringReader(readable), collector, true); }
        catch (IOException exception) { throw empty(); }
        String title = clip(clean(collector.title.toString()).replace('\n', ' '), 240);
        if (title.matches("(?i)^(just a moment[.!…]*|attention required[.!…]*|access denied|403.*|(?:百度)?安全验证|人机验证|请先登录|登录|sign in|log in)$"))
            throw new ApiException(HttpStatus.BAD_GATEWAY, "WEBPAGE_ACCESS_DENIED", "目标网页要求登录或人机验证，尚未获取正文。可以粘贴网页正文继续。");
        Buffer chosen = collector.preferred.text.toString().isBlank() ? collector.fallback : collector.preferred;
        String content = clean(chosen.text.toString());
        if (content.isBlank()) throw empty();
        return new Text(title, clip(content, MAX_CONTENT), chosen.overflow || content.length() > MAX_CONTENT);
    }

    private static String decode(byte[] bytes, String type) {
        String encoding = "UTF-8";
        if (bytes.length >= 2 && (bytes[0] & 255) == 255 && (bytes[1] & 255) == 254) encoding = "UTF-16LE";
        else if (bytes.length >= 2 && (bytes[0] & 255) == 254 && (bytes[1] & 255) == 255) encoding = "UTF-16BE";
        else {
            Matcher declared = CHARSET.matcher(type);
            if (declared.find()) encoding = declared.group(1);
            else {
                String prefix = new String(bytes, 0, Math.min(bytes.length, 8192), StandardCharsets.ISO_8859_1);
                Matcher meta = Pattern.compile("(?is)<meta\\s[^>]*>").matcher(prefix);
                while (meta.find()) {
                    Matcher charset = CHARSET.matcher(meta.group());
                    if (charset.find()) { encoding = charset.group(1); break; }
                }
            }
        }
        try { return new String(bytes, Charset.forName(encoding)).replace("\uFEFF", ""); }
        catch (IllegalArgumentException exception) {
            throw new ApiException(HttpStatus.BAD_GATEWAY, "WEBPAGE_UNSUPPORTED_ENCODING", "网页的文字编码无法识别。");
        }
    }

    private record Frame(String tag, boolean ignored, boolean preferred) { }
    private static final class Buffer {
        final StringBuilder text = new StringBuilder();
        boolean overflow;
        void add(String value) {
            int available = MAX_CONTENT + 4096 - text.length();
            if (value.length() > available) overflow = true;
            if (available > 0) text.append(value, 0, Math.min(value.length(), available));
        }
    }
    private static final class Collector extends HTMLEditorKit.ParserCallback {
        final List<Frame> stack = new ArrayList<>();
        final Buffer fallback = new Buffer(), preferred = new Buffer();
        final StringBuilder title = new StringBuilder();
        Frame current() { return stack.isEmpty() ? new Frame("", false, false) : stack.getLast(); }
        String attr(MutableAttributeSet attributes, Object key) { Object value = attributes.getAttribute(key); return value == null ? "" : value.toString(); }
        void start(String tag, MutableAttributeSet attributes) {
            Frame parent = current();
            String classes = attr(attributes, HTML.Attribute.CLASS) + " " + attr(attributes, HTML.Attribute.ID);
            String style = attr(attributes, HTML.Attribute.STYLE).replaceAll("\\s+", "").toLowerCase(Locale.ROOT);
            boolean ignored = parent.ignored() || IGNORE.contains(tag) || tag.equals("head")
                    || attributes.isDefined("hidden") || attr(attributes, "aria-hidden").equalsIgnoreCase("true")
                    || style.contains("display:none") || style.contains("visibility:hidden") || NOISE.matcher(classes).find();
            boolean article = parent.preferred() || tag.equals("article") || tag.equals("main")
                    || attr(attributes, "role").equalsIgnoreCase("main") || ARTICLE.matcher(classes).find();
            stack.add(new Frame(tag, ignored, article));
            if (BLOCK.contains(tag)) newline();
        }
        void end(String tag) {
            if (BLOCK.contains(tag)) newline();
            for (int index = stack.size() - 1; index >= 0; index--) if (stack.get(index).tag().equals(tag)) {
                stack.subList(index, stack.size()).clear(); break;
            }
        }
        void newline() { if (!current().ignored()) { fallback.add("\n"); if (current().preferred()) preferred.add("\n"); } }
        @Override public void handleStartTag(HTML.Tag tag, MutableAttributeSet attributes, int position) { start(tag.toString(), attributes); }
        @Override public void handleEndTag(HTML.Tag tag, int position) { end(tag.toString()); }
        @Override public void handleSimpleTag(HTML.Tag tag, MutableAttributeSet attributes, int position) {
            if (tag instanceof HTML.UnknownTag) {
                if (attr(attributes, HTML.Attribute.ENDTAG).equalsIgnoreCase("true")) end(tag.toString());
                else start(tag.toString(), attributes);
            } else if (tag.toString().equals("br") || tag.toString().equals("hr")) newline();
        }
        @Override public void handleText(char[] data, int position) {
            if (current().tag().equals("title")) { if (title.length() < 1024) title.append(data, 0, Math.min(data.length, 1024 - title.length())); return; }
            if (current().ignored()) return;
            String value = new String(data);
            fallback.add(value + " ");
            if (current().preferred()) preferred.add(value + " ");
        }
    }

    private static String clean(String value) {
        return value.replace('\u00a0', ' ').replaceAll("[\\p{Cc}&&[^\\n\\t]]", "")
                .replaceAll("[\\t\\x0B\\f\\r ]+", " ").replaceAll(" *\\n *", "\n").replaceAll("\n{3,}", "\n\n").trim();
    }
    private static String clip(String value, int length) {
        if (value.length() <= length) return value;
        return value.substring(0, Character.isHighSurrogate(value.charAt(length - 1)) ? length - 1 : length);
    }
    private static ApiException empty() {
        return new ApiException(HttpStatus.BAD_GATEWAY, "WEBPAGE_EMPTY", "网页没有可直接读取的正文，可能由 JavaScript 动态加载或需要登录。可以粘贴网页正文继续。");
    }
}
