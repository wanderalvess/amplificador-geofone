package br.com.inovar.geofone.audio;

import android.content.Context;
import android.media.AudioAttributes;
import android.media.AudioDeviceInfo;
import android.media.AudioFormat;
import android.media.AudioManager;
import android.media.AudioRecord;
import android.media.AudioTrack;
import android.media.MediaRecorder;
import android.os.Build;
import android.os.Process;

import java.io.ByteArrayOutputStream;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;

/**
 * Cadeia de áudio nativa (equivalente ao grafo de src/audioEngine.js):
 * entrada (USB/P2/mic, sem processamento do sistema) -> ganhos L/R -> ganho de entrada -> [bruto]
 * -> notch 50/60 -> HP x4 -> LP x4 -> [filtrado, gravação] -> EQ -> realce -> volume -> limitador -> soft clip -> fone.
 */
public final class NativeAudioEngine {

    public interface Listener {
        void onFrame(Frame frame);
        void onError(String message);
    }

    /** Parâmetros imutáveis; a UI troca a referência e a thread de áudio recalcula os filtros. */
    public static final class Params {
        public float chLeft = 1, chRight = 0, inputGain = 1, master = 0.316f, monitor = 1;
        public boolean notch = true, boost = false;
        public double hpHz = 10, lpHz = 24000, eqBass, eqMid, eqTreble;

        public Params copy() {
            Params p = new Params();
            p.chLeft = chLeft; p.chRight = chRight; p.inputGain = inputGain; p.master = master; p.monitor = monitor;
            p.notch = notch; p.boost = boost; p.hpHz = hpHz; p.lpHz = lpHz;
            p.eqBass = eqBass; p.eqMid = eqMid; p.eqTreble = eqTreble;
            return p;
        }
    }

    public static final class Frame {
        public float[] rawSpec, filtSpec, rawTime, filtTime;
        public float rawPeak, sourcePeak, filtDb, limiterDb;
        public float[] chDb = new float[2];
        public boolean speakerMuted;
    }

    public static final int FFT_SIZE = 8192;
    public static final int TIME_SIZE = 2048;
    private static final double[] BUTTER8_Q = {0.5098, 0.6013, 0.9, 2.5629};

    private final Context context;
    private final Listener listener;
    private volatile Params params = new Params();
    private volatile boolean running;
    private volatile boolean recording;
    private final ByteArrayOutputStream recBuffer = new ByteArrayOutputStream();

    private AudioRecord record;
    private AudioTrack track;
    private Thread audioThread, analysisThread;

    public int sampleRate = 48000, channels = 1, deviceId;
    public String label = "", source = "";
    public double inputLatencyS, outputLatencyS;

    // Buffers circulares compartilhados com a análise (protegidos por ringLock).
    private final Object ringLock = new Object();
    private final float[] rawRing = new float[FFT_SIZE], filtRing = new float[FFT_SIZE];
    private final float[] chRing0 = new float[TIME_SIZE], chRing1 = new float[TIME_SIZE];
    private int rawPos, chPos;
    private volatile double limiterDb;
    /** Saída no alto-falante do aparelho: o retorno fica mudo para não microfonar (sonda capta o próprio som). */
    private volatile boolean speakerOut;

    private void updateRoute() {
        AudioTrack t = track;
        if (t == null || Build.VERSION.SDK_INT < 24) return;
        AudioDeviceInfo d = t.getRoutedDevice();
        speakerOut = d == null || d.getType() == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER
                || d.getType() == AudioDeviceInfo.TYPE_BUILTIN_EARPIECE
                || (Build.VERSION.SDK_INT >= 30 && d.getType() == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER_SAFE);
    }

    public NativeAudioEngine(Context context, Listener listener) {
        this.context = context;
        this.listener = listener;
    }

    public Params getParams() {
        return params;
    }

    public void setParams(Params p) {
        params = p;
    }

    public boolean isRunning() {
        return running;
    }

