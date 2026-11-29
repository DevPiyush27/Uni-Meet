import { Pressable, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

export interface ChipOption {
  readonly id: string;
  readonly label: string;
}

export function ChipGroup({
  options,
  selectedIds,
  onToggle,
}: {
  readonly options: readonly ChipOption[];
  readonly selectedIds: readonly string[];
  readonly onToggle: (id: string) => void;
}) {
  const theme = useTheme();
  const selectedSet = new Set(selectedIds);

  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two }}>
      {options.map((opt) => {
        const selected = selectedSet.has(opt.id);
        return (
          <Pressable
            key={opt.id}
            accessibilityRole="button"
            accessibilityLabel={opt.label}
            accessibilityState={{ selected }}
            onPress={() => onToggle(opt.id)}
            style={({ pressed }) => ({
              paddingVertical: Spacing.one,
              paddingHorizontal: Spacing.three,
              borderRadius: Radius.full,
              borderWidth: 1,
              borderColor: selected ? theme.accent : theme.separator,
              backgroundColor: selected ? theme.accent : theme.backgroundElement,
              opacity: pressed ? 0.72 : 1,
              minHeight: 36,
              justifyContent: 'center',
            })}>
            <ThemedText
              type="small"
              style={{ color: selected ? theme.onAccent : theme.text }}>
              {opt.label}
            </ThemedText>
          </Pressable>
        );
      })}
    </View>
  );
}
