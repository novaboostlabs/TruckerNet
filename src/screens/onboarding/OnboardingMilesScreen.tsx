import React, { useState, useMemo } from 'react';
import {
  View, TouchableOpacity, StyleSheet, KeyboardAvoidingView, Platform, ScrollView, Alert,
} from 'react-native';
import { Text, TextInput } from '../../ui/Text';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import { Ionicons } from '@expo/vector-icons';
import { Colors, FontFamily, FontSize, Spacing, Radius, SectionLabel, ThemeColors, sectionLabel } from '../../theme/theme';
import { useTheme } from '../../theme/ThemeContext';
import { getSetting, setSetting, getUserExpenses } from '../../db/database';
import { capture } from '../../lib/analytics';
import GridBackground from '../../components/GridBackground';
import AccentRule from '../../components/AccentRule';

interface Props {
  onNext: () => void;
  onBack: () => void;
  /** Signed-in review mode (Replay Setup): "Review…" heading for prefilled data. */
  replay?: boolean;
}

export default function OnboardingMilesScreen({ onNext, onBack, replay = false }: Props) {
  const { colors: Colors } = useTheme();
  const styles = useMemo(() => makeStyles(Colors), [Colors]);
  const { t }  = useTranslation();
  const [miles,   setMiles]   = useState(() => {
    const w = getSetting('weekly_miles');
    return w && parseFloat(w) > 0 ? w : '';
  });
  const [focused, setFocused] = useState(false);

  const weekly  = parseFloat(miles) || 0;
  const monthly = weekly * 4.333;

  function handleMilesChange(v: string) {
    const n = parseFloat(v);
    if (!isNaN(n) && n > 15000) return; // cap at 15,000 mi/week
    setMiles(v);
  }

  function handleNext() {
    if (weekly <= 0) return;

    // Sanity gate — miles is the last input, so this is where a bad combination
    // becomes visible. Real-world break-evens live around $1.50–$2.50/mi; block
    // combos that would reveal a nonsense number (e.g. "$60/mi to profit").
    const fuelMonthly  = (parseFloat(getSetting('weekly_fuel_cost') ?? '0') || 0) * 4.333;
    const fixedMonthly = getUserExpenses().reduce((s, e) => s + (e.monthly_equivalent || 0), 0);
    const breakEven    = (fuelMonthly + fixedMonthly) / monthly;
    if (breakEven > 8) {
      Alert.alert(
        t('onboarding.miles.sanityTitle'),
        t('onboarding.miles.sanityHigh', {
          be:    breakEven.toFixed(2),
          costs: Math.round(fuelMonthly + fixedMonthly).toLocaleString(),
          miles: Math.round(monthly).toLocaleString(),
        }),
      );
      return;
    }
    if (breakEven > 0 && breakEven < 0.3) {
      Alert.alert(
        t('onboarding.miles.sanityTitle'),
        t('onboarding.miles.sanityLow', { be: breakEven.toFixed(2) }),
      );
      return;
    }

    setSetting('weekly_miles', String(weekly));
    onNext();
  }

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <GridBackground />
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        keyboardVerticalOffset={0}
      >
        {/* Scrollable content */}
        <ScrollView
          style={styles.scroll}
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag"
          showsVerticalScrollIndicator={false}
        >
          {/* Back button */}
          <TouchableOpacity style={styles.backBtn} onPress={onBack} activeOpacity={0.7}>
            <Ionicons name="arrow-back" size={20} color={Colors.textSecondary} />
          </TouchableOpacity>

          {/* Progress */}
          <View style={styles.progressRow}>
            {[1, 2, 3, 4].map((s) => (
              <View key={s} style={[styles.progressDot, s <= 3 && styles.progressDotActive]} />
            ))}
          </View>

          <Text style={styles.stepLabel}>{t('onboarding.step', { current: 3, total: 4 })}</Text>

          <View style={styles.iconCircle}>
            <Ionicons name="navigate" size={32} color={Colors.primary} />
          </View>

          <Text style={styles.heading}>
            {replay ? t('onboarding.miles.reviewTitle') : t('onboarding.miles.title')}
          </Text>
          <AccentRule style={{ marginTop: 10, marginBottom: 16 }} />
          <Text style={styles.subheading}>
            {replay ? t('onboarding.reviewSubtitle') : t('onboarding.miles.subtitle')}
          </Text>

          {/* Input */}
          <View style={styles.inputBlock}>
            <Text style={styles.inputLabel}>{t('onboarding.miles.label')}</Text>
            <View style={[styles.inputWrap, focused && styles.inputWrapFocused]}>
              <TextInput
                style={styles.input}
                value={miles}
                onChangeText={handleMilesChange}
                keyboardType="number-pad"
                placeholder={t('onboarding.miles.placeholder')}
                placeholderTextColor={Colors.textTertiary}
                onFocus={() => setFocused(true)}
                onBlur={() => setFocused(false)}
              />
              <Text style={styles.suffix}>{t('onboarding.miles.perWeek')}</Text>
            </View>
            <Text style={styles.hint}>{t('onboarding.miles.hint')}</Text>
          </View>

          {/* Live monthly calc */}
          {weekly > 0 && (
            <View style={styles.calcCard}>
              <Text style={styles.calcLabel}>{t('onboarding.miles.estMonthly')}</Text>
              <Text style={styles.calcValue}>
                {Math.round(monthly).toLocaleString()}
                <Text style={styles.calcSub}>{t('onboarding.miles.perMo')}</Text>
              </Text>
            </View>
          )}
        </ScrollView>

        {/* Button anchored above keyboard */}
        <View style={styles.buttonWrap}>
          <TouchableOpacity
            style={[styles.button, !weekly && styles.buttonDim]}
            onPress={handleNext}
            disabled={!weekly}
            activeOpacity={0.85}
          >
            <Text style={[styles.buttonText, !weekly && styles.buttonTextDim]}>
              {t('common.next')}
            </Text>
            <Ionicons
              name="arrow-forward"
              size={18}
              color={weekly ? Colors.background : Colors.textSecondary}
            />
          </TouchableOpacity>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const makeStyles = (Colors: ThemeColors) => StyleSheet.create({
  safe:          { flex: 1, backgroundColor: Colors.background },
  flex:          { flex: 1 },
  scroll:        { flex: 1 },
  scrollContent: { paddingHorizontal: Spacing.screenH, paddingTop: 16, paddingBottom: 12 },

  backBtn: { marginBottom: 12, alignSelf: 'flex-start', padding: 4 },
  progressRow:       { flexDirection: 'row', gap: 6, marginBottom: 20 },
  progressDot:       { flex: 1, height: 3, borderRadius: 2, backgroundColor: Colors.surface },
  progressDotActive: { backgroundColor: Colors.primary },

  stepLabel: { fontFamily: FontFamily.monoSemiBold, fontSize: FontSize.caption, color: Colors.labelColor, letterSpacing: 1.4, textTransform: 'uppercase', marginBottom: 32 },

  iconCircle: {
    width: 64, height: 64, borderRadius: Radius.md,
    backgroundColor: Colors.primaryDim, borderWidth: 1, borderColor: Colors.primaryMid,
    alignItems: 'center', justifyContent: 'center', marginBottom: 24,
  },

  heading:    { fontFamily: FontFamily.monoBold, fontSize: FontSize.title, color: Colors.textPrimary, lineHeight: 36, marginBottom: 0, letterSpacing: -0.6 },
  subheading: { fontFamily: FontFamily.regular, fontSize: FontSize.body, color: Colors.textSecondary, lineHeight: 22, marginBottom: 32 },

  inputBlock:       { marginBottom: 20 },
  inputLabel:       { ...sectionLabel(Colors), fontFamily: FontFamily.monoSemiBold, marginBottom: 10 },
  inputWrap: {
    flexDirection: 'row', alignItems: 'center',
    backgroundColor: Colors.surface, borderWidth: 1, borderColor: Colors.border,
    borderRadius: Radius.md, paddingHorizontal: 20, paddingVertical: 18, gap: 8,
  },
  inputWrapFocused: { borderColor: Colors.primary, backgroundColor: Colors.primaryDim },
  input:  { flex: 1, fontFamily: FontFamily.monoBold, fontSize: FontSize.hero, color: Colors.textPrimary, letterSpacing: -1 },
  suffix: { fontFamily: FontFamily.monoRegular, fontSize: FontSize.body, color: Colors.textSecondary },
  hint:   { fontFamily: FontFamily.regular, fontSize: FontSize.label, color: Colors.textSecondary, marginTop: 10, paddingHorizontal: 4 },

  calcCard:  {
    backgroundColor: Colors.surface, borderWidth: 1, borderColor: Colors.primaryMid,
    borderRadius: Radius.md, padding: Spacing.cardPad,
  },
  calcLabel: { ...sectionLabel(Colors), fontFamily: FontFamily.monoSemiBold, fontSize: 10, marginBottom: 6 },
  calcValue: { fontFamily: FontFamily.monoBold, fontSize: FontSize.cardNumber, color: Colors.primary, letterSpacing: -1 },
  calcSub:   { fontFamily: FontFamily.monoRegular, fontSize: FontSize.body, color: Colors.textSecondary },

  buttonWrap: {
    paddingHorizontal: Spacing.screenH,
    paddingTop: 12,
    paddingBottom: 16,
    backgroundColor: Colors.background,
  },
  button:        {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, backgroundColor: Colors.primary, borderRadius: Radius.md, paddingVertical: 17,
    shadowColor: Colors.primary, shadowOffset: { width: 0, height: 0 }, shadowOpacity: 0.4, shadowRadius: 12, elevation: 12,
  },
  buttonDim:     { backgroundColor: Colors.surface, borderWidth: 1, borderColor: Colors.border, shadowOpacity: 0, elevation: 0 },
  buttonText:    { fontFamily: FontFamily.semiBold, fontSize: FontSize.body, color: Colors.onPrimary },
  buttonTextDim: { color: Colors.textSecondary },
});