    private static int pickRate(AudioManager am, AudioDeviceInfo dev) {
        int rate = 48000;
        try {
            String s = am.getProperty(AudioManager.PROPERTY_OUTPUT_SAMPLE_RATE);
            if (s != null) rate = Integer.parseInt(s);
        } catch (Exception ignored) {
        }
        if (dev != null) {
            int[] rates = dev.getSampleRates();
            if (rates != null && rates.length > 0) {
                boolean ok = false;
                for (int r : rates) if (r == rate) ok = true;
                if (!ok) {
                    for (int r : rates) if (r == 48000) { rate = 48000; ok = true; }
                    if (!ok) rate = rates[rates.length - 1];
                }
            }
        }
        return rate;
    }

    private AudioRecord buildRecord(int src, int rate, int chMask) {
        try {
            int min = AudioRecord.getMinBufferSize(rate, chMask, AudioFormat.ENCODING_PCM_FLOAT);
            if (min <= 0) return null;
            AudioRecord r = new AudioRecord.Builder()
                    .setAudioSource(src)
                    .setAudioFormat(new AudioFormat.Builder()
                            .setEncoding(AudioFormat.ENCODING_PCM_FLOAT)
                            .setSampleRate(rate)
                            .setChannelMask(chMask)
                            .build())
                    .setBufferSizeInBytes(Math.max(min * 2, 8192))
                    .build();
            if (r.getState() != AudioRecord.STATE_INITIALIZED) {
                r.release();
                return null;
            }
            return r;
        } catch (Exception e) {
            return null;
        }
    }

    /** @param wantedDeviceId id do AudioDeviceInfo ou 0 para o padrão do sistema. */
    public synchronized void start(int wantedDeviceId) throws Exception {
        stop();
        AudioManager am = (AudioManager) context.getSystemService(Context.AUDIO_SERVICE);
        AudioDeviceInfo dev = null;
        if (wantedDeviceId != 0) {
            for (AudioDeviceInfo d : am.getDevices(AudioManager.GET_DEVICES_INPUTS)) {
                if (d.getId() == wantedDeviceId) dev = d;
            }
            if (dev == null) throw new IllegalStateException("NotFoundError");
        }
        deviceId = wantedDeviceId;
        sampleRate = pickRate(am, dev);

        // UNPROCESSED desliga AGC/supressão de ruído/eco do aparelho: o ruído de vazamento é ruído largo e estacionário.
        boolean unprocessed = "true".equals(am.getProperty(AudioManager.PROPERTY_SUPPORT_AUDIO_SOURCE_UNPROCESSED));
        int[] sources = unprocessed
                ? new int[]{MediaRecorder.AudioSource.UNPROCESSED, MediaRecorder.AudioSource.VOICE_RECOGNITION, MediaRecorder.AudioSource.MIC}
                : new int[]{MediaRecorder.AudioSource.VOICE_RECOGNITION, MediaRecorder.AudioSource.MIC};
        AudioRecord r = null;
        for (int src : sources) {
            r = buildRecord(src, sampleRate, AudioFormat.CHANNEL_IN_STEREO);
            if (r == null) r = buildRecord(src, sampleRate, AudioFormat.CHANNEL_IN_MONO);
            if (r != null) {
                source = src == MediaRecorder.AudioSource.UNPROCESSED ? "unprocessed"
                        : src == MediaRecorder.AudioSource.VOICE_RECOGNITION ? "voice_recognition" : "mic";
                break;
            }
        }
        if (r == null) throw new IllegalStateException("NotReadableError");
        if (dev != null) r.setPreferredDevice(dev);
        channels = r.getChannelCount();
        record = r;

        int outMin = AudioTrack.getMinBufferSize(sampleRate, AudioFormat.CHANNEL_OUT_STEREO, AudioFormat.ENCODING_PCM_FLOAT);
        AudioTrack.Builder tb = new AudioTrack.Builder()
                .setAudioAttributes(new AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_MEDIA)
                        .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
                        .build())
                .setAudioFormat(new AudioFormat.Builder()
                        .setEncoding(AudioFormat.ENCODING_PCM_FLOAT)
                        .setSampleRate(sampleRate)
                        .setChannelMask(AudioFormat.CHANNEL_OUT_STEREO)
                        .build())
                .setTransferMode(AudioTrack.MODE_STREAM)
                .setBufferSizeInBytes(outMin);
        if (Build.VERSION.SDK_INT >= 26) tb.setPerformanceMode(AudioTrack.PERFORMANCE_MODE_LOW_LATENCY);
        track = tb.build();

