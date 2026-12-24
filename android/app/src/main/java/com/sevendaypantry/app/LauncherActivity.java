package com.sevendaypantry.app;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.res.Configuration;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.MediaStore;
import android.util.Base64;
import android.view.Gravity;
import android.view.View;
import android.view.ViewTreeObserver;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import androidx.core.content.FileProvider;
import androidx.core.graphics.ColorUtils;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import androidx.webkit.JavaScriptReplyProxy;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Set;

/**
 * The app: one window with 7daypantry.com in Android's own WebView. The household's data is kept in this app, and no browser on the device has
 * a part in it. assets/page.js gives the page what a browser would.
 */
public class LauncherActivity extends Activity {
    private static final int PICK = 1, SAVE = 2;
    private static final List<String> OUTSIDE = Arrays.asList("https", "http", "mailto", "tel", "webcal");

    private FrameLayout root;
    private WebView web;
    private View message;
    private boolean drawn, failed, keyboard;
    private ValueCallback<Uri[]> picked;
    private Uri photo;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        empty("photos");
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        if (Build.VERSION.SDK_INT < 35) { getWindow().setStatusBarColor(Color.TRANSPARENT); getWindow().setNavigationBarColor(Build.VERSION.SDK_INT < 26 ? Color.BLACK : Color.TRANSPARENT); }
        root = new FrameLayout(this);
        // The page has the room between the bars, and above the keyboard while it is open.
        ViewCompat.setOnApplyWindowInsetsListener(root, (v, all) -> {
            Insets in = all.getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout() | WindowInsetsCompat.Type.ime());
            v.setPadding(in.left, in.top, in.right, in.bottom);
            // The page hides its tabs meanwhile (style.css).
            boolean typing = all.isVisible(WindowInsetsCompat.Type.ime());
            if (typing != keyboard) { keyboard = typing; if (web != null) web.evaluateJavascript("document.documentElement.toggleAttribute('data-keyboard', " + typing + ")", null); }
            return WindowInsetsCompat.CONSUMED;
        });
        setContentView(root);
        paint(getPreferences(MODE_PRIVATE).getInt(barKey(), getColor(R.color.page)));
        // The start picture stays until the page is there, four seconds at most.
        root.getViewTreeObserver().addOnPreDrawListener(new ViewTreeObserver.OnPreDrawListener() {
            @Override public boolean onPreDraw() { if (drawn) root.getViewTreeObserver().removeOnPreDrawListener(this); return drawn; }
        });
        root.postDelayed(this::show, 4000);
        if (Build.VERSION.SDK_INT >= 33) getOnBackInvokedDispatcher().registerOnBackInvokedCallback(android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::back);
        open(getIntent());
    }

    private void show() { if (!drawn) { drawn = true; root.invalidate(); } }

    private boolean ours(Uri u) { Uri site = Uri.parse(getString(R.string.site)); return u != null && site.getScheme().equals(u.getScheme()) && site.getAuthority().equals(u.getAuthority()); }

    /** The page a link names, such as an invite, or the start page. Any app may send a link here, so another site is never opened. */
    private void open(Intent intent) {
        if (web == null && !build()) return;
        Uri link = intent.getData();
        web.loadUrl(ours(link) ? link.toString() : getString(R.string.site) + "/");
    }

    private boolean build() {
        try { web = new WebView(this); } catch (RuntimeException e) { web = null; }      // switched off, missing, or being updated this moment
        if (web == null) { say(R.string.no_webview, this::recreate); return false; }
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        WebView.setWebContentsDebuggingEnabled((getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0);
        textSize();
        web.setBackgroundColor(Color.TRANSPARENT);
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        web.setWebViewClient(new Page());
        web.setWebChromeClient(new Chooser());
        Set<String> site = Collections.singleton(getString(R.string.site));
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER) && WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
            WebViewCompat.addWebMessageListener(web, "pantryApp", site, (view, said, origin, main, reply) -> { if (main) heard(said.getData(), reply); });
            WebViewCompat.addDocumentStartJavaScript(web, asset("page.js"), site);
        }
        root.addView(web, 0, new FrameLayout.LayoutParams(-1, -1));
        return true;
    }

    /** The page's sizes follow the browser's text size (1rem), so the device's setting goes there and nothing is enlarged twice. */
    private void textSize() { web.getSettings().setTextZoom(100); web.getSettings().setDefaultFontSize(Math.round(16 * getResources().getConfiguration().fontScale)); }

    private boolean night() { return (getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES; }
    private String barKey() { return night() ? "bar.night" : "bar.day"; }

    private void paint(int color) {
        root.setBackgroundColor(color);
        boolean light = ColorUtils.calculateLuminance(color) > 0.4;
        WindowInsetsControllerCompat bars = WindowCompat.getInsetsController(getWindow(), root);
        bars.setAppearanceLightStatusBars(light); bars.setAppearanceLightNavigationBars(light);
    }

    /** A line of text and a button in place of the page. */
    private void say(int text, Runnable again) {
        LinearLayout box = new LinearLayout(this); box.setOrientation(LinearLayout.VERTICAL); box.setGravity(Gravity.CENTER); box.setBackgroundColor(getColor(R.color.page));
        int gap = Math.round(24 * getResources().getDisplayMetrics().density); box.setPadding(gap, gap, gap, gap);
        TextView line = new TextView(this); line.setText(text); line.setTextSize(18); line.setTextColor(getColor(R.color.ink)); line.setGravity(Gravity.CENTER); line.setPadding(0, 0, 0, gap);
        Button button = new Button(this); button.setText(R.string.again); button.setAllCaps(false); button.setOnClickListener(v -> again.run());
        box.addView(line, new LinearLayout.LayoutParams(-2, -2)); box.addView(button, new LinearLayout.LayoutParams(-2, -2));
        clear(); message = box; root.addView(box, new FrameLayout.LayoutParams(-1, -1)); paint(getColor(R.color.page)); show();
    }
    private void clear() { if (message != null) { root.removeView(message); message = null; } }

    private class Page extends WebViewClient {
        @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            if (!request.isForMainFrame() || ours(request.getUrl())) return false;
            outside(request.getUrl()); return true;
        }
        @Override public void onPageStarted(WebView view, String url, Bitmap icon) { failed = false; }
        @Override public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
            if (request.isForMainFrame()) { failed = true; say(R.string.offline, view::reload); }
        }
        @Override public void onPageCommitVisible(WebView view, String url) { if (!failed) { clear(); show(); } }
        // Android may end the page's process to free memory, or it may crash. Everything is on the device already.
        @Override public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) { root.removeView(web); web.destroy(); web = null; recreate(); return true; }
    }

    /** Another site opens in the browser, or in its own app. */
    private void outside(Uri uri) {
        if (uri.getScheme() == null || !OUTSIDE.contains(uri.getScheme())) return;
        start(new Intent(Intent.ACTION_VIEW, uri).addCategory(Intent.CATEGORY_BROWSABLE), 0);
    }

    private boolean start(Intent intent, int code) {
        try { if (code == 0) startActivity(intent); else startActivityForResult(intent, code); return true; }
        catch (ActivityNotFoundException | SecurityException e) { Toast.makeText(this, R.string.no_app, Toast.LENGTH_LONG).show(); return false; }
    }

    private class Chooser extends WebChromeClient {
        @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> done, FileChooserParams wanted) {
            if (picked != null) picked.onReceiveValue(null);
            picked = done; photo = null; empty("photos");
            Intent camera = new Intent(MediaStore.ACTION_IMAGE_CAPTURE);
            if (wanted.isCaptureEnabled() && camera.resolveActivity(getPackageManager()) != null) {
                File dir = new File(getCacheDir(), "photos"); dir.mkdirs();
                photo = FileProvider.getUriForFile(LauncherActivity.this, getPackageName() + ".files", new File(dir, System.currentTimeMillis() + ".jpg"));
                camera.putExtra(MediaStore.EXTRA_OUTPUT, photo).setClipData(ClipData.newRawUri("", photo)); camera.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_READ_URI_PERMISSION);
            }
            if (!start(photo != null ? camera : wanted.createIntent(), PICK)) { picked = null; return false; }
            return true;
        }
    }

    @Override
    protected void onActivityResult(int code, int result, Intent data) {
        super.onActivityResult(code, result, data);
        if (code == PICK && picked != null) {
            picked.onReceiveValue(result != RESULT_OK ? null : photo != null ? new Uri[]{photo} : WebChromeClient.FileChooserParams.parseResult(result, data));
            picked = null; photo = null;
        }
        if (code == SAVE) {
            File made = new File(getCacheDir(), "saving/file");
            if (result == RESULT_OK && data != null && data.getData() != null) {
                try (InputStream in = new FileInputStream(made); OutputStream out = getContentResolver().openOutputStream(data.getData(), "wt")) { copy(in, out); }
                catch (IOException | RuntimeException e) { Toast.makeText(this, R.string.not_saved, Toast.LENGTH_LONG).show(); }
            }
            empty("saving");
        }
    }

    /** What page.js asks for. */
    private void heard(String said, JavaScriptReplyProxy reply) {
        JSONObject answer = new JSONObject();
        try {
            JSONObject ask = new JSONObject(said == null ? "{}" : said); answer.put("id", ask.optInt("id"));
            switch (ask.optString("act")) {
                case "bar": {
                    int color = Color.parseColor(ask.getString("color")); paint(color); getPreferences(MODE_PRIVATE).edit().putInt(barKey(), color).apply(); return;
                }
                case "share": {
                    Intent send = new Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, ask.getString("text")).putExtra(Intent.EXTRA_SUBJECT, ask.optString("title"));
                    if (!start(Intent.createChooser(send, null), 0)) answer.put("error", "AbortError"); break;
                }
                case "copy": {
                    ((ClipboardManager) getSystemService(CLIPBOARD_SERVICE)).setPrimaryClip(ClipData.newPlainText("", ask.getString("text"))); break;
                }
                case "paste": {
                    ClipData clip = ((ClipboardManager) getSystemService(CLIPBOARD_SERVICE)).getPrimaryClip();
                    CharSequence text = clip == null || clip.getItemCount() == 0 ? "" : clip.getItemAt(0).coerceToText(this); answer.put("value", text == null ? "" : text.toString()); break;
                }
                case "save": {
                    File dir = new File(getCacheDir(), "saving"); dir.mkdirs(); try (OutputStream out = new FileOutputStream(new File(dir, "file"))) { out.write(Base64.decode(ask.getString("data"), Base64.DEFAULT)); }
                    String type = ask.optString("type"); int more = type.indexOf(';'); if (more >= 0) type = type.substring(0, more);
                    Intent create = new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType(type.isEmpty() ? "application/octet-stream" : type).putExtra(Intent.EXTRA_TITLE, ask.getString("name"));
                    if (!start(create, SAVE)) answer.put("error", "AbortError"); break;
                }
                default: return;
            }
        } catch (JSONException | IOException | RuntimeException e) {
            try { answer.put("error", "NotAllowedError"); } catch (JSONException none) { return; }
        }
        reply.postMessage(answer.toString());
    }

    private void empty(String dir) { File[] old = new File(getCacheDir(), dir).listFiles(); if (old != null) for (File f : old) f.delete(); }

    private static void copy(InputStream in, OutputStream out) throws IOException { byte[] part = new byte[8192]; for (int n; (n = in.read(part)) > 0; ) out.write(part, 0, n); }

    private String asset(String name) {
        try (InputStream in = getAssets().open(name)) {
            ByteArrayOutputStream all = new ByteArrayOutputStream(); copy(in, all); return new String(all.toByteArray(), StandardCharsets.UTF_8);
        } catch (IOException e) { throw new IllegalStateException(e); }
    }

    private void back() { if (web != null && message == null && web.canGoBack()) web.goBack(); else moveTaskToBack(true); }
    @Override @SuppressWarnings("deprecation") public void onBackPressed() { back(); }      // up to Android 12

    @Override protected void onNewIntent(Intent intent) { super.onNewIntent(intent); setIntent(intent); if (ours(intent.getData())) open(intent); }
    @Override public void onConfigurationChanged(Configuration now) { setTheme(R.style.App); super.onConfigurationChanged(now); if (web != null) textSize(); }
    @Override protected void onResume() { super.onResume(); if (web != null) web.onResume(); }
    @Override protected void onPause() { super.onPause(); if (web != null) web.onPause(); }
    @Override protected void onDestroy() { if (web != null) { root.removeView(web); web.destroy(); } super.onDestroy(); }
}
