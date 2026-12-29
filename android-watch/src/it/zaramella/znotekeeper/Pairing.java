package it.zaramella.znotekeeper;

import android.util.Base64;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.Locale;

/**
 * Collegamento con il QR code. L'orologio sceglie token e chiave di passaggio; nel QR code mette l'impronta del token
 * e la chiave, dopo il «#», così non arrivano al sito. Il telefono (app/js/watch.js) chiude con la chiave di passaggio
 * la chiave dello spazio e l'orologio la ritira con il suo token, che non ha mai mostrato a nessuno.
 */
final class Pairing {
    final String token;
    final byte[] key = new byte[16];
    private final byte[] hash;

    Pairing() {
        SecureRandom r = new SecureRandom();
        byte[] t = new byte[32];
        r.nextBytes(t);
        r.nextBytes(key);
        token = url(t);
        hash = sha(token);
    }

    String link() {
        return "https://" + BuildInfo.HOST + "/znotekeeper/#w=" + url(hash) + "." + url(key);
    }

    /** Quattro cifre da confrontare con il telefono (checkCode in watch.js). */
    String check() {
        long n = ((hash[0] & 0xFFL) << 24) | ((hash[1] & 0xFFL) << 16) | ((hash[2] & 0xFFL) << 8) | (hash[3] & 0xFFL);
        return String.format(Locale.US, "%04d", n % 10000);
    }

    static String rest() {
        return "https://" + BuildInfo.HOST + "/wp-json/znk/v1/";
    }

    static String app() {
        return "https://" + BuildInfo.HOST + "/znotekeeper/";
    }

    private static String url(byte[] b) {
        return Base64.encodeToString(b, Base64.URL_SAFE | Base64.NO_PADDING | Base64.NO_WRAP);
    }

    private static byte[] sha(String s) {
        try {
            return MessageDigest.getInstance("SHA-256").digest(s.getBytes(StandardCharsets.UTF_8));
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }
}
