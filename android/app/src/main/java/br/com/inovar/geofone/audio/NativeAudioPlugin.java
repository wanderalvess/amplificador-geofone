package br.com.inovar.geofone.audio;

import android.Manifest;
import android.content.ContentValues;
import android.content.Context;
import android.media.AudioDeviceCallback;
import android.media.AudioDeviceInfo;
import android.media.AudioManager;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.provider.MediaStore;
import android.util.Base64;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;

@CapacitorPlugin(
        name = "NativeAudio",
        permissions = {@Permission(strings = {Manifest.permission.RECORD_AUDIO}, alias = "microphone")}
)
public class NativeAudioPlugin extends Plugin implements NativeAudioEngine.Listener {

    private NativeAudioEngine engine;
    private AudioManager audioManager;
    private final AudioDeviceCallback deviceCallback = new AudioDeviceCallback() {
        @Override
        public void onAudioDevicesAdded(AudioDeviceInfo[] added) {
            notifyListeners("devicechange", new JSObject());
        }

        @Override
        public void onAudioDevicesRemoved(AudioDeviceInfo[] removed) {
            NativeAudioEngine e = engine;
            if (e != null && e.isRunning()) {
                for (AudioDeviceInfo d : removed) {
                    if (d.isSource() && d.getId() == e.deviceId) {
                        e.stop();
                        notifyListeners("trackEnded", new JSObject());
                        break;
                    }
                }
            }
            notifyListeners("devicechange", new JSObject());
        }
    };

