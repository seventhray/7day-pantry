package com.sevendaypantry.app;

import android.content.Context;
import android.content.SharedPreferences;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.HashSet;
import java.util.Set;
import java.util.UUID;

/** What the widgets show, as the page told it last, and what was tapped on them since. It is this app's own and never leaves the device. */
final class Kept {
    private Kept() { }

    private static SharedPreferences in(Context c) { return c.getSharedPreferences("widgets", Context.MODE_PRIVATE); }

    /** Empty when no household is signed in here, or the page has told nothing yet. */
    static JSONObject shown(Context c) { try { return new JSONObject(in(c).getString("data", "{}")); } catch (JSONException e) { return new JSONObject(); } }
    static JSONArray taps(Context c) { try { return new JSONArray(in(c).getString("taps", "[]")); } catch (JSONException e) { return new JSONArray(); } }

    static void show(Context c, String data) {
        SharedPreferences.Editor e = in(c).edit().putString("data", data);
        if (data.equals("{}")) e.remove("taps");      // signed out: nothing of the household stays
        e.apply();
    }

    static void clear(Context c) { in(c).edit().clear().apply(); }

    private static String of(JSONObject tap) { return tap.optString("uid") + " " + tap.optString("part") + " " + tap.optInt("line"); }

    /** A second tap on the same thing takes the place of the first. */
    static void tap(Context c, String said) throws JSONException {
        JSONObject tap = new JSONObject(said).put("id", UUID.randomUUID().toString());
        JSONArray rest = new JSONArray(), all = taps(c);
        for (int i = 0; i < all.length(); i++) if (!of(all.getJSONObject(i)).equals(of(tap))) rest.put(all.getJSONObject(i));
        in(c).edit().putString("taps", rest.put(tap).toString()).apply();
    }

    /** The page has made these changes. */
    static void made(Context c, JSONArray ids) throws JSONException {
        Set<String> done = new HashSet<>(); for (int i = 0; i < ids.length(); i++) done.add(ids.getString(i));
        JSONArray rest = new JSONArray(), all = taps(c);
        for (int i = 0; i < all.length(); i++) if (!done.contains(all.getJSONObject(i).getString("id"))) rest.put(all.getJSONObject(i));
        in(c).edit().putString("taps", rest.toString()).apply();
    }

    /** A line as it is after the taps the page has not made yet. */
    static boolean done(JSONArray taps, JSONObject line) {
        for (int i = taps.length() - 1; i >= 0; i--) { JSONObject t = taps.optJSONObject(i); if (t != null && of(t).equals(of(line))) return t.optBoolean("on"); }
        return line.optBoolean("done");
    }
}
