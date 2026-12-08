import React, { useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { apiFetch, setStoredToken } from '../api/client';
import { COLORS, SHADOW } from '../theme';

interface Props {
  onLoginSuccess: () => void;
}

export function LoginScreen({ onLoginSuccess }: Props) {
  const [phone, setPhone] = useState('9800000001');
  const [otp, setOtp] = useState('123456');
  const [step, setStep] = useState<'PHONE' | 'OTP'>('PHONE');
  const [loading, setLoading] = useState(false);

  const handleSendOtp = async () => {
    if (phone.trim().length < 8) {
      Alert.alert('Invalid Phone', 'Enter a valid 10-digit phone number.');
      return;
    }
    setLoading(true);
    try {
      const res = await apiFetch<{ message: string }>('/auth/send-otp', {
        method: 'POST',
        body: JSON.stringify({ phone: phone.trim() }),
      });
      setStep('OTP');
      Alert.alert('OTP Sent', res.message);
    } catch (err) {
      Alert.alert('Error', err instanceof Error ? err.message : 'Failed to send OTP');
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyOtp = async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{ token: string }>('/auth/verify-otp', {
        method: 'POST',
        body: JSON.stringify({ phone: phone.trim(), otp: otp.trim() }),
      });
      await setStoredToken(res.token);
      onLoginSuccess();
    } catch (err) {
      Alert.alert('Login Failed', err instanceof Error ? err.message : 'Invalid OTP');
    } finally {
      setLoading(false);
    }
  };

  const quickFill = (testPhone: string) => {
    setPhone(testPhone);
    setOtp('123456');
    setStep('OTP');
  };

  return (
    <SafeAreaView style={styles.container}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={{ flex: 1 }}
      >
        <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
          {/* Brand Hero */}
          <View style={styles.hero}>
            <View style={styles.logoCircle}>
              <Ionicons name="leaf" size={32} color={COLORS.primary} />
            </View>
            <Text style={styles.brand}>Worli Dairy</Text>
            <Text style={styles.tagline}>
              Farm-fresh milk &amp; dairy at your doorstep between 5:00 – 7:00 AM
            </Text>
          </View>

          {/* Auth Card */}
          <View style={[styles.card, SHADOW]}>
            <Text style={styles.cardHeading}>
              {step === 'PHONE' ? 'Sign in with Phone' : 'Enter Verification OTP'}
            </Text>

            <Text style={styles.label}>Mobile Number</Text>
            <View style={styles.inputRow}>
              <Text style={styles.prefix}>+91</Text>
              <TextInput
                style={styles.inputFlex}
                value={phone}
                onChangeText={setPhone}
                keyboardType="phone-pad"
                placeholder="9800000001"
                placeholderTextColor="#94A3B8"
              />
            </View>

            {step === 'OTP' && (
              <>
                <View style={styles.otpHeader}>
                  <Text style={styles.label}>4–6 Digit OTP</Text>
                  <Text style={styles.otpHint}>Test OTP: 123456</Text>
                </View>
                <TextInput
                  style={styles.otpInput}
                  value={otp}
                  onChangeText={setOtp}
                  keyboardType="number-pad"
                  placeholder="123456"
                  placeholderTextColor="#94A3B8"
                  maxLength={6}
                />
              </>
            )}

            <TouchableOpacity
              style={styles.primaryBtn}
              onPress={step === 'PHONE' ? handleSendOtp : handleVerifyOtp}
              disabled={loading}
              activeOpacity={0.85}
            >
              {loading ? (
                <ActivityIndicator color="#fff" />
              ) : (
                <View style={styles.btnInner}>
                  <Text style={styles.primaryBtnText}>
                    {step === 'PHONE' ? 'Continue' : 'Verify & Sign In'}
                  </Text>
                  <Ionicons name="arrow-forward" size={18} color="#fff" />
                </View>
              )}
            </TouchableOpacity>
          </View>

          {/* Reviewer Quick Logins */}
          <View style={styles.quickSection}>
            <Text style={styles.quickTitle}>QUICK DEMO ACCOUNTS (OTP: 123456)</Text>

            <TouchableOpacity style={styles.quickPill} onPress={() => quickFill('9800000001')}>
              <View style={[styles.roleIcon, { backgroundColor: COLORS.primaryLight }]}>
                <Ionicons name="person" size={18} color={COLORS.primary} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.quickName}>Consumer — Active Subscription</Text>
                <Text style={styles.quickMeta}>9800000001 • ₹1,200 Wallet • 6-Day Streak</Text>
              </View>
              <Ionicons name="chevron-forward" size={18} color={COLORS.textMuted} />
            </TouchableOpacity>

            <TouchableOpacity style={styles.quickPill} onPress={() => quickFill('9800000002')}>
              <View style={[styles.roleIcon, { backgroundColor: COLORS.accentLight }]}>
                <Ionicons name="sparkles" size={18} color={COLORS.accent} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.quickName}>Consumer — New Account</Text>
                <Text style={styles.quickMeta}>9800000002 • Eligible for ₹1 Milk Offer</Text>
              </View>
              <Ionicons name="chevron-forward" size={18} color={COLORS.textMuted} />
            </TouchableOpacity>

            <TouchableOpacity style={styles.quickPill} onPress={() => quickFill('9700000001')}>
              <View style={[styles.roleIcon, { backgroundColor: COLORS.infoLight }]}>
                <Ionicons name="bicycle" size={18} color={COLORS.info} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.quickName}>Rider — Morning Route</Text>
                <Text style={styles.quickMeta}>9700000001 • Indiranagar Route</Text>
              </View>
              <Ionicons name="chevron-forward" size={18} color={COLORS.textMuted} />
            </TouchableOpacity>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.bg },
  scroll: { padding: 20, justifyContent: 'center', flexGrow: 1 },
  hero: { alignItems: 'center', marginBottom: 24 },
  logoCircle: {
    width: 68,
    height: 68,
    borderRadius: 34,
    backgroundColor: COLORS.primaryLight,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 12,
  },
  brand: { fontSize: 30, fontWeight: '800', color: COLORS.primary, letterSpacing: -0.5 },
  tagline: {
    fontSize: 14,
    color: COLORS.textMuted,
    textAlign: 'center',
    marginTop: 6,
    lineHeight: 20,
    paddingHorizontal: 16,
  },
  card: {
    backgroundColor: COLORS.surface,
    borderRadius: 20,
    padding: 20,
    borderWidth: 1,
    borderColor: COLORS.border,
    marginBottom: 22,
  },
  cardHeading: { fontSize: 18, fontWeight: '700', color: COLORS.text, marginBottom: 14 },
  label: { fontSize: 12, fontWeight: '700', color: COLORS.textMuted, marginBottom: 6, textTransform: 'uppercase' },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 12,
    backgroundColor: '#F8FAFC',
    marginBottom: 14,
    paddingHorizontal: 12,
  },
  prefix: { fontSize: 16, fontWeight: '700', color: COLORS.textMuted, marginRight: 8 },
  inputFlex: { flex: 1, paddingVertical: 13, fontSize: 16, fontWeight: '600', color: COLORS.text },
  otpHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  otpHint: { fontSize: 12, fontWeight: '700', color: COLORS.primaryMid, marginBottom: 6 },
  otpInput: {
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 12,
    backgroundColor: '#F8FAFC',
    padding: 13,
    fontSize: 20,
    fontWeight: '700',
    letterSpacing: 6,
    textAlign: 'center',
    color: COLORS.text,
    marginBottom: 16,
  },
  primaryBtn: {
    backgroundColor: COLORS.primary,
    paddingVertical: 15,
    borderRadius: 12,
    alignItems: 'center',
  },
  btnInner: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  primaryBtnText: { color: '#fff', fontWeight: '700', fontSize: 16 },
  quickSection: { gap: 10 },
  quickTitle: {
    fontSize: 11,
    fontWeight: '800',
    color: COLORS.textMuted,
    letterSpacing: 0.8,
    marginBottom: 2,
  },
  quickPill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: COLORS.surface,
    padding: 12,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: COLORS.border,
    gap: 12,
  },
  roleIcon: {
    width: 38,
    height: 38,
    borderRadius: 10,
    justifyContent: 'center',
    alignItems: 'center',
  },
  quickName: { fontSize: 14, fontWeight: '700', color: COLORS.text },
  quickMeta: { fontSize: 12, color: COLORS.textMuted, marginTop: 2 },
});
