package com.parcelprint.remote;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(android.os.Bundle savedInstanceState) {
        registerPlugin(StoragePermissionPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
