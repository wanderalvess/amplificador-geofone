package br.com.inovar.geofone.audio;

/** Blocos de DSP usados pelo motor nativo (mesmo comportamento do grafo Web Audio). */
final class Dsp {
    private Dsp() {}

    /** Biquad RBJ (Direct Form I). Coeficientes só mudam na thread de áudio. */
    static final class Biquad {
        double b0 = 1, b1, b2, a1, a2;
        double x1, x2, y1, y2;
        boolean bypass;

        float process(float in) {
            if (bypass) return in;
            double x = in;
            double y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
            x2 = x1; x1 = x; y2 = y1;
            // Evita denormais (CPU dispara em silêncio absoluto).
            y1 = Math.abs(y) < 1e-25 ? 0 : y;
            return (float) y;
        }

        private void set(double nb0, double nb1, double nb2, double na0, double na1, double na2) {
            b0 = nb0 / na0; b1 = nb1 / na0; b2 = nb2 / na0; a1 = na1 / na0; a2 = na2 / na0;
            bypass = false;
        }

        private static double w0(double f, double sr) {
            return 2 * Math.PI * Math.max(1, Math.min(f, sr * 0.499)) / sr;
        }

        void lowpass(double f, double q, double sr) {
            double w = w0(f, sr), c = Math.cos(w), a = Math.sin(w) / (2 * q);
            set((1 - c) / 2, 1 - c, (1 - c) / 2, 1 + a, -2 * c, 1 - a);
        }

        void highpass(double f, double q, double sr) {
            double w = w0(f, sr), c = Math.cos(w), a = Math.sin(w) / (2 * q);
            set((1 + c) / 2, -(1 + c), (1 + c) / 2, 1 + a, -2 * c, 1 - a);
        }

        void notch(double f, double q, double sr) {
            double w = w0(f, sr), c = Math.cos(w), a = Math.sin(w) / (2 * q);
            set(1, -2 * c, 1, 1 + a, -2 * c, 1 - a);
        }

        void peaking(double f, double q, double gainDb, double sr) {
            double A = Math.pow(10, gainDb / 40), w = w0(f, sr), c = Math.cos(w), a = Math.sin(w) / (2 * q);
            set(1 + a * A, -2 * c, 1 - a * A, 1 + a / A, -2 * c, 1 - a / A);
        }

        /** Shelf com S = 1 (igual ao BiquadFilterNode lowshelf/highshelf). */
        void shelf(boolean high, double f, double gainDb, double sr) {
            double A = Math.pow(10, gainDb / 40), w = w0(f, sr), c = Math.cos(w), s = Math.sin(w);
            double alpha = s / 2 * Math.sqrt(2);
            double k = 2 * Math.sqrt(A) * alpha;
            if (!high) {
                set(A * ((A + 1) - (A - 1) * c + k), 2 * A * ((A - 1) - (A + 1) * c), A * ((A + 1) - (A - 1) * c - k),
                        (A + 1) + (A - 1) * c + k, -2 * ((A - 1) + (A + 1) * c), (A + 1) + (A - 1) * c - k);
            } else {
                set(A * ((A + 1) + (A - 1) * c + k), -2 * A * ((A - 1) + (A + 1) * c), A * ((A + 1) + (A - 1) * c - k),
                        (A + 1) - (A - 1) * c + k, 2 * ((A - 1) - (A + 1) * c), (A + 1) - (A - 1) * c - k);
            }
            if (Math.abs(gainDb) < 0.01) bypass = true;
        }
    }

    /** Compressor feed-forward com joelho suave e ganho de compensação automático (como o DynamicsCompressorNode). */
    static final class Compressor {
        private double thr, ratio = 1, knee, attack, release, makeup = 1;
        private double envDb; // redução atual em dB (>= 0)
        boolean active;

