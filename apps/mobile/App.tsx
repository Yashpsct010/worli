import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, SafeAreaView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { apiFetch, getStoredToken, setStoredToken } from './src/api/client';
import { LoginScreen } from './src/screens/LoginScreen';
import { ConsumerApp } from './src/screens/ConsumerApp';
import { RiderApp } from './src/screens/RiderApp';

interface MeResponse {
  user: {
    id: string;
    role: 'CONSUMER' | 'RIDER' | 'ADMIN';
    phone: string;
    name: string;
    address: string;
    deliveryInstructions: string;
    streak?: { currentStreak: number; longestStreak: number; claimedMilestones: string } | null;
  };
  istMeta: {
    todayIST: string;
    orderCutoffTime: string;
    riderLockoutTime: string;
    isAfterCutoff: boolean;
    earliestEditableDate: string;
  };
}

export default function App() {
  const [loading, setLoading] = useState(true);
  const [me, setMe] = useState<MeResponse | null>(null);

  const loadSession = useCallback(async () => {
    setLoading(true);
    try {
      const token = await getStoredToken();
      if (!token) {
        setMe(null);
        return;
      }
      const data = await apiFetch<MeResponse>('/auth/me');
      setMe(data);
    } catch {
      await setStoredToken(null);
      setMe(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadSession();
  }, [loadSession]);

  const handleLogout = async () => {
    await setStoredToken(null);
    setMe(null);
  };

  if (loading) {
    return (
      <SafeAreaView style={styles.center}>
        <ActivityIndicator size="large" color="#0F4C81" />
      </SafeAreaView>
    );
  }

  if (!me) {
    return (
      <>
        <StatusBar style="dark" />
        <LoginScreen onLoginSuccess={loadSession} />
      </>
    );
  }

  if (me.user.role === 'RIDER') {
    return (
      <>
        <StatusBar style="light" />
        <RiderApp user={me.user} onLogout={handleLogout} />
      </>
    );
  }

  if (me.user.role === 'ADMIN') {
    return (
      <SafeAreaView style={styles.center}>
        <Text style={styles.adminText}>
          Admin account signed in ({me.user.phone}). Please use the Web Admin Panel for operations.
        </Text>
        <TouchableOpacity style={styles.btn} onPress={handleLogout}>
          <Text style={styles.btnText}>Sign Out</Text>
        </TouchableOpacity>
      </SafeAreaView>
    );
  }

  return (
    <>
      <StatusBar style="light" />
      <ConsumerApp
        user={me.user}
        istMeta={me.istMeta}
        onLogout={handleLogout}
        onRefreshUser={loadSession}
      />
    </>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 24, backgroundColor: '#F4F7FB' },
  adminText: { fontSize: 16, textAlign: 'center', color: '#0F172A', marginBottom: 16 },
  btn: { backgroundColor: '#0F4C81', paddingHorizontal: 20, paddingVertical: 12, borderRadius: 10 },
  btnText: { color: '#fff', fontWeight: '700' },
});
