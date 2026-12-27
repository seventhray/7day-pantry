package com.sevendaypantry.app;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.res.Configuration;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.SystemClock;
import android.util.TypedValue;
import android.view.View;
import android.widget.RemoteViews;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** The widgets on the home screen: Shop, Meals and Cook. Each is a title with a list under it (Rows), and a title with one line when it is a cell high. */
public abstract class Widget extends AppWidgetProvider {
    public static class Shop extends Widget { }
    public static class Meals extends Widget { }
    public static class Cook extends Widget { }

    static final String TAP = "com.sevendaypantry.app.TAP", REFRESH = "com.sevendaypantry.app.REFRESH";
    private static final Class<?>[] ALL = {Shop.class, Meals.class, Cook.class};
    private static final int LOW = 110, NARROW = 180;      // dp: no room for the list, for the button beside the +

    static String kind(Class<?> widget) { return widget == Shop.class ? "shop" : widget == Meals.class ? "meals" : "cook"; }
    private static int[] ids(Context c, Class<?> widget) { return AppWidgetManager.getInstance(c).getAppWidgetIds(new ComponentName(c, widget)); }

    /** The kinds on the home screen. */
    static JSONArray kinds(Context c) { JSONArray on = new JSONArray(); for (Class<?> w : ALL) if (ids(c, w).length > 0) on.put(kind(w)); return on; }

    static void draw(Context c) { for (Class<?> w : ALL) for (int id : ids(c, w)) draw(c, w, id); }

    @Override public void onUpdate(Context c, AppWidgetManager m, int[] ids) {      // one was added, or the device was started
        for (int id : ids) draw(c, getClass(), id);
        Sync.often(c); Sync.now(c);
    }
    @Override public void onAppWidgetOptionsChanged(Context c, AppWidgetManager m, int id, Bundle size) { draw(c, getClass(), id); }
    @Override public void onDisabled(Context c) { if (kinds(c).length() == 0) { Sync.never(c); Kept.clear(c); } }
    @Override public void onReceive(Context c, Intent said) {
        String what = said.getAction();
        if (TAP.equals(what) && said.hasExtra("act")) {
            try { Kept.tap(c, said.getStringExtra("act")); } catch (JSONException e) { return; }
            draw(c); Sync.now(c);
        } else if (REFRESH.equals(what)) Sync.now(c);
        else super.onReceive(c, said);
    }

