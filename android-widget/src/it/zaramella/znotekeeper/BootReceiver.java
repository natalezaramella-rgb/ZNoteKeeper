package it.zaramella.znotekeeper;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

public class BootReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context c, Intent i) {
        if (Store.paired(c)) {
            RefreshJob.schedule(c);
            Platform.synced(c);
        }
    }
}
