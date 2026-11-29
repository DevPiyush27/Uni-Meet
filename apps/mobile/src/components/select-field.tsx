import { useState } from 'react';
import { FlatList, Modal, Pressable, View } from 'react-native';

import { Button } from '@/components/button';
import { ThemedText } from '@/components/themed-text';
import { Radius, Shadows, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

export interface SelectOption {
  readonly value: string;
  readonly label: string;
  readonly subtitle?: string;
}

interface SelectFieldProps {
  readonly accessibilityLabel: string;
  readonly title?: string;
  readonly placeholder?: string;
  readonly options: readonly SelectOption[];
  readonly selectedValue: string;
  readonly onValueChange: (value: string) => void;
  readonly disabled?: boolean;
}

/**
 * Cross-platform dropdown selector built with standard React Native primitives
 * (Pressable + Modal + FlatList) to avoid native ViewManager mismatches in Expo Go.
 */
export function SelectField({
  accessibilityLabel,
  title,
  placeholder = 'Select an option',
  options,
  selectedValue,
  onValueChange,
  disabled = false,
}: SelectFieldProps) {
  const theme = useTheme();
  const [open, setOpen] = useState(false);

  const selectedOption = options.find((opt) => opt.value === selectedValue) ?? null;

  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        disabled={disabled}
        onPress={() => setOpen(true)}
        style={{
          backgroundColor: theme.backgroundElement,
          borderRadius: Radius.md,
          borderCurve: 'continuous',
          borderWidth: 1,
          borderColor: theme.separator,
          paddingHorizontal: Spacing.three,
          paddingVertical: Spacing.three,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: Spacing.two,
          opacity: disabled ? 0.6 : 1,
        }}>
        <ThemedText
          type="default"
          style={{
            flex: 1,
            color: selectedOption ? theme.text : theme.textSecondary,
          }}>
          {selectedOption ? selectedOption.label : placeholder}
        </ThemedText>
        <ThemedText type="smallBold" style={{ color: theme.accent }}>
          Change
        </ThemedText>
      </Pressable>

      <Modal
        visible={open}
        transparent
        animationType="slide"
        onRequestClose={() => setOpen(false)}>
        <Pressable
          onPress={() => setOpen(false)}
          style={{
            flex: 1,
            backgroundColor: 'rgba(0, 0, 0, 0.45)',
            justifyContent: 'flex-end',
          }}>
          <Pressable
            onPress={() => {}}
            style={{
              backgroundColor: theme.background,
              borderTopLeftRadius: Radius.lg,
              borderTopRightRadius: Radius.lg,
              borderCurve: 'continuous',
              padding: Spacing.three,
              maxHeight: '70%',
              gap: Spacing.two,
              boxShadow: Shadows.card,
            }}>
            <View
              style={{
                flexDirection: 'row',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: Spacing.two,
              }}>
              <ThemedText type="subtitle">{title ?? accessibilityLabel}</ThemedText>
              <Button title="Close" variant="ghost" size="sm" onPress={() => setOpen(false)} />
            </View>

            <FlatList
              data={options}
              keyExtractor={(item) => item.value}
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={{ gap: Spacing.one, paddingBottom: Spacing.three }}
              renderItem={({ item }) => {
                const isSelected = item.value === selectedValue;
                return (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityState={{ selected: isSelected }}
                    onPress={() => {
                      onValueChange(item.value);
                      setOpen(false);
                    }}
                    style={{
                      backgroundColor: isSelected
                        ? theme.backgroundSelected
                        : theme.backgroundElement,
                      borderRadius: Radius.md,
                      borderCurve: 'continuous',
                      borderWidth: 1,
                      borderColor: isSelected ? theme.accent : 'transparent',
                      padding: Spacing.three,
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: Spacing.two,
                    }}>
                    <View style={{ flex: 1, gap: 2 }}>
                      <ThemedText
                        type={isSelected ? 'smallBold' : 'default'}
                        style={{ color: isSelected ? theme.accent : theme.text }}>
                        {item.label}
                      </ThemedText>
                      {item.subtitle ? (
                        <ThemedText type="small" themeColor="textSecondary">
                          {item.subtitle}
                        </ThemedText>
                      ) : null}
                    </View>
                    {isSelected ? (
                      <ThemedText type="smallBold" style={{ color: theme.accent }}>
                        Selected
                      </ThemedText>
                    ) : null}
                  </Pressable>
                );
              }}
            />
          </Pressable>
        </Pressable>
      </Modal>
    </>
  );
}
