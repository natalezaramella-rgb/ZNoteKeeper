package it.zaramella.znotekeeper;

import android.content.Context;

/** Ciò che cambia tra telefono e orologio per il codice in comune (Sync, BootReceiver). L'orologio ha il suo Platform in android-watch/. */
final class Platform {
    /** Sul telefono servono anche riunioni, progetti e appuntamenti per Android Auto. */
    static final String FEED = "widget/tasks?car=1";

    private Platform() {}

    /** La copia delle attività è cambiata: si ridisegna ciò che la mostra. */
    static void changed(Context c) {
        TasksWidget.updateAll(c);
    }

    /** Dati appena scaricati dal sito. */
    static void synced(Context c) {
        TasksWidget.updateAll(c);
        Voice.schedule(c);
    }
}
