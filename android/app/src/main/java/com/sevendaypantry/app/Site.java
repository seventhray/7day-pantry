package com.sevendaypantry.app;

import android.annotation.SuppressLint;
import android.content.Context;
import android.content.pm.ApplicationInfo;
import android.net.Uri;
import android.webkit.WebSettings;
import android.webkit.WebView;

import androidx.webkit.JavaScriptReplyProxy;
import androidx.webkit.WebSettingsCompat;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.Set;

/** The site's page in a WebView, with what assets/page.js gives it: the app's window (LauncherActivity) and the widgets' page without one (Sync). */
final class Site {
    interface Ear { void heard(String said, JavaScriptReplyProxy reply); }

    private Site() { }

    static boolean ours(Context c, Uri u) { Uri site = Uri.parse(c.getString(R.string.site)); return u != null && site.getScheme().equals(u.getScheme()) && site.getAuthority().equals(u.getAuthority()); }

    /** False on a WebView too old to talk to the page. */
    @SuppressLint("SetJavaScriptEnabled")
    static boolean wire(Context c, WebView web, Ear ear) {
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        WebView.setWebContentsDebuggingEnabled((c.getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0);
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER) || !WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) return false;
        Set<String> site = Collections.singleton(c.getString(R.string.site));
        WebViewCompat.addWebMessageListener(web, "pantryApp", site, (view, said, origin, main, reply) -> { if (main) ear.heard(said.getData(), reply); });
        // The page is told that this app lets it use passkeys: older ones don't, and it can't see that by itself (web/src/passkeys.ts).
        boolean passkeys = WebViewFeature.isFeatureSupported(WebViewFeature.WEB_AUTHENTICATION);
        if (passkeys) {
            WebSettingsCompat.setWebAuthenticationSupport(s, WebSettingsCompat.WEB_AUTHENTICATION_SUPPORT_FOR_APP);
            passkeys = WebSettingsCompat.getWebAuthenticationSupport(s) == WebSettingsCompat.WEB_AUTHENTICATION_SUPPORT_FOR_APP; // the WebView may say no
        }
        WebViewCompat.addDocumentStartJavaScript(web, (passkeys ? "window.pantryPasskeys = true;\n" : "") + asset(c, "page.js"), site);
        return true;
    }

    private static String asset(Context c, String name) {
        try (InputStream in = c.getAssets().open(name)) {
            ByteArrayOutputStream all = new ByteArrayOutputStream(); copy(in, all); return new String(all.toByteArray(), StandardCharsets.UTF_8);
        } catch (IOException e) { throw new IllegalStateException(e); }
    }

    static void copy(InputStream in, OutputStream out) throws IOException { byte[] part = new byte[8192]; for (int n; (n = in.read(part)) > 0; ) out.write(part, 0, n); }
}
