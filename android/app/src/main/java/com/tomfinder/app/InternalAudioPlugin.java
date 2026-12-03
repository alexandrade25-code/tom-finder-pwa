package com.tomfinder.app;

import android.Manifest;
import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.media.projection.MediaProjectionManager;
import android.os.Build;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

@CapacitorPlugin(
    name = "InternalAudio",
    permissions = {
        @Permission(strings = { Manifest.permission.RECORD_AUDIO }, alias = "audio")
    }
)
public class InternalAudioPlugin extends Plugin {
    private static InternalAudioPlugin instance;

    @Override
    public void load() {
        instance = this;
    }

    @PluginMethod
    public void startCapture(PluginCall call) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
            call.reject("Captura interna requer Android 10 ou superior.");
            return;
        }
        if (getPermissionState("audio") != PermissionState.GRANTED) {
            requestPermissionForAlias("audio", call, "onAudioPermResult");
            return;
        }
        launchProjectionPrompt(call);
    }

    @PermissionCallback
    private void onAudioPermResult(PluginCall call) {
        if (getPermissionState("audio") == PermissionState.GRANTED) {
            launchProjectionPrompt(call);
        } else {
            call.reject("Permissão de áudio necessária para capturar o som interno.");
        }
    }

    private void launchProjectionPrompt(PluginCall call) {
        MediaProjectionManager mpm = (MediaProjectionManager) getContext().getSystemService(Context.MEDIA_PROJECTION_SERVICE);
        if (mpm == null) {
            call.reject("MediaProjection indisponível neste dispositivo.");
            return;
        }
        startActivityForResult(call, mpm.createScreenCaptureIntent(), "onProjectionResult");
    }

    @ActivityCallback
    private void onProjectionResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null) {
            call.reject("Captura cancelada pelo usuário.");
            return;
        }
        Intent svc = new Intent(getContext(), AudioCaptureService.class);
        svc.setAction(AudioCaptureService.ACTION_START);
        svc.putExtra(AudioCaptureService.EXTRA_RESULT_CODE, result.getResultCode());
        svc.putExtra(AudioCaptureService.EXTRA_DATA, result.getData());
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            getContext().startForegroundService(svc);
        } else {
            getContext().startService(svc);
        }
        call.resolve();
    }

    @PluginMethod
    public void stopCapture(PluginCall call) {
        Intent svc = new Intent(getContext(), AudioCaptureService.class);
        svc.setAction(AudioCaptureService.ACTION_STOP);
        getContext().startService(svc);
        call.resolve();
    }

    public static void emitAudioChunk(String base64Pcm, int sampleRate) {
        if (instance == null) return;
        JSObject ret = new JSObject();
        ret.put("pcmBase64", base64Pcm);
        ret.put("sampleRate", sampleRate);
        instance.notifyListeners("audioChunk", ret);
    }

    public static void emitError(String message) {
        if (instance == null) return;
        JSObject ret = new JSObject();
        ret.put("message", message);
        instance.notifyListeners("captureError", ret);
    }
}
