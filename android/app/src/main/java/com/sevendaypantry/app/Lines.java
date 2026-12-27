package com.sevendaypantry.app;

import android.content.Context;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Calendar;
import java.util.List;
import java.util.Locale;

/** What a widget says: its title, its lines, one line for when it has room for no more (with a timer that runs), and where a tap on the title leads. */
final class Lines {
    final List<JSONObject> all = new ArrayList<>();
    final JSONArray taps;
    String title, short_ = "", none = "", opens;
    JSONObject timer;

    Lines(Context c, String kind) {
        JSONObject shown = Kept.shown(c); taps = Kept.taps(c);
        title = c.getString(kind.equals("shop") ? R.string.shop : kind.equals("meals") ? R.string.meals : R.string.cook);
        opens = kind.equals("cook") ? "recipes" : kind;
        if (!shown.has(kind)) { none = short_ = c.getString(shown.has("look") ? R.string.loading : R.string.start); return; }
        try { if (kind.equals("meals")) meals(c, shown.getJSONArray(kind)); else lines(c, kind, shown.optJSONObject(kind)); } catch (JSONException e) { none = short_ = c.getString(R.string.start); }
    }

    private void lines(Context c, String kind, JSONObject of) throws JSONException {
        boolean shop = kind.equals("shop");
        if (of == null) { none = short_ = c.getString(shop ? R.string.nothing : R.string.no_recipe); return; }
        title = of.getString("name"); if (!shop) opens = "recipe " + of.getString("uid");
        JSONArray lines = of.getJSONArray("lines"); int left = 0; String next = "";
        for (int i = 0; i < lines.length(); i++) {
            JSONObject l = lines.getJSONObject(i); all.add(l);
            if (l.has("t") && timer == null) timer = l;
            if (!l.has("uid") || l.optBoolean("away") || Kept.done(taps, l)) continue;
            left++; if (next.isEmpty() && "steps".equals(l.optString("part"))) next = step(c, l);
        }
        short_ = timer != null ? timer.getString("t") : !shop ? next : left == 0 ? c.getString(R.string.nothing) : left == 1 ? c.getString(R.string.one_left) : String.format(language(c), c.getString(R.string.left), left);
        if (all.isEmpty()) none = c.getString(shop ? R.string.nothing : R.string.loading);
    }

    /** "2. Roast for 40 minutes.", the number in the digits of the widget's language. */
    static String step(Context c, JSONObject l) throws JSONException { return String.format(language(c), "%d. ", l.optInt("n")) + l.getString("name"); }
    private static Locale language(Context c) { return Locale.forLanguageTag(c.getString(R.string.language)); }

    /** Seven days from today on, by the device's clock: the page may have said it yesterday. */
    private void meals(Context c, JSONArray meals) throws JSONException {
        SimpleDateFormat key = new SimpleDateFormat("yyyy-MM-dd", Locale.US), name = new SimpleDateFormat("EEE", language(c));
        Calendar day = Calendar.getInstance();
        for (int d = 0; d < 7; d++, day.add(Calendar.DATE, 1)) {
            String of = key.format(day.getTime()), label = d == 0 ? c.getString(R.string.today) : name.format(day.getTime()); boolean first = true;
            for (int i = 0; i < meals.length(); i++) {
                JSONObject m = meals.getJSONObject(i); if (!of.equals(m.getString("day"))) continue;
                all.add(new JSONObject().put("day", first ? label : "").put("name", m.getString("name")).put("open", m.getString("recipe").isEmpty() ? "meals" : "recipe " + m.getString("recipe")));
                if (d == 0) short_ += (short_.isEmpty() ? "" : ", ") + m.getString("name");
                first = false;
            }
            if (first) all.add(new JSONObject().put("day", label).put("name", c.getString(R.string.unplanned)).put("away", true).put("open", "meals"));
        }
        if (short_.isEmpty()) short_ = c.getString(R.string.unplanned);
    }
}
