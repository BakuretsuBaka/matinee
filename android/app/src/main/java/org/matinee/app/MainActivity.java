package org.matinee.app;

import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(MatineeNativePlugin.class); // native player + downloads (must come before super)
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
    }
}
