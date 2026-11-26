import { ActivityIndicator, Pressable, type StyleProp, type ViewStyle } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'destructive';
export type ButtonSize = 'sm' | 'md' | 'lg';

const sizeStyles: Record<ButtonSize, ViewStyle> = {
  sm: { paddingVertical: Spacing.one, paddingHorizontal: Spacing.two, minHeight: 36 },
  md: { paddingVertical: Spacing.two, paddingHorizontal: Spacing.three, minHeight: 44 },
  lg: { paddingVertical: Spacing.three, paddingHorizontal: Spacing.four, minHeight: 52 },
};

export interface ButtonProps {
  readonly title: string;
  readonly variant?: ButtonVariant;
  readonly size?: ButtonSize;
  readonly loading?: boolean;
  readonly disabled?: boolean;
  readonly style?: StyleProp<ViewStyle>;
  readonly onPress?: () => void;
}

export function Button({
  title,
  variant = 'primary',
  size = 'md',
  loading = false,
  disabled = false,
  style,
  onPress,
}: ButtonProps) {
  const theme = useTheme();

  const palette = {
    primary: { backgroundColor: theme.accent, textColor: theme.onAccent, borderWidth: 0 },
    secondary: {
      backgroundColor: theme.backgroundElement,
      textColor: theme.text,
      borderWidth: 0,
    },
    ghost: {
      backgroundColor: 'transparent',
      textColor: theme.accent,
      borderWidth: 1,
    },
    destructive: { backgroundColor: theme.danger, textColor: theme.onAccent, borderWidth: 0 },
  }[variant];

  const isDisabled = disabled || loading;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityState={{ disabled: isDisabled, busy: loading }}
      disabled={isDisabled}
      onPress={onPress}
      style={({ pressed }) => [
        {
          backgroundColor: palette.backgroundColor,
          borderColor: theme.separator,
          borderWidth: palette.borderWidth,
          borderRadius: Radius.md,
          borderCurve: 'continuous',
          alignItems: 'center',
          justifyContent: 'center',
          opacity: isDisabled ? 0.45 : pressed ? 0.72 : 1,
        },
        sizeStyles[size],
        style,
      ]}>
      {loading ? (
        <ActivityIndicator color={palette.textColor} />
      ) : (
        <ThemedText type="smallBold" style={{ color: palette.textColor }}>
          {title}
        </ThemedText>
      )}
    </Pressable>
  );
}
