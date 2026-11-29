import * as Notifications from 'expo-notifications';
import { DarkTheme, DefaultTheme, router, Stack, ThemeProvider } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { useEffect } from 'react';
import { useColorScheme } from 'react-native';

SplashScreen.preventAutoHideAsync();

if (process.env.EXPO_OS !== 'web') {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldPlaySound: false,
      shouldSetBadge: false,
      shouldShowBanner: true,
      shouldShowList: true,
    }),
  });
}

function navigateFromNotificationUrl(url: string) {
  const chatMatch = /^\/chat\/([a-f0-9-]+)$/i.exec(url);
  if (chatMatch?.[1]) {
    router.push({ pathname: '/chat/[matchId]', params: { matchId: chatMatch[1] } });
    return;
  }
  if (url === '/drop') router.push('/drop');
  else if (url === '/matches') router.push('/matches');
  else if (url === '/safety') router.push('/safety');
  else if (url === '/notifications') router.push('/notifications');
  else if (url === '/privacy') router.push('/privacy');
}

export default function RootLayout() {
  const colorScheme = useColorScheme();

  useEffect(() => {
    void SplashScreen.hideAsync();
  }, []);

  useEffect(() => {
    if (process.env.EXPO_OS === 'web') return;

    const lastResponse = Notifications.getLastNotificationResponse();
    const initialUrl = lastResponse?.notification.request.content.data?.url;
    if (typeof initialUrl === 'string') {
      navigateFromNotificationUrl(initialUrl);
      Notifications.clearLastNotificationResponse();
    }

    const sub = Notifications.addNotificationResponseReceivedListener((response) => {
      const targetUrl = response.notification.request.content.data?.url;
      if (typeof targetUrl === 'string') {
        navigateFromNotificationUrl(targetUrl);
        Notifications.clearLastNotificationResponse();
      }
    });

    return () => {
      sub.remove();
    };
  }, []);

  return (
    <ThemeProvider value={colorScheme === 'dark' ? DarkTheme : DefaultTheme}>
      <Stack>
        <Stack.Screen name="index" options={{ title: 'Uni-Meet' }} />
        <Stack.Screen name="onboarding/email" options={{ title: 'College Email' }} />
        <Stack.Screen name="onboarding/dob" options={{ title: 'Age Check (18+)' }} />
        <Stack.Screen name="onboarding/consent" options={{ title: 'Privacy & Consent' }} />
        <Stack.Screen name="onboarding/profile" options={{ title: 'Build Profile' }} />
        <Stack.Screen name="onboarding/selfie" options={{ title: 'Live Selfie Check' }} />
        <Stack.Screen
          name="onboarding/verified"
          options={{ title: 'Verified', headerBackVisible: false }}
        />
        <Stack.Screen name="onboarding/profile-preview" options={{ title: 'Profile Preview' }} />
        <Stack.Screen name="drop/index" options={{ title: 'Weekly Drop' }} />
        <Stack.Screen name="crushes/index" options={{ title: 'Secret Crush' }} />
        <Stack.Screen name="matches/index" options={{ title: 'Matches' }} />
        <Stack.Screen name="chat/[matchId]" options={{ title: 'Chat' }} />
        <Stack.Screen name="safety/index" options={{ title: 'Safety Center' }} />
        <Stack.Screen name="notifications/index" options={{ title: 'Notifications' }} />
        <Stack.Screen name="privacy/index" options={{ title: 'Privacy & Account' }} />
      </Stack>
    </ThemeProvider>
  );
}
