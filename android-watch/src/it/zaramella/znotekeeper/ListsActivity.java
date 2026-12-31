package it.zaramella.znotekeeper;

import android.os.Bundle;

import org.json.JSONObject;

/** Sceglie l'elenco mostrato dall'app e dal riquadro. */
public class ListsActivity extends Screen {
    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        JSONObject cache = Store.cache(this);
        String cur = Tasks.list(this, cache);
        addText("Elenco", 16, Tasks.TEXT, true);
        for (JSONObject l : Sync.asList(cache.optJSONArray("lists"))) {
            String id = l.optString("id");
            chip(l.optString("title"), id.equals(cur), () -> {
                Tasks.choose(this, id);
                Platform.changed(this);
                finish();
            });
        }
    }
}