    @Override
    public void load() {
        audioManager = (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
        audioManager.registerAudioDeviceCallback(deviceCallback, new Handler(Looper.getMainLooper()));
        engine = new NativeAudioEngine(getContext(), this);
    }

    @Override
    protected void handleOnDestroy() {
        if (engine != null) engine.stop();
        if (audioManager != null) audioManager.unregisterAudioDeviceCallback(deviceCallback);
    }

    @PluginMethod
    public void listInputs(PluginCall call) {
        JSArray list = new JSArray();
        for (AudioDeviceInfo d : audioManager.getDevices(AudioManager.GET_DEVICES_INPUTS)) {
            int t = d.getType();
            // Só entradas úteis para a sonda: mic interno, P2, USB.
            if (t != AudioDeviceInfo.TYPE_BUILTIN_MIC && t != AudioDeviceInfo.TYPE_WIRED_HEADSET
                    && t != AudioDeviceInfo.TYPE_USB_DEVICE && t != AudioDeviceInfo.TYPE_USB_HEADSET
                    && t != AudioDeviceInfo.TYPE_USB_ACCESSORY) continue;
            // O microfone interno aparece várias vezes (inferior/superior); basta um.
            if (t == AudioDeviceInfo.TYPE_BUILTIN_MIC && hasBuiltin(list)) continue;
            JSObject o = new JSObject();
            o.put("deviceId", String.valueOf(d.getId()));
            o.put("label", NativeAudioEngine.describe(d));
            o.put("kind", "audioinput");
            o.put("type", t);
            list.put(o);
        }
        JSObject ret = new JSObject();
        ret.put("devices", list);
        call.resolve(ret);
    }

    private static boolean hasBuiltin(JSArray list) {
        for (int i = 0; i < list.length(); i++) {
            if (list.optJSONObject(i) != null && list.optJSONObject(i).optInt("type") == AudioDeviceInfo.TYPE_BUILTIN_MIC) return true;
        }
        return false;
    }

    @PluginMethod
    public void start(PluginCall call) {
        if (getPermissionState("microphone") != PermissionState.GRANTED) {
            requestPermissionForAlias("microphone", call, "micPermission");
            return;
        }
        doStart(call);
    }

    @PermissionCallback
    private void micPermission(PluginCall call) {
        if (getPermissionState("microphone") == PermissionState.GRANTED) doStart(call);
        else call.reject("Permissão de microfone negada", "NotAllowedError");
    }

    private void doStart(PluginCall call) {
        int id = 0;
        try {
            String s = call.getString("deviceId", "");
            if (s != null && !s.isEmpty()) id = Integer.parseInt(s);
        } catch (NumberFormatException ignored) {
        }
        final int devId = id;
        // Abrir o áudio pode bloquear alguns ms: fora da thread principal.
        new Thread(() -> {
            try {
                engine.start(devId);
                JSObject ret = new JSObject();
                ret.put("sampleRate", engine.sampleRate);
                ret.put("channels", engine.channels);
                ret.put("label", engine.label);
                ret.put("source", engine.source);
                ret.put("deviceId", String.valueOf(engine.deviceId));
                ret.put("inputLatency", engine.inputLatencyS);
                ret.put("outputLatency", engine.outputLatencyS);
                ret.put("fftSize", NativeAudioEngine.FFT_SIZE);
                call.resolve(ret);
            } catch (Exception e) {
                String code = e.getMessage() != null && e.getMessage().endsWith("Error") ? e.getMessage() : "NotReadableError";
                call.reject("Falha ao abrir a entrada de áudio", code, e);
            }
        }).start();
    }

    @PluginMethod
    public void setParams(PluginCall call) {
        NativeAudioEngine.Params p = engine.getParams().copy();
        JSObject d = call.getData();
        if (d.has("chLeft")) p.chLeft = (float) d.optDouble("chLeft");
        if (d.has("chRight")) p.chRight = (float) d.optDouble("chRight");
        if (d.has("inputGain")) p.inputGain = (float) d.optDouble("inputGain");
        if (d.has("master")) p.master = (float) d.optDouble("master");
        if (d.has("monitor")) p.monitor = (float) d.optDouble("monitor");
        if (d.has("notch")) p.notch = d.optBoolean("notch");
        if (d.has("boost")) p.boost = d.optBoolean("boost");
        if (d.has("hpHz")) p.hpHz = d.optDouble("hpHz");
        if (d.has("lpHz")) p.lpHz = d.optDouble("lpHz");
        if (d.has("eqBass")) p.eqBass = d.optDouble("eqBass");
        if (d.has("eqMid")) p.eqMid = d.optDouble("eqMid");
        if (d.has("eqTreble")) p.eqTreble = d.optDouble("eqTreble");
        engine.setParams(p);
        call.resolve();
    }

    @PluginMethod
    public void startRecording(PluginCall call) {
        engine.startRecording();
        call.resolve();
    }

    @PluginMethod
    public void stopRecording(PluginCall call) {
        byte[] wav = engine.stopRecording();
        JSObject ret = new JSObject();
        if (wav != null) {
            ret.put("base64", Base64.encodeToString(wav, Base64.NO_WRAP));
            ret.put("mime", "audio/wav");
        }
        call.resolve(ret);
    }

    @PluginMethod
    public void stop(PluginCall call) {
        engine.stop();
        call.resolve();
    }

    /** Salva em Downloads/Geofone (a WebView não baixa blobs sozinha). */
    @PluginMethod
    public void saveToDownloads(PluginCall call) {
        String name = call.getString("filename", "geofone.bin");
        // Sem parâmetros (";charset=..."): senão o MediaStore não reconhece o tipo e estraga a extensão ao renomear.
        String mime = call.getString("mime", "application/octet-stream").split(";")[0].trim();
        byte[] data = Base64.decode(call.getString("base64", ""), Base64.DEFAULT);
        try {
            String where;
            if (Build.VERSION.SDK_INT >= 29) {
                ContentValues v = new ContentValues();
                v.put(MediaStore.Downloads.DISPLAY_NAME, name);
                v.put(MediaStore.Downloads.MIME_TYPE, mime);
                v.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/Geofone");
                Uri uri = getContext().getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
                if (uri == null) throw new IllegalStateException("MediaStore recusou o arquivo");
                try (OutputStream os = getContext().getContentResolver().openOutputStream(uri)) {
                    os.write(data);
                }
                where = "Downloads/Geofone/" + name;
            } else {
                File dir = new File(getContext().getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS), "Geofone");
                dir.mkdirs();
                File f = new File(dir, name);
                try (FileOutputStream os = new FileOutputStream(f)) {
                    os.write(data);
                }
                where = f.getAbsolutePath();
            }
            JSObject ret = new JSObject();
            ret.put("path", where);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Não foi possível salvar o arquivo", e);
        }
    }

    private static String b64(float[] a) {
        ByteBuffer bb = ByteBuffer.allocate(a.length * 4).order(ByteOrder.LITTLE_ENDIAN);
        bb.asFloatBuffer().put(a);
        return Base64.encodeToString(bb.array(), Base64.NO_WRAP);
    }

    @Override
    public void onFrame(NativeAudioEngine.Frame f) {
        JSObject o = new JSObject();
        o.put("rawSpec", b64(f.rawSpec));
        o.put("filtSpec", b64(f.filtSpec));
        o.put("rawTime", b64(f.rawTime));
        o.put("filtTime", b64(f.filtTime));
        o.put("rawPeak", f.rawPeak);
        o.put("sourcePeak", f.sourcePeak);
        o.put("filtDb", f.filtDb);
        o.put("limiterDb", f.limiterDb);
        o.put("ch0", f.chDb[0]);
        o.put("ch1", f.chDb[1]);
        o.put("speakerMuted", f.speakerMuted);
        notifyListeners("frame", o);
    }

    @Override
    public void onError(String message) {
        notifyListeners("trackEnded", new JSObject());
    }
}
