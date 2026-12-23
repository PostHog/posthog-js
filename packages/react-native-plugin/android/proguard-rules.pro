# The plugin reads this React Native field by name to keep a client builder the app set.
-keepclassmembers class com.facebook.react.modules.network.NetworkingModule {
    com.facebook.react.modules.network.CustomClientBuilder customClientBuilder;
}