    private static void draw(Context c, Class<?> widget, int id) {
        String kind = kind(widget);
        JSONObject all = Kept.shown(c); Look look = new Look(c, all.optJSONObject("look"));
        AppWidgetManager m = AppWidgetManager.getInstance(c);
        Bundle size = m.getAppWidgetOptions(id);
        boolean wide = c.getResources().getConfiguration().orientation == Configuration.ORIENTATION_LANDSCAPE;
        int width = size.getInt(wide ? AppWidgetManager.OPTION_APPWIDGET_MAX_WIDTH : AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH), height = size.getInt(wide ? AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT : AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT);
        boolean low = height > 0 && height < LOW * look.scale(c), narrow = width > 0 && width < NARROW, shop = widget == Shop.class;

        RemoteViews v = new RemoteViews(c.getPackageName(), R.layout.widget);
        Lines lines = new Lines(c, kind);
        look.color(v, R.id.ground, "setColorFilter", "bg");
        look.text(v, R.id.title, lines.title, 16, "ink");
        look.text(v, R.id.line, lines.short_, 14, "muted");
        look.text(v, R.id.none, lines.none, 14, "muted");
        look.color(v, R.id.refresh, "setColorFilter", "muted");
        look.color(v, R.id.add, "setColorFilter", "accent");
        v.setViewVisibility(R.id.low, low && !lines.short_.isEmpty() ? View.VISIBLE : View.GONE);
        v.setViewVisibility(R.id.clock, lines.timer != null ? View.VISIBLE : View.GONE);
        if (lines.timer != null) look.clock(v, lines.timer, 14);
        int edge = shop ? 0 : Math.round(12 * c.getResources().getDisplayMetrics().density); boolean mirrored = c.getResources().getConfiguration().getLayoutDirection() == View.LAYOUT_DIRECTION_RTL;
        v.setViewPadding(R.id.head, mirrored ? edge : 0, 0, mirrored ? 0 : edge, 0);      // as far from the edge as on the other side
        v.setViewVisibility(R.id.body, low ? View.GONE : View.VISIBLE);
        v.setViewVisibility(R.id.none, lines.none.isEmpty() ? View.GONE : View.VISIBLE);
        v.setViewVisibility(R.id.refresh, shop && !narrow ? View.VISIBLE : View.GONE);
        v.setViewVisibility(R.id.add, shop ? View.VISIBLE : View.GONE);

        v.setOnClickPendingIntent(R.id.head, opens(c, lines.opens));
        v.setOnClickPendingIntent(R.id.none, opens(c, lines.opens));
        v.setOnClickPendingIntent(R.id.add, opens(c, "add"));
        v.setOnClickPendingIntent(R.id.refresh, PendingIntent.getBroadcast(c, 0, new Intent(c, widget).setAction(REFRESH), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));
        // A line in Meals opens the app, one in the others is ticked. What it stands for is filled in by Rows.
        int fill = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0);
        v.setPendingIntentTemplate(R.id.rows, widget == Meals.class ? PendingIntent.getActivity(c, 1, app(c), fill) : PendingIntent.getBroadcast(c, 1, new Intent(c, widget).setAction(TAP), fill));
        v.setRemoteAdapter(R.id.rows, new Intent(c, Rows.class).setData(Uri.parse("rows:" + kind)));
        m.updateAppWidget(id, v);
        m.notifyAppWidgetViewDataChanged(id, R.id.rows);
    }

    private static Intent app(Context c) { return new Intent(c, LauncherActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK); }
    private static PendingIntent opens(Context c, String where) { return PendingIntent.getActivity(c, 0, app(c).setAction("open " + where).putExtra("open", where), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE); }

    /** The app's colors and text size, by day and by night. */
    static final class Look {
        private final JSONObject day, night; private final boolean dark; private final String mode; private final float size;

        Look(Context c, JSONObject look) {
            JSONObject l = look == null ? new JSONObject() : look;
            day = l.optJSONObject("day"); night = l.optJSONObject("night"); mode = l.optString("mode", "system"); size = l.optInt("text", 100) / 100f;
            dark = (c.getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
        }
        float scale(Context c) { return Math.max(1, size * c.getResources().getConfiguration().fontScale); }

        private int of(boolean dark, String name) {
            JSONObject from = dark ? night : day;
            try { return Color.parseColor(from == null ? "" : from.optString(name)); } catch (RuntimeException e) { return Color.parseColor(plain(dark, name)); }
        }
        /** Until the page has said. */
        private static String plain(boolean dark, String name) {
            switch (name) { case "bg": return dark ? "#19191C" : "#F9F8F4"; case "ink": return dark ? "#ECEAF0" : "#29272B"; case "accent": return dark ? "#B9A2F0" : "#5C4299"; default: return dark ? "#A5A2AC" : "#656268"; }
        }
        void color(RemoteViews v, int id, String method, String name) {
            boolean follows = mode.equals("system");
            if (follows && Build.VERSION.SDK_INT >= 31) v.setColorInt(id, method, of(false, name), of(true, name));      // changes with the device by itself
            else v.setInt(id, method, of(follows ? dark : !mode.equals("light"), name));
        }
        /** A timer's clock: counts down by itself while it runs. */
        void clock(RemoteViews v, JSONObject timer, int sp) {
            long ends = timer.optLong("ends"), left = ends > 0 ? ends - System.currentTimeMillis() : timer.optLong("left");
            v.setChronometer(R.id.clock, SystemClock.elapsedRealtime() + left, null, ends > 0); v.setChronometerCountDown(R.id.clock, true);
            v.setTextViewTextSize(R.id.clock, TypedValue.COMPLEX_UNIT_SP, sp * size); color(v, R.id.clock, "setTextColor", "accent");
        }
        void text(RemoteViews v, int id, CharSequence text, int sp, String color) {
            v.setTextViewText(id, text); v.setTextViewTextSize(id, TypedValue.COMPLEX_UNIT_SP, sp * size); color(v, id, "setTextColor", color);
        }
    }
}
