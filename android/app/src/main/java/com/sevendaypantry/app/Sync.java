package com.sevendaypantry.app;

import android.annotation.SuppressLint;
import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import androidx.webkit.JavaScriptReplyProxy;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Keeps the widgets and the list in step. The page does it (web/src/store/widgets.ts), as only it can read the household's data: the one in the
 * app's window while there is one, else the same page without a window, for a few seconds. It runs once an hour and after a tap on a widget.
 */
public class Sync extends JobService {
    private static final int OFTEN = 1, NOW = 2, ONLINE = 3;
    private static final long HOUR = 3600_000, LONGEST = 60_000, LINGER = 15_000;      // more taps are likely to follow a tap

    @SuppressLint("StaticFieldLeak") private static WebView window;      // LauncherActivity's; it says when it goes
    @SuppressLint("StaticFieldLeak") private static Sync running;
    private static boolean waiting;      // for the page to say that all is in step
    private static String open;          // where a widget opened the app

    private final Handler clock = new Handler(Looper.getMainLooper());
    private JobParameters job;
    private WebView own;

    private static JobScheduler jobs(Context c) { return (JobScheduler) c.getSystemService(Context.JOB_SCHEDULER_SERVICE); }
    private static JobInfo.Builder job(Context c, int id) { return new JobInfo.Builder(id, new ComponentName(c, Sync.class)); }

    static void often(Context c) {
        if (jobs(c).getPendingJob(OFTEN) != null) return;
        JobInfo.Builder b = job(c, OFTEN).setPeriodic(HOUR).setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY);
        if (Build.VERSION.SDK_INT >= 26) b.setRequiresBatteryNotLow(true);
        jobs(c).schedule(b.build());
    }

    static void now(Context c) {
        waiting = true;
        if (running != null) { running.stay(LONGEST); running.look(); return; }
        JobInfo.Builder b = job(c, NOW);
        if (Build.VERSION.SDK_INT >= 31) b.setExpedited(true); else b.setOverrideDeadline(0);
        jobs(c).schedule(b.build());
    }

    static void never(Context c) { for (int id : new int[]{OFTEN, NOW, ONLINE}) jobs(c).cancel(id); }

    /** The app's window has a page, or none any more. */
    static void window(WebView web) {
        window = web;
        if (running == null) return;
        if (web != null) running.drop(); else if (waiting) running.start();
    }
    static void open(String where) { open = where; if (window != null) look(window); }

    private static void look(WebView web) { web.evaluateJavascript("window.pantryWidgets && pantryWidgets.look && pantryWidgets.look()", null); }
    private void look() { if (window != null) look(window); else if (own != null) look(own); else start(); }

    /** What the page says about the widgets, and what it hears in return. */
    static JSONObject heard(Context c, JSONObject said) throws JSONException {
        boolean news = false;
        if (said.has("done")) { Kept.made(c, said.getJSONArray("done")); news = true; }
        if (said.has("data")) { Kept.show(c, said.getString("data")); news = true; }
        if (said.has("synced")) {
            waiting = false;
            if (!said.getBoolean("synced")) jobs(c).schedule(job(c, ONLINE).setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY).setMinimumLatency(30_000).build());
            if (running != null) running.stay(running.own == null ? 0 : LINGER);
        }
        if (news) Widget.draw(c);
        JSONObject answer = new JSONObject().put("on", Widget.kinds(c)).put("acts", Kept.taps(c)).put("sync", waiting).put("open", open);
        open = null;
        return answer;
    }

    @Override public boolean onStartJob(JobParameters params) {
        if (running != null) { now(this); return false; }
        if (Widget.kinds(this).length() == 0) return false;
        running = this; job = params; waiting = true;
        stay(LONGEST); look();
        return true;
    }
    @Override public boolean onStopJob(JobParameters params) { boolean again = waiting; over(); return again; }
    @Override public void onDestroy() { over(); super.onDestroy(); }

    private void stay(long ms) { clock.removeCallbacksAndMessages(null); clock.postDelayed(this::end, ms); }
    private void end() { JobParameters done = job; over(); if (done != null) jobFinished(done, false); }
    private void over() { clock.removeCallbacksAndMessages(null); drop(); job = null; if (running == this) running = null; }
    private void drop() { if (own != null) { own.destroy(); own = null; } }

    private void start() {
        if (own != null) return;
        try { own = new WebView(this); } catch (RuntimeException e) { own = null; }
        if (own == null || !Site.wire(this, own, this::said)) { stay(0); return; }
        if (Build.VERSION.SDK_INT >= 26) own.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false);
        own.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) { return !Site.ours(Sync.this, request.getUrl()); }
            @Override public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) { if (request.isForMainFrame()) stay(0); }
            @Override public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) { drop(); stay(0); return true; }
        });
        own.loadUrl(getString(R.string.site) + "/?widgets");
    }

    private void said(String said, JavaScriptReplyProxy reply) {
        JSONObject answer = new JSONObject();
        try {
            JSONObject ask = new JSONObject(said == null ? "{}" : said); answer.put("id", ask.optInt("id"));
            if (!ask.optString("act").equals("widgets")) return;      // with no window there is nothing to share, save or color
            answer.put("value", heard(this, ask));
        } catch (JSONException | RuntimeException e) { try { answer.put("error", "NotAllowedError"); } catch (JSONException none) { return; } }
        reply.postMessage(answer.toString());
    }
}