        int burst = 256;
        try {
            String s = am.getProperty(AudioManager.PROPERTY_OUTPUT_FRAMES_PER_BUFFER);
            if (s != null) burst = Math.max(64, Math.min(1024, Integer.parseInt(s)));
        } catch (Exception ignored) {
        }
        final int block = burst;
        // Buffer de saída curto (2 bursts) = retorno quase sem atraso; se o aparelho não aceitar, fica o mínimo dele.
        if (Build.VERSION.SDK_INT >= 24) track.setBufferSizeInFrames(block * 2);
        outputLatencyS = (double) (Build.VERSION.SDK_INT >= 24 ? track.getBufferSizeInFrames() : outMin / 8) / sampleRate;
        inputLatencyS = (double) block / sampleRate;

        record.startRecording();
        if (record.getRecordingState() != AudioRecord.RECORDSTATE_RECORDING) {
            record.release();
            record = null;
            track.release();
            track = null;
            throw new IllegalStateException("NotReadableError");
        }
        track.play();
        if (Build.VERSION.SDK_INT >= 24) {
            track.addOnRoutingChangedListener((android.media.AudioRouting routing) -> updateRoute(), null);
        }
        updateRoute();

        AudioDeviceInfo routed = Build.VERSION.SDK_INT >= 24 ? record.getRoutedDevice() : null;
        AudioDeviceInfo shown = dev != null ? dev : routed;
        label = shown != null ? describe(shown) : "Microfone do aparelho";
        if (dev == null && routed != null) deviceId = routed.getId();

