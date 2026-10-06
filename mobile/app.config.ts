import type { ExpoConfig } from 'expo/config';

/**
 * Darpann CRM – Android + iOS app.
 * Push notifications (Firebase Cloud Messaging) switch on automatically once the Firebase
 * config files from the Firebase console are placed in this folder:
 *   google-services.json      (Android app  com.darpanninvestments.crm)
 *   GoogleService-Info.plist  (iOS app      com.darpanninvestments.crm)
 */
const BUNDLE_ID = 'com.darpanninvestments.crm';
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { existsSync } = require('fs') as { existsSync: (p: string) => boolean };
const androidFirebase = existsSync('./google-services.json');
const iosFirebase = existsSync('./GoogleService-Info.plist');
const pushEnabled = androidFirebase || iosFirebase;

const config: ExpoConfig = {
  name: 'Darpann CRM',
  slug: 'darpann-crm',
  version: '1.0.0',
  orientation: 'portrait',
  icon: './assets/images/app-icon.png',
  scheme: 'darpanncrm',
  userInterfaceStyle: 'light',
  ios: {
    bundleIdentifier: BUNDLE_ID,
    supportsTablet: true,
    ...(iosFirebase ? { googleServicesFile: './GoogleService-Info.plist' } : {}),
    infoPlist: {
      ITSAppUsesNonExemptEncryption: false,
      // phones stay portrait; iPad supports every orientation (also required for iPad multitasking)
      'UISupportedInterfaceOrientations~ipad': [
        'UIInterfaceOrientationPortrait', 'UIInterfaceOrientationPortraitUpsideDown',
        'UIInterfaceOrientationLandscapeLeft', 'UIInterfaceOrientationLandscapeRight',
      ],
      NSCameraUsageDescription: 'Darpann CRM uses the camera for video meetings with your clients.',
      NSMicrophoneUsageDescription: 'Darpann CRM uses the microphone for video meetings with your clients.',
      // 'audio' keeps a video meeting's sound going when the app is briefly in the background
      UIBackgroundModes: ['audio', ...(pushEnabled ? ['remote-notification'] : [])],
    },
    entitlements: pushEnabled ? { 'aps-environment': 'production' } : undefined,
  },
  android: {
    package: BUNDLE_ID,
    adaptiveIcon: {
      backgroundColor: '#0F1B3D',
      foregroundImage: './assets/images/adaptive-foreground.png',
      backgroundImage: './assets/images/adaptive-background.png',
      monochromeImage: './assets/images/adaptive-monochrome.png',
    },
    ...(androidFirebase ? { googleServicesFile: './google-services.json' } : {}),
    permissions: [
      'android.permission.POST_NOTIFICATIONS',
      // Darpann Meet video calls
      'android.permission.CAMERA', 'android.permission.RECORD_AUDIO', 'android.permission.MODIFY_AUDIO_SETTINGS',
      'android.permission.BLUETOOTH_CONNECT', 'android.permission.ACCESS_NETWORK_STATE', 'android.permission.INTERNET',
    ],
    predictiveBackGestureEnabled: false,
  },
  web: { output: 'static', favicon: './assets/images/favicon.png' },
  plugins: [
    'expo-router',
    ['expo-splash-screen', { backgroundColor: '#0F1B3D', image: './assets/images/splash-logo.png', imageWidth: 220 }],
    'expo-secure-store',
    // Darpann Meet: WebRTC video calls (LiveKit)
    ['@livekit/react-native-expo-plugin', { android: { audioType: 'communication' } }],
    ['@config-plugins/react-native-webrtc', {
      cameraPermission: 'Darpann CRM uses the camera for video meetings with your clients.',
      microphonePermission: 'Darpann CRM uses the microphone for video meetings with your clients.',
    }],
    // React Native Firebase is always linked on iOS, and requires dynamic frameworks
    ['expo-build-properties', { ios: { useFrameworks: 'dynamic' } }],
    ...(pushEnabled ? ['@react-native-firebase/app', '@react-native-firebase/messaging'] : []),
  ],
  experiments: { typedRoutes: true, reactCompiler: true },
  extra: {
    // Live CRM by default; override with EXPO_PUBLIC_API_URL for local development
    apiUrl: process.env.EXPO_PUBLIC_API_URL || 'https://darpanninvestmentscom.vercel.app',
    pushEnabled,
  },
};

export default config;
