package it.zaramella.znotekeeper;

import android.content.Context;

import org.json.JSONObject;

import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Calendar;
import java.util.List;
import java.util.Locale;

/** Righe da mostrare: stesso ordine e stesse etichette del widget del telefono. */
final class Tasks {
    static final int TEXT = 0xFFE1E7EF, MUTED = 0xFF9AA4B2, ACCENT = 0xFFFFD500, LATE = 0xFFFF7A7A, CARD = 0xFF171D26, DARK = 0xFF0A0C10;
    /** L'orologio ha un solo elenco scelto, tenuto dove il telefono tiene quello di un widget. */
    private static final int SLOT = 0;

    static final class Row {
        final String id, title, meta, notes;
        final boolean sub, star;
        final int metaColor;

        Row(JSONObject t, boolean sub) {
            JSONObject d = t.optJSONObject("d");
            if (d == null) d = new JSONObject();
            this.id = t.optString("id");
            this.sub = sub;
            String s = d.optString("title", "").trim();
            title = s.isEmpty() ? "Senza titolo" : s;
            notes = d.isNull("notes") ? "" : d.optString("notes", "").trim();
            star = d.optBoolean("star");
            JSONObject due = d.optJSONObject("due");
            String date = due != null ? due.optString("date", "") : "";
            if (date.length() == 10) {
                String time = due.isNull("time") ? "" : due.optString("time", "");
                String today = Sync.today();
                int cmp = date.compareTo(today);
                meta = dayLabel(date, today) + (time.isEmpty() ? "" : " " + time) + (repeats(d) ? "  ↻" : "");
                metaColor = cmp < 0 ? LATE : cmp == 0 ? ACCENT : MUTED;
            } else {
                meta = "";
                metaColor = MUTED;
            }
        }
    }

    private Tasks() {}

    static String list(Context c, JSONObject cache) {
        String l = Store.widgetList(c, SLOT);
        if (l != null && Sync.find(cache, "lists", l) != null) return l;
        List<JSONObject> ls = Sync.asList(cache.optJSONArray("lists"));
        return ls.isEmpty() ? null : ls.get(0).optString("id");
    }

    static void choose(Context c, String id) {
        Store.setWidgetList(c, SLOT, id);
    }

    static String title(JSONObject cache, String list) {
        JSONObject o = list != null ? Sync.find(cache, "lists", list) : null;
        return o != null ? o.optString("title") : "Attività";
    }

    static List<Row> rows(JSONObject cache, String list) {
        List<Row> out = new ArrayList<>();
        if (list == null) return out;
        for (JSONObject t : Sync.children(cache, list, true)) {
            out.add(new Row(t, false));
            for (JSONObject s : Sync.children(cache, t.optString("id"), true)) out.add(new Row(s, true));
        }
        return out;
    }

    static boolean repeats(JSONObject d) {
        JSONObject r = d.optJSONObject("repeat");
        return r != null && !"none".equals(r.optString("every", "none"));
    }

    static String dayLabel(String date, String today) {
        Calendar d = Sync.parseDay(date), t = Sync.parseDay(today);
        long diff = Math.round((d.getTimeInMillis() - t.getTimeInMillis()) / 86400000.0);
        if (diff == 0) return "Oggi";
        if (diff == 1) return "Domani";
        if (diff == -1) return "Ieri";
        String f = d.get(Calendar.YEAR) == t.get(Calendar.YEAR) ? "EEE d MMM" : "d MMM yyyy";
        return new SimpleDateFormat(f, Locale.ITALIAN).format(d.getTime());
    }
}
