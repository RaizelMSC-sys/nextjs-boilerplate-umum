# Keep JS interface methods intact if shrinking is enabled later
-keepclassmembers class com.raizel.music.MainActivity$RaizelNativeBridge {
    @android.webkit.JavascriptInterface <methods>;
}