        running = true;
        audioThread = new Thread(() -> audioLoop(block), "geofone-audio");
        audioThread.setPriority(Thread.MAX_PRIORITY);
        audioThread.start();
        analysisThread = new Thread(this::analysisLoop, "geofone-analysis");
        analysisThread.start();
    }

    public static String describe(AudioDeviceInfo d) {
        String name = String.valueOf(d.getProductName());
        String kind;
        switch (d.getType()) {
            case AudioDeviceInfo.TYPE_USB_DEVICE:
            case AudioDeviceInfo.TYPE_USB_HEADSET:
            case AudioDeviceInfo.TYPE_USB_ACCESSORY:
                kind = "USB";
                break;
            case AudioDeviceInfo.TYPE_WIRED_HEADSET:
                kind = "P2";
                break;
            case AudioDeviceInfo.TYPE_BUILTIN_MIC:
                kind = "Microfone interno";
                break;
            case AudioDeviceInfo.TYPE_BLUETOOTH_SCO:
                kind = "Bluetooth";
                break;
            default:
                kind = "Entrada";
        }
        return kind + " – " + name;
    }

    private void audioLoop(int block) {
        Process.setThreadPriority(Process.THREAD_PRIORITY_URGENT_AUDIO);
        final int ch = channels;
        final float[] in = new float[block * ch];
        final float[] out = new float[block * 2];
        final float[] rawBlock = new float[block], filtBlock = new float[block];
        final float[] c0Block = new float[block], c1Block = new float[block];
        final double sr = sampleRate;

        Dsp.Biquad notch60 = new Dsp.Biquad(), notch50 = new Dsp.Biquad();
        notch60.notch(60, 12, sr);
        notch50.notch(50, 12, sr);
        Dsp.Biquad[] hp = new Dsp.Biquad[4], lp = new Dsp.Biquad[4];
        for (int i = 0; i < 4; i++) { hp[i] = new Dsp.Biquad(); lp[i] = new Dsp.Biquad(); }
        Dsp.Biquad bass = new Dsp.Biquad(), mid = new Dsp.Biquad(), treble = new Dsp.Biquad();
        Dsp.Compressor booster = new Dsp.Compressor(), limiter = new Dsp.Compressor();
        limiter.configure(-12, 20, 0, 0.001, 0.15, sr);

        // Suavização dos ganhos (~15 ms), como o setTargetAtTime do Web Audio.
        final float k = (float) Math.exp(-1.0 / (0.015 * sr));
        Params p0 = params;
        float gL = p0.chLeft, gR = p0.chRight, gIn = p0.inputGain, gMaster = p0.master, gMon = p0.monitor;
        float gNotch = p0.notch ? 1 : 0;
        Params applied = null;

        // Pré-carrega a saída para não começar com underrun.
        track.write(new float[block * 2], 0, block * 2, AudioTrack.WRITE_NON_BLOCKING);

        while (running) {
            int n = record.read(in, 0, in.length, AudioRecord.READ_BLOCKING);
            if (n <= 0) {
                if (n < 0 && running) {
                    running = false;
                    listener.onError("NotReadableError");
                }
                break;
            }
            int frames = n / ch;
            Params p = params;
            if (p != applied) {
                double nyq = sr / 2;
                for (int i = 0; i < 4; i++) {
                    hp[i].highpass(p.hpHz, BUTTER8_Q[i], sr);
                    lp[i].lowpass(p.lpHz, BUTTER8_Q[i], sr);
                    // Corte acima de ~0,9×Nyquist = sem passa-baixa (o RBJ degenera perto de Nyquist).
                    lp[i].bypass = p.lpHz >= nyq * 0.9;
                }
                bass.shelf(false, 250, p.eqBass, sr);
                mid.peaking(1000, 0.8, p.eqMid, sr);
                treble.shelf(true, 3000, p.eqTreble, sr);
                if (p.boost) booster.configure(-50, 6, 12, 0.005, 0.3, sr);
                else booster.configure(0, 1, 12, 0.005, 0.3, sr);
                applied = p;
            }
            float tL = p.chLeft, tR = p.chRight, tIn = p.inputGain, tMaster = p.master, tMon = speakerOut ? 0 : p.monitor;
            float tNotch = p.notch ? 1 : 0;

            for (int i = 0; i < frames; i++) {
                float l = in[i * ch];
                float r = ch > 1 ? in[i * ch + 1] : 0f;
                gL = tL + k * (gL - tL);
                gR = tR + k * (gR - tR);
                gIn = tIn + k * (gIn - tIn);
                gMaster = tMaster + k * (gMaster - tMaster);
                gMon = tMon + k * (gMon - tMon);
                gNotch = tNotch + k * (gNotch - tNotch);

                float x = (l * gL + r * gR) * gIn;
                float notched = notch50.process(notch60.process(x));
                float y = gNotch * notched + (1 - gNotch) * x;
                for (int j = 0; j < 4; j++) y = hp[j].process(y);
                for (int j = 0; j < 4; j++) y = lp[j].process(y);

                c0Block[i] = l;
                c1Block[i] = r;
                rawBlock[i] = x;
                filtBlock[i] = y;

                float z = treble.process(mid.process(bass.process(y)));
                z = booster.process(z) * gMaster;
                z = limiter.process(z);
                z = (float) (0.5 * Math.tanh(z / 0.5)) * gMon;
                out[i * 2] = z;
                out[i * 2 + 1] = z;
            }
            limiterDb = limiter.reductionDb();

            synchronized (ringLock) {
                for (int i = 0; i < frames; i++) {
                    rawRing[rawPos] = rawBlock[i];
                    filtRing[rawPos] = filtBlock[i];
                    rawPos = (rawPos + 1) & (FFT_SIZE - 1);
                    chRing0[chPos] = c0Block[i];
                    chRing1[chPos] = c1Block[i];
                    chPos = (chPos + 1) & (TIME_SIZE - 1);
                }
            }
            if (recording) {
                synchronized (recBuffer) {
                    for (int i = 0; i < frames; i++) {
                        int s = Math.round(Math.max(-1f, Math.min(1f, filtBlock[i])) * 32767f);
                        recBuffer.write(s & 0xff);
                        recBuffer.write((s >> 8) & 0xff);
                    }
                }
            }
            track.write(out, 0, frames * 2, AudioTrack.WRITE_BLOCKING);
        }
    }

    private void analysisLoop() {
        Dsp.Spectrum rawSpec = new Dsp.Spectrum(FFT_SIZE, 0.5), filtSpec = new Dsp.Spectrum(FFT_SIZE, 0.5);
        float[] raw = new float[FFT_SIZE], filt = new float[FFT_SIZE], c0 = new float[TIME_SIZE], c1 = new float[TIME_SIZE];
        // Só manda até ~8 kHz (o maior zoom da tela é 6 kHz): reduz o tráfego para a WebView.
        int bins = Math.min(FFT_SIZE / 2, (int) Math.ceil(8000.0 / ((double) sampleRate / FFT_SIZE)) + 1);
        while (running) {
            long t0 = System.nanoTime();
            synchronized (ringLock) {
                int p = rawPos;
                for (int i = 0; i < FFT_SIZE; i++) {
                    int idx = (p + i) & (FFT_SIZE - 1);
                    raw[i] = rawRing[idx];
                    filt[i] = filtRing[idx];
                }
                int q = chPos;
                for (int i = 0; i < TIME_SIZE; i++) {
                    int idx = (q + i) & (TIME_SIZE - 1);
                    c0[i] = chRing0[idx];
                    c1[i] = chRing1[idx];
                }
            }
            Frame f = new Frame();
            f.rawSpec = new float[bins];
            f.filtSpec = new float[bins];
            rawSpec.compute(raw, f.rawSpec, bins);
            filtSpec.compute(filt, f.filtSpec, bins);
            f.rawTime = new float[TIME_SIZE];
            f.filtTime = new float[TIME_SIZE];
            System.arraycopy(raw, FFT_SIZE - TIME_SIZE, f.rawTime, 0, TIME_SIZE);
            System.arraycopy(filt, FFT_SIZE - TIME_SIZE, f.filtTime, 0, TIME_SIZE);
            float peak = 0;
            for (float v : raw) peak = Math.max(peak, Math.abs(v));
            f.rawPeak = peak;
            double sum = 0;
            for (float v : f.filtTime) sum += v * v;
            f.filtDb = (float) Math.max(-150, 20 * Math.log10(Math.sqrt(sum / TIME_SIZE) + 1e-12));
            float src = 0;
            double s0 = 0, s1 = 0;
            for (int i = 0; i < TIME_SIZE; i++) {
                s0 += c0[i] * c0[i];
                s1 += c1[i] * c1[i];
                src = Math.max(src, Math.max(Math.abs(c0[i]), Math.abs(c1[i])));
            }
            f.sourcePeak = src;
            f.chDb[0] = (float) Math.max(-150, 20 * Math.log10(Math.sqrt(s0 / TIME_SIZE) + 1e-12));
            f.chDb[1] = (float) Math.max(-150, 20 * Math.log10(Math.sqrt(s1 / TIME_SIZE) + 1e-12));
            f.limiterDb = (float) limiterDb;
            f.speakerMuted = speakerOut;
            if (running) listener.onFrame(f);

            long sleepMs = 33 - (System.nanoTime() - t0) / 1_000_000;
            if (sleepMs > 0) {
                try {
                    Thread.sleep(sleepMs);
                } catch (InterruptedException e) {
                    return;
                }
            }
        }
    }

    public void startRecording() {
        synchronized (recBuffer) {
            recBuffer.reset();
        }
        recording = true;
    }

    /** Devolve WAV 16-bit mono do sinal filtrado (o mesmo que a versão web grava). */
    public byte[] stopRecording() {
        recording = false;
        byte[] pcm;
        synchronized (recBuffer) {
            pcm = recBuffer.toByteArray();
            recBuffer.reset();
        }
        if (pcm.length == 0) return null;
        ByteBuffer h = ByteBuffer.allocate(44 + pcm.length).order(ByteOrder.LITTLE_ENDIAN);
        h.put("RIFF".getBytes()).putInt(36 + pcm.length).put("WAVE".getBytes());
        h.put("fmt ".getBytes()).putInt(16).putShort((short) 1).putShort((short) 1)
                .putInt(sampleRate).putInt(sampleRate * 2).putShort((short) 2).putShort((short) 16);
        h.put("data".getBytes()).putInt(pcm.length).put(pcm);
        return h.array();
    }

    public synchronized void stop() {
        running = false;
        recording = false;
        if (record != null) {
            try { record.stop(); } catch (Exception ignored) { }
        }
        try {
            if (audioThread != null) audioThread.join(500);
            if (analysisThread != null) {
                analysisThread.interrupt();
                analysisThread.join(500);
            }
        } catch (InterruptedException ignored) {
        }
        audioThread = null;
        analysisThread = null;
        if (record != null) { record.release(); record = null; }
        if (track != null) {
            try { track.stop(); } catch (Exception ignored) { }
            track.release();
            track = null;
        }
    }
}
