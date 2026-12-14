# Keep @JavascriptInterface bridge class & methods for MainActivity's origin-checked TV host bridge
-keepattributes *Annotation*
-keep public class com.chb1991.homelabportal.tv.MainActivity$PortalHostBridge {
    @android.webkit.JavascriptInterface <methods>;
}
