package com.tomfinder.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.media.AudioAttributes;
import android.media.AudioFormat;
import android.media.AudioPlaybackCaptureConfiguration;
import android.media.AudioRecord;
import android.media.projection.MediaProjection;
import android.media.projection.MediaProjectionManager;
import android.os.Build;
import android.os.IBinder;
import android.util.Base64;
import androidx.core.app.NotificationCompat;

public class AudioCaptureService extends Service {
    public static final String ACTION_START = "com.tomfinder.app.START_CAPTURE";
    public static final String ACTION_STOP = "com.tomfinder.app.STOP_CAPTURE";
    public static final String EXTRA_RESULT_CODE = "resultCode";
    public static final String EXTRA_DATA = "data";
    private static final String CHANNEL_ID = "tomfinder_capture";
    private static final int NOTIF_ID = 101;
    private static final int SAMPLE_RATE = 22050;
    private static final int CHUNK_SAMPLES = 4096;

    private MediaProjection mediaProjection;
    private AudioRecord audioRecord;
    private volatile boolean capturing = false;
    private Thread captureThread;

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null || ACTION_STOP.equals(intent.getAction())) {
            stopCapture();
            stopSelf();
            return START_NOT_STICKY;
        }

        if (ACTION_START.equals(intent.getAction())) {
            createNotificationChannel();
            Notification notification = new NotificationCompat.Builder(this, CHANNEL_ID)
                .setContentTitle("TomFinder ouvindo áudio do celular")
                .setContentText("Toque sua música no YouTube ou outro app...")
                .setSmallIcon(android.R.drawable.ic_btn_speak_now)
                .setOngoing(true)
                .build();

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(NOTIF_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION);
            } else {
                startForeground(NOTIF_ID, notification);
            }

            int resultCode = intent.getIntExtra(EXTRA_RESULT_CODE, 0);
            Intent data = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                ? intent.getParcelableExtra(EXTRA_DATA, Intent.class)
                : intent.getParcelableExtra(EXTRA_DATA);

            if (data != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startCapture(resultCode, data);
            } else {
                InternalAudioPlugin.emitError("Permissão de captura não recebida.");
                stopSelf();
            }
        }
        return START_NOT_STICKY;
    }

    private void startCapture(int resultCode, Intent data) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return;
        stopCapture();

        MediaProjectionManager mpm = (MediaProjectionManager) getSystemService(Context.MEDIA_PROJECTION_SERVICE);
        mediaProjection = mpm.getMediaProjection(resultCode, data);
        if (mediaProjection == null) {
            InternalAudioPlugin.emitError("Não foi possível iniciar MediaProjection.");
            stopSelf();
            return;
        }

        AudioPlaybackCaptureConfiguration config = new AudioPlaybackCaptureConfiguration.Builder(mediaProjection)
            .addMatchingUsage(AudioAttributes.USAGE_MEDIA)
            .addMatchingUsage(AudioAttributes.USAGE_GAME)
            .addMatchingUsage(AudioAttributes.USAGE_UNKNOWN)
            .build();

        AudioFormat format = new AudioFormat.Builder()
            .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
            .setSampleRate(SAMPLE_RATE)
            .setChannelMask(AudioFormat.CHANNEL_IN_MONO)
            .build();

        int minBuf = AudioRecord.getMinBufferSize(SAMPLE_RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT);
        int bufSize = Math.max(minBuf, CHUNK_SAMPLES * 4);

        try {
            audioRecord = new AudioRecord.Builder()
                .setAudioFormat(format)
                .setBufferSizeInBytes(bufSize)
                .setAudioPlaybackCaptureConfig(config)
                .build();
        } catch (SecurityException e) {
            InternalAudioPlugin.emitError("Permissão de áudio negada: " + e.getMessage());
            stopSelf();
            return;
        }

        if (audioRecord.getState() != AudioRecord.STATE_INITIALIZED) {
            InternalAudioPlugin.emitError("Falha ao inicializar captura interna de áudio.");
            stopSelf();
            return;
        }

        capturing = true;
        audioRecord.startRecording();

        captureThread = new Thread(() -> {
            byte[] byteBuf = new byte[CHUNK_SAMPLES * 2];
            while (capturing && audioRecord != null) {
                int offset = 0;
                while (offset < byteBuf.length && capturing) {
                    int read = audioRecord.read(byteBuf, offset, byteBuf.length - offset);
                    if (read <= 0) break;
                    offset += read;
                }
                if (offset == byteBuf.length && capturing) {
                    String b64 = Base64.encodeToString(byteBuf, Base64.NO_WRAP);
                    InternalAudioPlugin.emitAudioChunk(b64, SAMPLE_RATE);
                }
            }
        }, "TomFinderAudioCapture");
        captureThread.start();
    }

    private void stopCapture() {
        capturing = false;
        if (captureThread != null) {
            captureThread.interrupt();
            captureThread = null;
        }
        if (audioRecord != null) {
            try { audioRecord.stop(); } catch (Exception ignored) {}
            try { audioRecord.release(); } catch (Exception ignored) {}
            audioRecord = null;
        }
        if (mediaProjection != null) {
            try { mediaProjection.stop(); } catch (Exception ignored) {}
            mediaProjection = null;
        }
    }

    private void createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel ch = new NotificationChannel(
                CHANNEL_ID,
                "Captura de Áudio Interno",
                NotificationManager.IMPORTANCE_LOW
            );
            NotificationManager nm = getSystemService(NotificationManager.class);
            if (nm != null) nm.createNotificationChannel(ch);
        }
    }

    @Override
    public void onDestroy() {
        stopCapture();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
