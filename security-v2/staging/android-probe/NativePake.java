package life.security.stage;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.Base64;

// Exercises the release JNI symbol names on Android with generated fictional credentials.
public final class NativePake {
    private static native String start(byte[] authentication);
    private static native String finish(byte[] authentication, String state, String response);

    public static void main(String[] args) throws Exception {
        System.load(args[0]);
        try (var input = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.US_ASCII))) {
            byte[] authentication = Base64.getUrlDecoder().decode(input.readLine());
            String[] started = start(authentication).split("\n", 2);
            System.out.println(started[0]);
            System.out.flush();
            try {
                System.out.println(finish(authentication, started[1], input.readLine()));
            } finally {
                java.util.Arrays.fill(authentication, (byte) 0);
            }
        }
    }
}
