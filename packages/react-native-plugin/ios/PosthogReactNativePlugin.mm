#import <React/RCTBridgeModule.h>
#import <React/RCTEventEmitter.h>

@interface RCT_EXTERN_MODULE(PosthogReactNativePlugin, RCTEventEmitter)

RCT_EXTERN_METHOD(setup:(NSString)sessionId
                 sdkOptions:(NSDictionary)sdkOptions
                 pluginConfig:(NSDictionary)pluginConfig
                 resolve:(RCTPromiseResolveBlock)resolve
                 reject:(RCTPromiseRejectBlock)reject)

RCT_EXTERN_METHOD(startSession:(NSString)sessionId
                 resolve:(RCTPromiseResolveBlock)resolve
                 reject:(RCTPromiseRejectBlock)reject)

RCT_EXTERN_METHOD(isEnabled:(RCTPromiseResolveBlock)resolve
                 reject:(RCTPromiseRejectBlock)reject)

RCT_EXTERN_METHOD(getSessionReplayDebugProperties:(RCTPromiseResolveBlock)resolve
                 reject:(RCTPromiseRejectBlock)reject)

RCT_EXTERN_METHOD(setSessionReplayMinimumDuration:(NSDictionary)options
                 resolve:(RCTPromiseResolveBlock)resolve
                 reject:(RCTPromiseRejectBlock)reject)

RCT_EXTERN_METHOD(captureNetworkEvent:(NSDictionary)request
                 timestampMs:(double)timestampMs
                 stateMeta:(NSDictionary)stateMeta
                 resolve:(RCTPromiseResolveBlock)resolve
                 reject:(RCTPromiseRejectBlock)reject)

RCT_EXTERN_METHOD(getSessionReplayNetworkState:(RCTPromiseResolveBlock)resolve
                 reject:(RCTPromiseRejectBlock)reject)

RCT_EXTERN_METHOD(turnOffNetworkRecording:(NSString)projectToken
                 host:(NSString)host
                 resolve:(RCTPromiseResolveBlock)resolve
                 reject:(RCTPromiseRejectBlock)reject)

RCT_EXTERN_METHOD(endSession:(RCTPromiseResolveBlock)resolve
                 reject:(RCTPromiseRejectBlock)reject)

RCT_EXTERN_METHOD(identify:(NSString)distinctId
                  anonymousId:(NSString)anonymousId
                  resolve:(RCTPromiseResolveBlock)resolve
                  reject:(RCTPromiseRejectBlock)reject)

RCT_EXTERN_METHOD(startRecording:(BOOL)resumeCurrent
                 resolve:(RCTPromiseResolveBlock)resolve
                 reject:(RCTPromiseRejectBlock)reject)

RCT_EXTERN_METHOD(stopRecording:(RCTPromiseResolveBlock)resolve
                 reject:(RCTPromiseRejectBlock)reject)

RCT_EXTERN_METHOD(addExceptionStep:(NSString)message
                 properties:(NSDictionary)properties
                 resolve:(RCTPromiseResolveBlock)resolve
                 reject:(RCTPromiseRejectBlock)reject)

RCT_EXTERN_METHOD(captureFatalException:(NSString)distinctId
                  timestamp:(NSString)timestamp
                  properties:(NSDictionary)properties
                  resolve:(RCTPromiseResolveBlock)resolve
                  reject:(RCTPromiseRejectBlock)reject)

RCT_EXTERN_METHOD(markFatalExceptionHandled:(NSString)message
                  resolve:(RCTPromiseResolveBlock)resolve
                  reject:(RCTPromiseRejectBlock)reject)

RCT_EXTERN_METHOD(setAppLanguage:(NSString)language
                  resolve:(RCTPromiseResolveBlock)resolve
                  reject:(RCTPromiseRejectBlock)reject)

RCT_EXTERN_METHOD(gzip:(NSString)payload
                  resolve:(RCTPromiseResolveBlock)resolve
                  reject:(RCTPromiseRejectBlock)reject)

RCT_EXTERN_METHOD(reset:(NSString)distinctId
                 anonymousId:(NSString)anonymousId
                 resolve:(RCTPromiseResolveBlock)resolve
                 reject:(RCTPromiseRejectBlock)reject)

RCT_EXTERN_METHOD(registerPushNotificationToken:(NSString)deviceToken
                 appId:(NSString)appId
                 resolve:(RCTPromiseResolveBlock)resolve
                 reject:(RCTPromiseRejectBlock)reject)

RCT_EXTERN_METHOD(unregisterPushNotificationToken:(RCTPromiseResolveBlock)resolve
                 reject:(RCTPromiseRejectBlock)reject)

RCT_EXTERN_METHOD(setOptOut:(BOOL)optOut
                 resolve:(RCTPromiseResolveBlock)resolve
                 reject:(RCTPromiseRejectBlock)reject)

RCT_EXTERN_METHOD(capturePushNotificationOpened:(NSDictionary)properties
                 resolve:(RCTPromiseResolveBlock)resolve
                 reject:(RCTPromiseRejectBlock)reject)

RCT_EXTERN_METHOD(isNativeSetUp:(NSString)projectToken
                  host:(NSString)host
                  resolve:(RCTPromiseResolveBlock)resolve
                  reject:(RCTPromiseRejectBlock)reject)

RCT_EXTERN_METHOD(providePushIdentityToken:(NSString)requestId
                 token:(NSString)token
                 resolve:(RCTPromiseResolveBlock)resolve
                 reject:(RCTPromiseRejectBlock)reject)

+ (BOOL)requiresMainQueueSetup
{
  return NO;
}

@end

#ifdef RCT_NEW_ARCH_ENABLED
#import <PosthogReactNativePluginSpec/PosthogReactNativePluginSpec.h>

// The New Architecture loads this module as a TurboModule. The Swift class implements the spec's
// methods under the selectors the RCT_EXTERN_METHODs above export to the old architecture.
@interface PosthogReactNativePlugin (TurboModule) <NativePosthogReactNativePluginSpec>
@end

#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wprotocol"
@implementation PosthogReactNativePlugin (TurboModule)

- (std::shared_ptr<facebook::react::TurboModule>)getTurboModule:
    (const facebook::react::ObjCTurboModule::InitParams &)params
{
  return std::make_shared<facebook::react::NativePosthogReactNativePluginSpecJSI>(params);
}

@end
#pragma clang diagnostic pop
#endif

#if TARGET_OS_IOS
#import <UIKit/UIKit.h>

// Implemented in PosthogReactNativePlugin.swift.
@interface PosthogReactNativePlugin (LaunchHooks)
+ (void)prewarmPushNotificationOpenCapture;
+ (void)setupEarlyFromInfoPlist;
@end

// A notification tap that cold-launches the app, or an App Intent the system launches it for, runs
// right after launch, long before JS reaches setup(), and native modules are created lazily, so no
// module code runs in time. This runs at image load, like the RCT_EXTERN_MODULE registration above,
// so the host app needs no code. The prewarm goes first, so setup can replay the held tap.
__attribute__((constructor)) static void PosthogReactNativePluginObserveLaunch(void)
{
  [[NSNotificationCenter defaultCenter] addObserverForName:UIApplicationDidFinishLaunchingNotification
                                                    object:nil
                                                     queue:nil
                                                usingBlock:^(__unused NSNotification *notification) {
                                                  [PosthogReactNativePlugin prewarmPushNotificationOpenCapture];
                                                  [PosthogReactNativePlugin setupEarlyFromInfoPlist];
                                                }];
}
#endif
