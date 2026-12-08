import React, { useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { apiFetch, setStoredToken } from '../api/client';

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
      <ScrollView contentContainerStyle={styles.scroll}>
        <Text style={styles.brand}>Worli Dairy</Text>
        <Text style={styles.subtitle}>Fresh milk & dairy delivered 5:00 – 7:00 AM IST</Text>

        <View style={styles.card}>
          <Text style={styles.label}>Phone Number</Text>
          <TextInput
            style={styles.input}
            value={phone}
            onChangeText={setPhone}
            keyboardType="phone-pad"
            placeholder="e.g. 9800000001"
          />

          {step === 'OTP' && (
            <>
              <Text style={styles.label}>OTP (Test OTP: 123456)</Text>
              <TextInput
                style={styles.input}
                value={otp}
                onChangeText={setOtp}
                keyboardType="number-pad"
                placeholder="123456"
              />
            </>
          )}

          <TouchableOpacity
            style={styles.primaryBtn}
            onPress={step === 'PHONE' ? handleSendOtp : handleVerifyOtp}
            disabled={loading}
          >
            {loading ? (
              <ActivityIndicator color="#fff" />
            ) : (
              <Text style={styles.primaryBtnText}>
                {step === 'PHONE' ? 'Send OTP' : 'Verify & Sign In'}
              </Text>
            )}
          </TouchableOpacity>
        </View>

        <View style={styles.quickCard}>
          <Text style={styles.quickTitle}>Quick Test Logins (OTP: 123456)</Text>
          <TouchableOpacity style={styles.quickBtn} onPress={() => quickFill('9800000001')}>
            <Text style={styles.quickBtnText}>Consumer (Active Sub + Streak) — 9800000001</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.quickBtn} onPress={() => quickFill('9800000002')}>
            <Text style={styles.quickBtnText}>Consumer (New Account) — 9800000002</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.quickBtn} onPress={() => quickFill('9700000001')}>
            <Text style={styles.quickBtnText}>Rider (Morning Route) — 9700000001</Text>
          </TouchableOpacity>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F4F7FB' },
  scroll: { padding: 24, justifyContent: 'center', flexGrow: 1 },
  brand: { fontSize: 32, fontWeight: '800', color: '#0F4C81', textAlign: 'center' },
  subtitle: { fontSize: 14, color: '#5A6B7C', textAlign: 'center', marginTop: 6, marginBottom: 28 },
  card: { backgroundColor: '#fff', borderRadius: 16, padding: 20, elevation: 2, marginBottom: 20 },
  label: { fontSize: 13, fontWeight: '600', color: '#334155', marginBottom: 6 },
  input: {
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 10,
    padding: 12,
    fontSize: 16,
    marginBottom: 16,
    backgroundColor: '#F8FAFC',
  },
  primaryBtn: {
    backgroundColor: '#0F4C81',
    paddingVertical: 14,
    borderRadius: 10,
    alignItems: 'center',
  },
  primaryBtnText: { color: '#fff', fontWeight: '700', fontSize: 16 },
  quickCard: { backgroundColor: '#E8F1FA', borderRadius: 14, padding: 16 },
  quickTitle: { fontSize: 13, fontWeight: '700', color: '#0F4C81', marginBottom: 10 },
  quickBtn: {
    backgroundColor: '#fff',
    padding: 11,
    borderRadius: 8,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: '#BFDBFE',
  },
  quickBtnText: { fontSize: 13, color: '#1E3A8A', fontWeight: '600' },
});
