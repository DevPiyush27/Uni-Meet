import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { useEffect } from 'react';
import { useColorScheme } from 'react-native';

SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  const colorScheme = useColorScheme();

  useEffect(() => {
    void SplashScreen.hideAsync();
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
      </Stack>
    </ThemeProvider>
  );
}