        void configure(double thresholdDb, double ratio, double kneeDb, double attackS, double releaseS, double sr) {
            this.thr = thresholdDb;
            this.ratio = ratio;
            this.knee = kneeDb;
            this.attack = Math.exp(-1.0 / (Math.max(attackS, 1e-4) * sr));
            this.release = Math.exp(-1.0 / (Math.max(releaseS, 1e-4) * sr));
            this.active = ratio > 1.0001;
            double r0 = -staticOut(0); // redução para um sinal em 0 dBFS
            this.makeup = active ? Math.pow(10, 0.6 * r0 / 20) : 1;
            if (!active) envDb = 0;
            belowLin = Math.pow(10, (thr - knee / 2) / 20);
        }

        private double belowLin;

        private double staticOut(double x) {
            double d = x - thr;
            if (knee > 0 && 2 * Math.abs(d) <= knee) {
                double t = d + knee / 2;
                return x + (1 / ratio - 1) * t * t / (2 * knee);
            }
            if (2 * d < -knee || d <= 0) return x;
            return thr + d / ratio;
        }

        float process(float in) {
            if (!active) return in;
            // Caminho rápido: sinal abaixo do joelho e sem redução pendente -> só o ganho de compensação.
            double a = Math.abs(in);
            if (envDb < 1e-3 && a < belowLin) {
                envDb = 0;
                return (float) (in * makeup);
            }
            double xDb = 20 * Math.log10(Math.abs(in) + 1e-9);
            double target = xDb - staticOut(xDb);
            double coef = target > envDb ? attack : release;
            envDb = target + coef * (envDb - target);
            return (float) (in * Math.pow(10, -envDb / 20) * makeup);
        }

        double reductionDb() {
            return -envDb;
        }
    }

    /** FFT radix-2 in-place. */
    static void fft(double[] re, double[] im) {
        int n = re.length;
        for (int i = 1, j = 0; i < n; i++) {
            int bit = n >> 1;
            for (; (j & bit) != 0; bit >>= 1) j ^= bit;
            j ^= bit;
            if (i < j) {
                double t = re[i]; re[i] = re[j]; re[j] = t;
                t = im[i]; im[i] = im[j]; im[j] = t;
            }
        }
        for (int len = 2; len <= n; len <<= 1) {
            double ang = -2 * Math.PI / len, wr = Math.cos(ang), wi = Math.sin(ang);
            for (int i = 0; i < n; i += len) {
                double cr = 1, ci = 0;
                for (int k = 0; k < len / 2; k++) {
                    int a = i + k, b = a + len / 2;
                    double vr = re[b] * cr - im[b] * ci, vi = re[b] * ci + im[b] * cr;
                    re[b] = re[a] - vr; im[b] = im[a] - vi;
                    re[a] += vr; im[a] += vi;
                    double ncr = cr * wr - ci * wi;
                    ci = cr * wi + ci * wr;
                    cr = ncr;
                }
            }
        }
    }

    /** Espectro como o AnalyserNode: janela Blackman, suavização no módulo, saída em dB. */
    static final class Spectrum {
        final int size;
        final double[] window, re, im, smooth;
        final double smoothing;

        Spectrum(int size, double smoothing) {
            this.size = size;
            this.smoothing = smoothing;
            window = new double[size];
            for (int i = 0; i < size; i++) {
                double x = (double) i / size;
                window[i] = 0.42 - 0.5 * Math.cos(2 * Math.PI * x) + 0.08 * Math.cos(4 * Math.PI * x);
            }
            re = new double[size];
            im = new double[size];
            smooth = new double[size / 2];
        }

        void compute(float[] samples, float[] outDb, int bins) {
            for (int i = 0; i < size; i++) {
                re[i] = samples[i] * window[i];
                im[i] = 0;
            }
            fft(re, im);
            for (int k = 0; k < size / 2; k++) {
                double mag = Math.hypot(re[k], im[k]) / size;
                smooth[k] = smoothing * smooth[k] + (1 - smoothing) * mag;
                if (k < bins) outDb[k] = (float) Math.max(-200, 20 * Math.log10(smooth[k] + 1e-20));
            }
        }
    }
}
