package com.sevendaypantry.app;

import android.content.Context;
import android.content.Intent;
import android.text.SpannableString;
import android.text.style.StrikethroughSpan;
import android.view.View;
import android.widget.RemoteViews;
import android.widget.RemoteViewsService;

import org.json.JSONException;
import org.json.JSONObject;

/** The lines of a widget's list, drawn when the home screen asks for them. */
public class Rows extends RemoteViewsService {
    @Override public RemoteViewsFactory onGetViewFactory(Intent of) { return new Factory(getApplicationContext(), of.getData() == null ? "shop" : of.getData().getSchemeSpecificPart()); }

    private static final class Factory implements RemoteViewsFactory {
        private final Context c; private final String kind;
        private Lines lines; private Widget.Look look;

        Factory(Context c, String kind) { this.c = c; this.kind = kind; }

        @Override public void onCreate() { onDataSetChanged(); }
        @Override public void onDataSetChanged() { lines = new Lines(c, kind); look = new Widget.Look(c, Kept.shown(c).optJSONObject("look")); }
        @Override public void onDestroy() { }
        @Override public int getCount() { return lines.all.size(); }
        @Override public RemoteViews getLoadingView() { return new RemoteViews(c.getPackageName(), R.layout.row_heading); }
        @Override public int getViewTypeCount() { return 4; }
        @Override public long getItemId(int at) { return at; }
        @Override public boolean hasStableIds() { return false; }

        @Override public RemoteViews getViewAt(int at) {
            if (at >= lines.all.size()) return getLoadingView();
            JSONObject l = lines.all.get(at);
            try { return l.has("h") ? heading(l) : l.has("t") ? timer(l) : l.has("day") ? meal(l) : line(l); } catch (JSONException e) { return getLoadingView(); }
        }

        private RemoteViews of(int layout) { return new RemoteViews(c.getPackageName(), layout); }

        private RemoteViews heading(JSONObject l) throws JSONException { RemoteViews v = of(R.layout.row_heading); look.text(v, R.id.name, l.getString("h"), 13, "muted"); return v; }

        private RemoteViews timer(JSONObject l) throws JSONException {
            RemoteViews v = of(R.layout.row_timer);
            look.text(v, R.id.name, l.getString("t"), 15, "ink"); look.clock(v, l, 18);
            return v;
        }

        private RemoteViews meal(JSONObject l) throws JSONException {
            RemoteViews v = of(R.layout.row_meal);
            look.text(v, R.id.day, l.getString("day"), 13, "muted"); look.text(v, R.id.name, l.getString("name"), 15, l.optBoolean("away") ? "muted" : "ink");
            v.setOnClickFillInIntent(R.id.row, new Intent().putExtra("open", l.getString("open")));
            return v;
        }

        private RemoteViews line(JSONObject l) throws JSONException {
            RemoteViews v = of(R.layout.row); boolean ticked = l.has("uid"), done = ticked && Kept.done(lines.taps, l);
            String name = l.has("n") ? l.getInt("n") + ". " + l.getString("name") : l.getString("name"), qty = l.optString("qty"), note = l.optString("note");
            SpannableString said = new SpannableString(qty.isEmpty() ? name : name + " " + qty); if (done) said.setSpan(new StrikethroughSpan(), 0, name.length(), 0);
            look.text(v, R.id.name, said, 15, done || l.optBoolean("away") ? "muted" : "ink");
            look.text(v, R.id.note, note, 13, "muted"); v.setViewVisibility(R.id.note, note.isEmpty() ? View.GONE : View.VISIBLE);
            v.setViewVisibility(R.id.box, ticked ? View.VISIBLE : View.GONE);
            if (!ticked) return v;
            v.setImageViewResource(R.id.box, done ? R.drawable.box_done : R.drawable.box); look.color(v, R.id.box, "setColorFilter", done ? "accent" : "edge");
            v.setContentDescription(R.id.box, c.getString(done ? R.string.ticked : R.string.unticked));
            JSONObject act = new JSONObject().put("do", l.has("part") ? "cross" : "check").put("uid", l.getString("uid")).put("on", !done);
            if (l.has("part")) act.put("part", l.getString("part")).put("line", l.getInt("line"));
            v.setOnClickFillInIntent(R.id.row, new Intent().putExtra("act", act.toString()));
            return v;
        }
    }
}
