import 'expo-secure-store';
import * as SecureStore from 'expo-secure-store';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const FORBIDDEN_PUBLIC_FRAGMENTS = [
  'SERVICE_ROLE',
  'SECRET',
  'PRIVATE_KEY',
  'DB_PASSWORD',
  'SMTP_PASS',
] as const;

export function validatePublicEnv(envObj: Record<string, string | undefined>): {
  url: string;
  anonKey: string;
  appEnv: string;
} {
  for (const key of Object.keys(envObj)) {
    if (!key.startsWith('EXPO_PUBLIC_')) continue;
    const upper = key.toUpperCase();
    for (const frag of FORBIDDEN_PUBLIC_FRAGMENTS) {
      if (upper.includes(frag)) {
        throw new Error(`Forbidden secret-like EXPO_PUBLIC_ env key detected: ${key}`);
      }
    }
  }

  return {
    url: envObj.EXPO_PUBLIC_SUPABASE_URL ?? 'http://127.0.0.1:54321',
    anonKey: envObj.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? '',
    appEnv: envObj.EXPO_PUBLIC_ENV ?? 'dev',
  };
}

/**
 * Keychain / Keystore storage adapter for Supabase auth sessions.
 * Falls back cleanly on web SSR where window/SecureStore is unavailable.
 */
const SecureSessionStorage = {
  getItem: async (key: string): Promise<string | null> => {
    if (process.env.EXPO_OS === 'web') {
      return typeof window !== 'undefined' ? window.localStorage.getItem(key) : null;
    }
    return SecureStore.getItemAsync(key);
  },
  setItem: async (key: string, value: string): Promise<void> => {
    if (process.env.EXPO_OS === 'web') {
      if (typeof window !== 'undefined') window.localStorage.setItem(key, value);
      return;
    }
    await SecureStore.setItemAsync(key, value, {
      keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
    });
  },
  removeItem: async (key: string): Promise<void> => {
    if (process.env.EXPO_OS === 'web') {
      if (typeof window !== 'undefined') window.localStorage.removeItem(key);
      return;
    }
    await SecureStore.deleteItemAsync(key);
  },
};

let clientInstance: SupabaseClient | null = null;

export function getSupabaseClient(): SupabaseClient | null {
  if (clientInstance) return clientInstance;

  const { url, anonKey } = validatePublicEnv(process.env as Record<string, string | undefined>);
  if (!anonKey) {
    return null;
  }

  clientInstance = createClient(url, anonKey, {
    auth: {
      storage: SecureSessionStorage,
      autoRefreshToken: true,
      persistSession: true,
      detectSessionInUrl: false,
    },
  });
  return clientInstance;
}
