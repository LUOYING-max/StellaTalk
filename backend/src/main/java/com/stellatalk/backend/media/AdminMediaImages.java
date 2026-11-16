package com.stellatalk.backend.media;

import com.stellatalk.backend.common.ApiException;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Base64;
import java.util.HexFormat;
import java.util.regex.Pattern;
import javax.imageio.ImageIO;
import org.springframework.http.HttpStatus;

/** Only compact raster images; neither a supplied MIME nor a filename is trusted. */
final class AdminMediaImages {
    static final int MAX_BYTES = 140 * 1024;
    static final int MAX_DATA_URL = ((MAX_BYTES + 2) / 3) * 4 + 32;
    private static final Pattern DATA = Pattern.compile("^data:(image/(?:png|jpeg|webp));base64,([A-Za-z0-9+/]+={0,2})$");
    record Image(byte[] bytes, String mime, int width, int height, String sha256) { }
    private AdminMediaImages() { }

    static Image parse(String dataUrl) {
        if (dataUrl == null || dataUrl.length() > MAX_DATA_URL) throw invalid();
        var match = DATA.matcher(dataUrl);
        if (!match.matches() || match.group(2).length() % 4 != 0) throw invalid();
        byte[] bytes;
        try { bytes = Base64.getDecoder().decode(match.group(2)); }
        catch (IllegalArgumentException failure) { throw invalid(); }
        if (bytes.length == 0 || bytes.length > MAX_BYTES
                || !Base64.getEncoder().encodeToString(bytes).equals(match.group(2))) throw invalid();
        String mime = match.group(1);
        int[] dimensions = dimensions(mime, bytes);
        int width = dimensions[0], height = dimensions[1];
        if (width < 1 || height < 1 || width > 4096 || height > 4096 || (long) width * height > 16_000_000)
            throw invalid();
        // ImageIO decodes PNG/JPEG to reject header-only and truncated payloads.
        // WebP's RIFF/bitstream dimensions are checked without an optional native codec.
        if (!mime.equals("image/webp")) {
            try {
                var decoded = ImageIO.read(new ByteArrayInputStream(bytes));
                if (decoded == null || decoded.getWidth() != width || decoded.getHeight() != height) throw invalid();
            } catch (IOException | RuntimeException failure) { throw invalid(); }
        }
        try {
            return new Image(bytes, mime, width, height,
                    HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes)));
        } catch (NoSuchAlgorithmException impossible) { throw new IllegalStateException(impossible); }
    }

    private static int[] dimensions(String mime, byte[] b) {
        if (mime.equals("image/png")) {
            if (b.length < 33 || !java.util.Arrays.equals(java.util.Arrays.copyOf(b, 8),
                    new byte[] {(byte) 137,80,78,71,13,10,26,10}) || integer(b, 8) != 13
                    || !ascii(b,12,4).equals("IHDR")) throw invalid();
            return new int[] {integer(b,16), integer(b,20)};
        }
        if (mime.equals("image/jpeg")) {
            if (b.length < 4 || (b[0]&255)!=255 || (b[1]&255)!=216
                    || (b[b.length-2]&255)!=255 || (b[b.length-1]&255)!=217) throw invalid();
            int at=2;
            while(at+3<b.length) {
                if((b[at++]&255)!=255) throw invalid();
                while(at<b.length && (b[at]&255)==255) at++;
                if(at+2>=b.length) throw invalid();
                int marker=b[at++]&255;
                if(marker==218 || marker==217) break;
                if(marker==1 || marker>=208 && marker<=215) continue;
                int size=((b[at]&255)<<8)|(b[at+1]&255);
                if(size<2 || at+size>b.length) throw invalid();
                if((marker>=192 && marker<=195) || (marker>=197 && marker<=199)
                        || (marker>=201 && marker<=203) || (marker>=205 && marker<=207)) {
                    if(size<8) throw invalid();
                    return new int[] {((b[at+5]&255)<<8)|(b[at+6]&255),((b[at+3]&255)<<8)|(b[at+4]&255)};
                }
                at+=size;
            }
            throw invalid();
        }
        if (b.length < 24 || !ascii(b,0,4).equals("RIFF") || !ascii(b,8,4).equals("WEBP")
                || Integer.toUnsignedLong(little(b,4)) + 8 != b.length) throw invalid();
        int[] dimensions=null;
        boolean bitstream=false;
        int at=12;
        for(;at+8<=b.length;) {
            String type=ascii(b,at,4);
            long length=Integer.toUnsignedLong(little(b,at+4));
            int data=at+8;
            if(length>b.length-data) throw invalid();
            if(type.equals("ANIM") || type.equals("ANMF")) throw invalid();
            if(type.equals("VP8X")) {
                if(length!=10 || dimensions!=null || bitstream || (b[data]&0xc3)!=0
                        || b[data+1]!=0 || b[data+2]!=0 || b[data+3]!=0) throw invalid();
                dimensions=new int[] {unsigned24(b,data+4)+1,unsigned24(b,data+7)+1};
            } else if(type.equals("VP8L")) {
                if(bitstream || length<=5 || (b[data]&255)!=47) throw invalid();
                int bits=little(b,data+1);
                if((bits>>>29)!=0)throw invalid();
                int[] found={(bits&0x3fff)+1,((bits>>>14)&0x3fff)+1};
                if(dimensions!=null && !java.util.Arrays.equals(dimensions,found)) throw invalid();
                dimensions=found;bitstream=true;
            } else if(type.equals("VP8 ")) {
                if(bitstream || length<=10 || (b[data]&1)!=0 || (b[data+3]&255)!=157 || (b[data+4]&255)!=1 || (b[data+5]&255)!=42) throw invalid();
                int partition=((b[data]&255)|((b[data+1]&255)<<8)|((b[data+2]&255)<<16))>>>5;
                if(partition==0 || partition>length-10)throw invalid();
                int[] found={((b[data+6]&255)|((b[data+7]&255)<<8))&0x3fff,((b[data+8]&255)|((b[data+9]&255)<<8))&0x3fff};
                if(dimensions!=null && !java.util.Arrays.equals(dimensions,found)) throw invalid();
                dimensions=found;bitstream=true;
            }
            long next=data+length+(length&1);
            if(next>b.length) throw invalid();
            at=(int)next;
        }
        if(at!=b.length || !bitstream || dimensions==null) throw invalid();
        return dimensions;
    }

    private static String ascii(byte[] b,int at,int length) { return new String(b,at,length,StandardCharsets.US_ASCII); }
    private static int integer(byte[] b,int at) { return ByteBuffer.wrap(b,at,4).getInt(); }
    private static int little(byte[] b,int at) { return ByteBuffer.wrap(b,at,4).order(ByteOrder.LITTLE_ENDIAN).getInt(); }
    private static int unsigned24(byte[] b,int at) { return (b[at]&255)|((b[at+1]&255)<<8)|((b[at+2]&255)<<16); }
    static ApiException invalid() { return new ApiException(HttpStatus.BAD_REQUEST,"MEDIA_INVALID_IMAGE","请选择有效的 PNG、JPEG 或静态 WebP 成品（不超过 140 KiB、4096 像素及 1600 万像素）。"); }
}
