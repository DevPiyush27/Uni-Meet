import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, TextInput, View } from 'react-native';

import { Button } from '@/components/button';
import { ChipGroup } from '@/components/chip-group';
import { SelectField } from '@/components/select-field';
import { ThemedText } from '@/components/themed-text';
import { Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { reportError } from '@/lib/monitoring';
import {
  fetchProfileCatalog,
  type ProfileCatalog,
  uploadProfilePhoto,
  upsertProfile,
} from '@/lib/profile-api';

const INTENT_OPTIONS = [
  { id: 'relationship', label: 'Relationship' },
  { id: 'dating', label: 'Dating' },
  { id: 'friends_first', label: 'Friends first' },
  { id: 'study_buddy', label: 'Study buddy' },
] as const;

const GENDER_OPTIONS = [
  { id: 'man', label: 'Man' },
  { id: 'woman', label: 'Woman' },
  { id: 'non_binary', label: 'Non-binary' },
  { id: 'prefer_not_to_say', label: 'Prefer not to say' },
] as const;

const SHOW_ME_OPTIONS = [
  { id: 'men', label: 'Men' },
  { id: 'women', label: 'Women' },
  { id: 'everyone', label: 'Everyone' },
] as const;

const UNIVERSITY_SCOPE_OPTIONS = [
  { id: 'all_universities', label: 'All Universities' },
  { id: 'my_university_only', label: 'My University Only' },
] as const;

const CITY_SCOPE_OPTIONS = [
  { id: 'same_city', label: 'Same City' },
  { id: 'all_cities', label: 'All Cities' },
] as const;

interface PhotoSlotState {
  readonly previewUri?: string;
  readonly uploading: boolean;
  readonly uploaded: boolean;
}

export default function ProfileBuilderScreen() {
  const router = useRouter();
  const theme = useTheme();

  const [catalog, setCatalog] = useState<ProfileCatalog | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [slots, setSlots] = useState<Record<number, PhotoSlotState>>({
    1: { uploading: false, uploaded: false },
    2: { uploading: false, uploaded: false },
    3: { uploading: false, uploaded: false },
    4: { uploading: false, uploaded: false },
    5: { uploading: false, uploaded: false },
    6: { uploading: false, uploaded: false },
  });

  const [displayName, setDisplayName] = useState('');
  const [gradYear, setGradYear] = useState('2027');
  const [branch, setBranch] = useState('');
  const [city, setCity] = useState('Pune');
  const [cityArea, setCityArea] = useState('');
  const [intents, setIntents] = useState<string[]>(['dating']);
  const [interestIds, setInterestIds] = useState<string[]>([]);
  const [languages, setLanguages] = useState<string[]>(['en']);
  const [gender, setGender] = useState<string | null>(null);
  const [showMe, setShowMe] = useState<string | null>(null);
  const [pronouns, setPronouns] = useState('');
  const [universityScope, setUniversityScope] = useState<'all_universities' | 'my_university_only'>(
    'all_universities'
  );
  const [cityScope, setCityScope] = useState<'same_city' | 'all_cities'>('same_city');

  const [promptIds, setPromptIds] = useState<[string, string, string]>([
    'sunday_afternoon',
    'study_spot',
    'green_flag',
  ]);
  const [promptAnswers, setPromptAnswers] = useState<[string, string, string]>(['', '', '']);

  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    fetchProfileCatalog()
      .then((data) => {
        if (!active) return;
        setCatalog(data);
        if (data.prompts.length >= 3) {
          setPromptIds([data.prompts[0]!.id, data.prompts[1]!.id, data.prompts[2]!.id]);
        }
        setLoading(false);
      })
      .catch((err) => {
        if (!active) return;
        void reportError(err, { screen: 'onboarding/profile', step: 'fetch_catalog' });
        setLoadError(err instanceof Error ? err.message : 'Unable to load profile options.');
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const uploadedPhotoCount = Object.values(slots).filter((s) => s.uploaded).length;

  const handlePickPhoto = async (position: number) => {
    setErrorMessage(null);
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsEditing: true,
      aspect: [4, 5],
      quality: 0.8,
      base64: true,
      exif: false,
    });

    const asset = result.assets?.[0];
    if (result.canceled || !asset?.base64) return;

    setSlots((prev) => ({
      ...prev,
      [position]: { previewUri: asset.uri, uploading: true, uploaded: false },
    }));

    try {
      const uploaded = await uploadProfilePhoto(position, asset.base64);
      setSlots((prev) => ({
        ...prev,
        [position]: { previewUri: asset.uri, uploading: false, uploaded: true },
      }));
      if (uploaded.badgeRevoked) {
        setErrorMessage(
          'Primary photo changed. You will complete a quick selfie match on the next step.'
        );
      }
    } catch (err) {
      void reportError(err, { screen: 'onboarding/profile', step: 'photo_upload', position });
      setSlots((prev) => ({
        ...prev,
        [position]: { uploading: false, uploaded: false },
      }));
      setErrorMessage(err instanceof Error ? err.message : 'Photo could not be uploaded.');
    }
  };

  const toggleFromList = (list: string[], id: string, max?: number) => {
    if (list.includes(id)) return list.filter((x) => x !== id);
    if (max !== undefined && list.length >= max) return list;
    return [...list, id];
  };

  const handleSave = async () => {
    setSubmitting(true);
    setErrorMessage(null);
    try {
      const parsedYear = Number.parseInt(gradYear, 10);
      await upsertProfile({
        displayName: displayName.trim(),
        graduationYear: Number.isFinite(parsedYear) ? parsedYear : 2027,
        branch: branch.trim() || null,
        intents: intents as ('relationship' | 'dating' | 'friends_first' | 'study_buddy')[],
        languages,
        gender: gender as 'man' | 'woman' | 'non_binary' | 'prefer_not_to_say' | null,
        showMe: showMe as 'men' | 'women' | 'everyone' | null,
        pronouns: pronouns.trim() || null,
        city: city.trim(),
        cityArea: cityArea.trim() || null,
        universityScope,
        cityScope,
        interestIds,
        promptAnswers: [
          { promptId: promptIds[0], position: 1, answer: promptAnswers[0].trim() },
          { promptId: promptIds[1], position: 2, answer: promptAnswers[1].trim() },
          { promptId: promptIds[2], position: 3, answer: promptAnswers[2].trim() },
        ],
      });
      router.replace('/onboarding/selfie');
    } catch (err) {
      void reportError(err, { screen: 'onboarding/profile', step: 'upsert' });
      setErrorMessage(err instanceof Error ? err.message : 'Unable to save profile.');
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <View
        style={{
          flex: 1,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: theme.background,
        }}>
        <ActivityIndicator color={theme.accent} />
      </View>
    );
  }

  if (loadError || !catalog) {
    return (
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        style={{ flex: 1, backgroundColor: theme.background }}
        contentContainerStyle={{ padding: Spacing.three, gap: Spacing.three }}>
        <ThemedText selectable type="small" style={{ color: theme.danger }}>
          {loadError ?? 'Unable to load profile options.'}
        </ThemedText>
      </ScrollView>
    );
  }

  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      keyboardShouldPersistTaps="handled"
      style={{ flex: 1, backgroundColor: theme.background }}
      contentContainerStyle={{ padding: Spacing.three, gap: Spacing.four }}>
      <View style={{ gap: Spacing.two }}>
        <ThemedText type="smallBold">Photos (minimum 3, up to 6)</ThemedText>
        <ThemedText type="small" themeColor="textSecondary" style={{ fontVariant: ['tabular-nums'] }}>
          {uploadedPhotoCount} / 6 uploaded — Photo #1 must show exactly one clear face. EXIF
          metadata is stripped automatically.
        </ThemedText>

        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two }}>
          {[1, 2, 3, 4, 5, 6].map((pos) => {
            const slot = slots[pos] ?? { uploading: false, uploaded: false };
            return (
              <Pressable
                key={pos}
                accessibilityRole="button"
                accessibilityLabel={pos === 1 ? 'Upload primary photo 1' : `Upload photo ${pos}`}
                disabled={slot.uploading}
                onPress={() => void handlePickPhoto(pos)}
                style={({ pressed }) => ({
                  width: '31%',
                  aspectRatio: 0.8,
                  borderRadius: Radius.md,
                  borderCurve: 'continuous',
                  backgroundColor: theme.backgroundElement,
                  borderWidth: 1,
                  borderColor: slot.uploaded ? theme.accent : theme.separator,
                  alignItems: 'center',
                  justifyContent: 'center',
                  overflow: 'hidden',
                  opacity: pressed ? 0.72 : 1,
                })}>
                {slot.previewUri ? (
                  <Image
                    source={{ uri: slot.previewUri }}
                    style={{ width: '100%', height: '100%' }}
                    contentFit="cover"
                  />
                ) : (
                  <ThemedText type="small" themeColor="textSecondary">
                    {pos === 1 ? '#1 Face' : `+ Photo ${pos}`}
                  </ThemedText>
                )}
                {slot.uploading ? (
                  <View
                    style={{
                      position: 'absolute',
                      inset: 0,
                      backgroundColor: 'rgba(0,0,0,0.45)',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}>
                    <ActivityIndicator color={theme.onAccent} />
                  </View>
                ) : null}
              </Pressable>
            );
          })}
        </View>
      </View>

      <View style={{ gap: Spacing.two }}>
        <ThemedText type="smallBold">Display Name</ThemedText>
        <TextInput
          accessibilityLabel="Display name"
          placeholder="First name or nickname"
          placeholderTextColor={theme.textSecondary}
          value={displayName}
          onChangeText={setDisplayName}
          style={{
            backgroundColor: theme.backgroundElement,
            color: theme.text,
            padding: Spacing.three,
            borderRadius: Radius.md,
            borderCurve: 'continuous',
            fontSize: 16,
          }}
        />
      </View>

      <View style={{ flexDirection: 'row', gap: Spacing.two }}>
        <View style={{ flex: 1, gap: Spacing.two }}>
          <ThemedText type="smallBold">Graduation Year</ThemedText>
          <TextInput
            accessibilityLabel="Graduation year"
            keyboardType="number-pad"
            maxLength={4}
            value={gradYear}
            onChangeText={setGradYear}
            style={{
              backgroundColor: theme.backgroundElement,
              color: theme.text,
              padding: Spacing.three,
              borderRadius: Radius.md,
              borderCurve: 'continuous',
              fontSize: 16,
            }}
          />
        </View>
        <View style={{ flex: 2, gap: Spacing.two }}>
          <ThemedText type="smallBold">Branch / Major (optional)</ThemedText>
          <TextInput
            accessibilityLabel="Branch or major"
            placeholder="e.g. Computer Science"
            placeholderTextColor={theme.textSecondary}
            value={branch}
            onChangeText={setBranch}
            style={{
              backgroundColor: theme.backgroundElement,
              color: theme.text,
              padding: Spacing.three,
              borderRadius: Radius.md,
              borderCurve: 'continuous',
              fontSize: 16,
            }}
          />
        </View>
      </View>

      <View style={{ flexDirection: 'row', gap: Spacing.two }}>
        <View style={{ flex: 1, gap: Spacing.two }}>
          <ThemedText type="smallBold">City (coarse only)</ThemedText>
          <TextInput
            accessibilityLabel="City"
            value={city}
            onChangeText={setCity}
            style={{
              backgroundColor: theme.backgroundElement,
              color: theme.text,
              padding: Spacing.three,
              borderRadius: Radius.md,
              borderCurve: 'continuous',
              fontSize: 16,
            }}
          />
        </View>
        <View style={{ flex: 1, gap: Spacing.two }}>
          <ThemedText type="smallBold">Area (optional)</ThemedText>
          <TextInput
            accessibilityLabel="City area"
            placeholder="e.g. Viman Nagar"
            placeholderTextColor={theme.textSecondary}
            value={cityArea}
            onChangeText={setCityArea}
            style={{
              backgroundColor: theme.backgroundElement,
              color: theme.text,
              padding: Spacing.three,
              borderRadius: Radius.md,
              borderCurve: 'continuous',
              fontSize: 16,
            }}
          />
        </View>
      </View>

      <View style={{ gap: Spacing.two }}>
        <ThemedText type="smallBold">Discovery Reach (Multi-University)</ThemedText>
        <ChipGroup
          options={UNIVERSITY_SCOPE_OPTIONS}
          selectedIds={[universityScope]}
          onToggle={(id) => setUniversityScope(id as 'all_universities' | 'my_university_only')}
        />
        <ChipGroup
          options={CITY_SCOPE_OPTIONS}
          selectedIds={[cityScope]}
          onToggle={(id) => setCityScope(id as 'same_city' | 'all_cities')}
        />
      </View>

      <View style={{ gap: Spacing.two }}>
        <ThemedText type="smallBold">What are you looking for?</ThemedText>
        <ChipGroup
          options={INTENT_OPTIONS}
          selectedIds={intents}
          onToggle={(id) => setIntents((prev) => toggleFromList(prev, id))}
        />
      </View>

      <View style={{ gap: Spacing.two }}>
        <ThemedText type="smallBold" style={{ fontVariant: ['tabular-nums'] }}>
          Interests ({interestIds.length} / 8, pick 5–8)
        </ThemedText>
        <ChipGroup
          options={catalog.interests.map((i) => ({ id: i.id, label: i.label }))}
          selectedIds={interestIds}
          onToggle={(id) => setInterestIds((prev) => toggleFromList(prev, id, 8))}
        />
      </View>

      <View style={{ gap: Spacing.two }}>
        <ThemedText type="smallBold">Languages</ThemedText>
        <ChipGroup
          options={catalog.languages.map((l) => ({ id: l.code, label: l.label }))}
          selectedIds={languages}
          onToggle={(code) => setLanguages((prev) => toggleFromList(prev, code, 8))}
        />
      </View>

      <View style={{ gap: Spacing.two }}>
        <ThemedText type="smallBold">Optional: Gender, Show Me & Pronouns</ThemedText>
        <ChipGroup
          options={GENDER_OPTIONS}
          selectedIds={gender ? [gender] : []}
          onToggle={(id) => setGender((prev) => (prev === id ? null : id))}
        />
        <ThemedText type="small" themeColor="textSecondary">
          Show me (stored strictly as a private filter preference)
        </ThemedText>
        <ChipGroup
          options={SHOW_ME_OPTIONS}
          selectedIds={showMe ? [showMe] : []}
          onToggle={(id) => setShowMe((prev) => (prev === id ? null : id))}
        />
        <TextInput
          accessibilityLabel="Pronouns"
          placeholder="Pronouns (optional)"
          placeholderTextColor={theme.textSecondary}
          value={pronouns}
          onChangeText={setPronouns}
          style={{
            backgroundColor: theme.backgroundElement,
            color: theme.text,
            padding: Spacing.three,
            borderRadius: Radius.md,
            borderCurve: 'continuous',
            fontSize: 16,
          }}
        />
      </View>

      <View style={{ gap: Spacing.three }}>
        <ThemedText type="smallBold">3 Profile Prompts</ThemedText>
        {[0, 1, 2].map((idx) => (
          <View
            key={idx}
            style={{
              backgroundColor: theme.backgroundElement,
              padding: Spacing.three,
              borderRadius: Radius.md,
              borderCurve: 'continuous',
              gap: Spacing.two,
            }}>
            <SelectField
              accessibilityLabel={`Select prompt ${idx + 1}`}
              title={`Choose Prompt ${idx + 1}`}
              placeholder="Select a prompt question"
              selectedValue={promptIds[idx] ?? ''}
              onValueChange={(val) => {
                const next = [...promptIds] as [string, string, string];
                next[idx] = val;
                setPromptIds(next);
              }}
              options={catalog.prompts.map((p) => ({
                value: p.id,
                label: p.question,
              }))}
            />
            <TextInput
              accessibilityLabel={`Prompt ${idx + 1} answer`}
              multiline
              maxLength={300}
              placeholder="Write your answer..."
              placeholderTextColor={theme.textSecondary}
              value={promptAnswers[idx]}
              onChangeText={(txt) => {
                const next = [...promptAnswers] as [string, string, string];
                next[idx] = txt;
                setPromptAnswers(next);
              }}
              style={{
                backgroundColor: theme.background,
                color: theme.text,
                padding: Spacing.two,
                borderRadius: Radius.sm,
                borderCurve: 'continuous',
                minHeight: 72,
                fontSize: 15,
              }}
            />
          </View>
        ))}
      </View>

      {errorMessage ? (
        <ThemedText selectable type="small" style={{ color: theme.danger }}>
          {errorMessage}
        </ThemedText>
      ) : null}

      <Button
        title="Save Profile & Continue"
        size="lg"
        loading={submitting}
        disabled={
          uploadedPhotoCount < 3 ||
          displayName.trim().length < 2 ||
          intents.length < 1 ||
          interestIds.length < 5 ||
          promptAnswers.some((a) => a.trim().length < 2)
        }
        onPress={() => void handleSave()}
      />
    </ScrollView>
  );
}
