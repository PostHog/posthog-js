# The plugin reads these React Native fields by name to keep a client builder or factory the app set.
-keepclassmembers class com.facebook.react.modules.network.OkHttpClientProvider {
    com.facebook.react.modules.network.OkHttpClientFactory factory;
    com.facebook.react.modules.network.OkHttpClientFactory sFactory;
}
-keepclassmembers class com.facebook.react.modules.network.NetworkingModule {
    com.facebook.react.modules.network.CustomClientBuilder customClientBuilder;
}
