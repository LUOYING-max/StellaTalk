package com.stellatalk.backend.agent;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;
import com.stellatalk.backend.common.ApiException;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.Base64;
import javax.imageio.ImageIO;
import org.junit.jupiter.api.Test;

class McpMediaServiceTest {
    final WebpageFetcher fetcher=mock(WebpageFetcher.class);
    final McpMediaService service=new McpMediaService(fetcher);
    final String url="https://images.example/picture.png?private-token=redacted";
    byte[] png()throws Exception{
        ByteArrayOutputStream output=new ByteArrayOutputStream();assertTrue(ImageIO.write(new BufferedImage(2,2,BufferedImage.TYPE_INT_RGB),"png",output));return output.toByteArray();
    }
    @Test void returnsOnlyVerifiedMimeAndRealBase64WithoutRetainingRemoteResource()throws Exception{
        byte[] bytes=png();when(fetcher.fetchMedia(url)).thenReturn(new WebpageFetcher.Page(URI.create(url),"image/png; charset=binary",bytes,false));
        var result=service.fetch(new McpMediaService.Request(url));assertEquals("image/png",result.mimeType());assertArrayEquals(bytes,Base64.getDecoder().decode(result.data()));
        assertFalse(result.toString().contains(result.data()));assertFalse(new McpMediaService.Request(url).toString().contains("private-token"));
        verify(fetcher).fetchMedia(url);
    }
    @Test void rejectsForgedMimeSvgTruncatedImagesAndOversizeBytes()throws Exception{
        for(WebpageFetcher.Page page:java.util.List.of(
                new WebpageFetcher.Page(URI.create(url),"image/jpeg",png(),false),
                new WebpageFetcher.Page(URI.create(url),"image/png","<svg><script/></svg>".getBytes(StandardCharsets.UTF_8),false),
                new WebpageFetcher.Page(URI.create(url),"image/png",java.util.Arrays.copyOf(png(),16),false),
                new WebpageFetcher.Page(URI.create(url),"image/png",new byte[2*1024*1024+1],false),
                new WebpageFetcher.Page(URI.create(url),"image/png",png(),true))){
            when(fetcher.fetchMedia(url)).thenReturn(page);
            assertEquals("MCP_MEDIA_INVALID",assertThrows(ApiException.class,()->service.fetch(new McpMediaService.Request(url))).getCode());
        }
    }
    @Test void mapsNetworkFailuresToSafeErrorsWithoutLeakingSignedUrls(){
        when(fetcher.fetchMedia(url)).thenThrow(new ApiException(org.springframework.http.HttpStatus.BAD_GATEWAY,"WEBPAGE_DNS_FAILED",url));
        var error=assertThrows(ApiException.class,()->service.fetch(new McpMediaService.Request(url)));
        assertEquals("MCP_MEDIA_FETCH_FAILED",error.getCode());assertFalse(error.getSafeMessage().contains(url));
        assertThrows(ApiException.class,()->service.fetch(null));
        assertThrows(ApiException.class,()->service.fetch(new McpMediaService.Request(null)));
    }
}
