package it.zaramella.znotekeeper;

import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;

import androidx.wear.remote.interactions.RemoteActivityHelper;

import org.json.JSONObject;

/** Un'attività a schermo intero: titolo, scadenza, dettagli, «Fatto» e apertura sul telefono. */
public class DetailActivity extends Screen {
    private boolean busy;

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        String id = getIntent().getStringExtra("id");
        JSONObject t = id != null ? Sync.find(Store.cache(this), "tasks", id) : null;
        if (t == null) {
            finish();
            return;
        }
        Tasks.Row r = new Tasks.Row(t, false);
        addText((r.star ? "★ " : "") + r.title, 18, Tasks.TEXT, true);
        if (!r.meta.isEmpty()) addText(r.meta, 14, r.metaColor, false);
        if (!r.notes.isEmpty()) addText(r.notes, 15, Tasks.TEXT, false);
        chip("Fatto", true, () -> {
            if (busy) return;
            busy = true;
            buzz();
            IO.execute(() -> {
                String err = Sync.complete(getApplicationContext(), id);
                runOnUiThread(() -> {
                    busy = false;
                    if (err != null) toast(err);
                    else finish();
                });
            });
        });
        chip("Apri sul telefono", false, () -> {
            Uri u = Uri.parse(Store.app(this) + "?task=" + Uri.encode(id));
            new RemoteActivityHelper(this, IO).startRemoteActivity(
                    new Intent(Intent.ACTION_VIEW, u).addCategory(Intent.CATEGORY_BROWSABLE), null);
            toast("Guarda il telefono");
        });
    }
}
