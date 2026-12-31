package it.zaramella.znotekeeper;

import android.content.Context;
import android.content.Intent;

import androidx.wear.tiles.TileService;

/** Lato orologio del codice in comune con il telefono: qui bastano elenchi e attività. */
final class Platform {
    static final String FEED = "widget/tasks";
    /** Avvisa le schermate aperte che la copia delle attività è cambiata. */
    static final String CHANGED = "it.zaramella.znotekeeper.CHANGED";

    private Platform() {}

    static void changed(Context c) {
        TileService.getUpdater(c).requestUpdate(TasksTile.class);
        c.sendBroadcast(new Intent(CHANGED).setPackage(c.getPackageName()));
    }

    static void synced(Context c) {
        changed(c);
    }
}
