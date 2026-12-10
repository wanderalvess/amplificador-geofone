package br.com.inovar.geofone;

import android.media.AudioManager;
import android.os.Bundle;
import android.view.WindowManager;

import com.getcapacitor.BridgeActivity;

import br.com.inovar.geofone.audio.NativeAudioPlugin;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(NativeAudioPlugin.class);
        super.onCreate(savedInstanceState);
        // Em campo a tela não pode apagar no meio da escuta.
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        // Botões de volume controlam o áudio de mídia (fone), não a campainha.
        setVolumeControlStream(AudioManager.STREAM_MUSIC);
        // A WebView aplica o "Tamanho da fonte" do Android ao texto e estoura o layout
        // em aparelhos com fonte grande. O app já tem tamanhos pensados para campo.
        if (getBridge() != null && getBridge().getWebView() != null) {
            getBridge().getWebView().getSettings().setTextZoom(100);
        }
    }
}
