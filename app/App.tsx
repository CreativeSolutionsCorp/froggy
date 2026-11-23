import React, { useEffect, useRef, useState } from 'react';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { NavigationContainer } from '@react-navigation/native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import LinearGradient from 'expo-linear-gradient';
import Svg, { Circle, Path, g } from 'react-native-svg';
import {
  Alert,
  Button,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { isValidBriefingRecord, isValidBriefingResponse, type BriefingRecord } from './briefing';
import { checkServerHealth, normalizeServerUrl } from './server-config';

type Settings = {
  accountSize: number;
  riskPercent: number;
  maxDailyLoss: number;
  serverUrl: string;
  refreshInterval: number;
};

type Quote = {
  symbol: string;
  bid: number;
  ask: number;
  last: number;
  timestamp: string;
};

const defaultSettings: Settings = {
  accountSize: 100000,
  riskPercent: 1,
  maxDailyLoss: 2000,
  serverUrl: '',
  refreshInterval: 15,
};

// Color constants
const NAVY = '#0F1C2E';
const NAVY_CARD = '#16263D';
const TEXT_PRIMARY = '#F2F2F0';
const TEXT_SECONDARY = '#8A9BB0';
const ACCENT_GOLD = '#D4AF37';
const ACCENT_GOLD_DARKER = '#B8962F';
const POSITIVE_GREEN = '#3DDC97';
const NEGATIVE_RED = '#FF6B6B';
const TAB_INACTIVE = '#4A5568';

// Background mark SVG component - simplified "MC" candlestick mark
const BackgroundMark = () => {
  return (
    <Svg
      width={200}
      height={200}
      style={{ position: 'absolute', bottom: -50, right: -50, opacity: 0.08, pointerEvents: 'none' }}
    >
      <Path
        d="M10 10v8h20v-8zM30 10v12h20v-12zM50 10v4h20v-4z"
        fill={ACCENT_GOLD}
        opacity={0.08}
      />
    </Svg>
  );
};

// Indeterminate circular progress ring for Analyze Data
const AnalyzingProgress = ({ spinning }) => {
  const angle = useValue(0);

  useEffect(() => {
    if (spinning) {
      const tick = () => {
        angle.current = (angle.current + 6) % 360;
        useTiming(angle, { duration: 16 }, tick);
      };
      tick();
    }
  }, [spinning]);

  if (!spinning) return null;

  return (
    <Svg width={80} height={80} viewBox="0 0 80 80">
      <Circle
        cx={40}
        cy={40}
        r={32}
        stroke={ACCENT_GOLD}
        strokeWidth={4}
        strokeLinecap="round"
      />
      <Circle
        cx={40}
        cy={40}
        r={30}
        stroke="blue"
        strokeWidth={4}
        strokeLinecap="round"
        style={{ strokeDasharray: 188, strokeDashoffset: 188 - (angle.current * 188 / 360) }}
      />
    </Svg>
  );
};

const SETTINGS_KEY = 'market-coach-settings';
const WATCHLIST_KEY = 'market-coach-watchlist';
const HISTORY_KEY = 'market-coach-history';
const TOKEN_KEY = 'market-coach-token';

const Tab = createBottomTabNavigator();

function normalizeTicker(value: string): string {
  return value.replace(/[^A-Za-z0-9.-]/g, '').slice(0, 10).toUpperCase();
}

async function readSettings(): Promise<Settings> {
  try {
    const raw = await AsyncStorage.getItem(SETTINGS_KEY);
    if (!raw) {
      return defaultSettings;
    }

    const parsed = JSON.parse(raw) as Partial<Settings>;
    return {
      accountSize: Number(parsed.accountSize ?? defaultSettings.accountSize),
      riskPercent: Number(parsed.riskPercent ?? defaultSettings.riskPercent),
      maxDailyLoss: Number(parsed.maxDailyLoss ?? defaultSettings.maxDailyLoss),
      serverUrl: String(parsed.serverUrl ?? defaultSettings.serverUrl),
      refreshInterval: Number(parsed.refreshInterval ?? defaultSettings.refreshInterval),
    };
  } catch {
    return defaultSettings;
  }
}

async function saveSettings(settings: Settings): Promise<void> {
  await AsyncStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
}

async function readWatchlist(): Promise<string[]> {
  try {
    const raw = await AsyncStorage.getItem(WATCHLIST_KEY);
    if (!raw) {
      return ['AAPL', 'MSFT'];
    }

    const parsed = JSON.parse(raw) as string[];
    return parsed.map((ticker) => normalizeTicker(ticker)).filter(Boolean);
  } catch {
    return ['AAPL', 'MSFT'];
  }
}

async function saveWatchlist(values: string[]): Promise<void> {
  await AsyncStorage.setItem(WATCHLIST_KEY, JSON.stringify(values));
}

async function readHistory(): Promise<BriefingRecord[]> {
  try {
    const raw = await AsyncStorage.getItem(HISTORY_KEY);
    if (!raw) {
      return [];
    }

    const parsed: unknown = JSON.parse(raw);
    const validRecords = Array.isArray(parsed) ? parsed.filter(isValidBriefingRecord).slice(0, 10) : [];
    if (!Array.isArray(parsed) || validRecords.length !== parsed.length) {
      await AsyncStorage.setItem(HISTORY_KEY, JSON.stringify(validRecords));
    }
    return validRecords;
  } catch {
    return [];
  }
}

async function saveHistory(values: BriefingRecord[]): Promise<void> {
  await AsyncStorage.setItem(HISTORY_KEY, JSON.stringify(values));
}

function validateSettings(value: Settings): Settings {
  const normalizedServerUrl = normalizeServerUrl(value.serverUrl ?? '');

  return {
    accountSize: Number.isFinite(value.accountSize) && value.accountSize > 0 ? value.accountSize : defaultSettings.accountSize,
    riskPercent: Number.isFinite(value.riskPercent) && value.riskPercent > 0 ? value.riskPercent : defaultSettings.riskPercent,
    maxDailyLoss: Number.isFinite(value.maxDailyLoss) && value.maxDailyLoss >= 0 ? value.maxDailyLoss : defaultSettings.maxDailyLoss,
    serverUrl: normalizedServerUrl,
    refreshInterval: Number.isFinite(value.refreshInterval) && value.refreshInterval > 0 ? value.refreshInterval : defaultSettings.refreshInterval,
  };
}

function BriefingScreen(): React.ReactElement {
  const [settings, setSettings] = useState<Settings>(defaultSettings);
  const [watchlist, setWatchlist] = useState<string[]>(['AAPL']);
  const [history, setHistory] = useState<BriefingRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [token, setToken] = useState('');

  useEffect(() => {
    void (async (): Promise<void> => {
      const nextSettings = await readSettings();
      setSettings(nextSettings);
      setWatchlist(await readWatchlist());
      setHistory(await readHistory());
      setToken((await SecureStore.getItemAsync(TOKEN_KEY)) ?? '');
    })();
  }, []);

  const requestBriefing = async (): Promise<void> => {
    if (watchlist.length === 0) {
      setError('Add a ticker to the watchlist first.');
      return;
    }

    setLoading(true);
    setError('');

    try {
      const baseUrl = normalizeServerUrl(settings.serverUrl);
      if (!baseUrl) {
        throw new Error('Set a valid https server URL in Settings before requesting a briefing.');
      }

      const url = `${baseUrl}/api/briefing`;
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-shared-app-token': token,
        },
        body: JSON.stringify({
          symbol: watchlist[0],
          timeframe: '1D',
          asks: [{ label: 'Trend', value: 'Monitor' }],
          notes: 'Requested from Market Coach mobile app.',
          style: 'balanced',
        }),
      });

      const body: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        const serverError = typeof body === 'object' && body !== null && 'error' in body && typeof body.error === 'string'
          ? body.error
          : `The briefing request failed (${response.status}).`;
        throw new Error(serverError);
      }

      if (!isValidBriefingResponse(body)) {
        throw new Error('The server returned an invalid or empty briefing. Nothing was saved.');
      }

      const nextRecord: BriefingRecord = {
        id: String(Date.now()),
        symbol: body.summary.symbol,
        summary: body.summary.summary,
        disclaimer: body.model.disclaimer,
        setups: body.model.setups,
        timestamp: new Date().toISOString(),
      };

      const updatedHistory = [nextRecord, ...history].slice(0, 10);
      await saveHistory(updatedHistory);
      setHistory(updatedHistory);
    } catch (caughtError) {
      setError(caughtError instanceof Error ? caughtError.message : 'Unable to load a briefing.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <ScrollView contentContainerStyle={styles.page}>
      <Text style={styles.title}>Briefing</Text>
      <Text style={styles.subtitle}>Watchlist: {watchlist.join(', ') || 'None'}</Text>
      <Button title={loading ? 'Loading...' : 'Request briefing'} onPress={requestBriefing} disabled={loading} />
      {error ? <Text style={styles.error}>{error}</Text> : null}
      <View style={styles.cardList}>
        {history.length === 0 ? (
          <Text style={styles.empty}>No saved briefings yet.</Text>
        ) : (
          history.map((item) => (
            <View key={item.id} style={styles.card}>
              <Text style={styles.cardTitle}>{item.symbol}</Text>
              <Text style={styles.cardMeta}>{new Date(item.timestamp).toLocaleString()}</Text>
              <Text>{item.summary}</Text>
              <View style={styles.divider} />
              {item.setups.map((setup, index) => (
                <View key={`${item.id}-${index}`} style={styles.setupBlock}>
                  <Text style={styles.setupTitle}>{setup.ticker} — {setup.direction}</Text>
                  <Text>Entry zone: {setup.entryZone.low}–{setup.entryZone.high}</Text>
                  <Text>Stop: {setup.stopPrice}</Text>
                  <Text>Targets: {setup.targets.join(', ')}</Text>
                  <Text>R:R: {setup.rewardToRisk}</Text>
                  <Text>Reasoning: {setup.reasoning}</Text>
                  <Text>Data: {setup.dataPoints.join(' | ')}</Text>
                </View>
              ))}
              <Text style={styles.disclaimer}>{item.disclaimer}</Text>
            </View>
          ))
        )}
      </View>
    </ScrollView>
  );
}

function LiveScreen(): React.ReactElement {
  const [settings, setSettings] = useState<Settings>(defaultSettings);
  const [watchlist, setWatchlist] = useState<string[]>(['AAPL']);
  const [token, setToken] = useState('');
  const [quotes, setQuotes] = useState<Record<string, Quote>>({});
  const [dataFreshness, setDataFreshness] = useState<string>('No data');
  const [autoCoachEnabled, setAutoCoachEnabled] = useState(false);

  useEffect(() => {
    void (async (): Promise<void> => {
      setSettings(await readSettings());
      setWatchlist(await readWatchlist());
      setToken((await SecureStore.getItemAsync(TOKEN_KEY)) ?? '');
    })();
  }, []);

  useEffect(() => {
    if (watchlist.length === 0) {
      return;
    }

    const refresh = async (): Promise<void> => {
      const baseUrl = normalizeServerUrl(settings.serverUrl);
      if (!baseUrl) {
        setDataFreshness('Server not configured');
        return;
      }

      const nextQuotes: Record<string, Quote> = {};
      for (const symbol of watchlist) {
        try {
          const response = await fetch(`${baseUrl}/api/market/quote?symbol=${symbol}`, {
            headers: { 'x-shared-app-token': token },
          });
          const payload = (await response.json().catch(() => ({}))) as Partial<Quote> & { symbol?: string };
          nextQuotes[symbol] = {
            symbol: payload.symbol ?? symbol,
            bid: Number(payload.bid ?? 0),
            ask: Number(payload.ask ?? 0),
            last: Number(payload.last ?? 0),
            timestamp: payload.timestamp ?? new Date().toISOString(),
          };
        } catch {
          nextQuotes[symbol] = {
            symbol,
            bid: 0,
            ask: 0,
            last: 0,
            timestamp: new Date().toISOString(),
          };
        }
      }

      setQuotes(nextQuotes);
      setDataFreshness(new Date().toLocaleTimeString());
    };

    void refresh();
    const timer = setInterval(() => {
      void refresh();
    }, settings.refreshInterval * 1000);

    return () => clearInterval(timer);
  }, [settings, token, watchlist]);

  useEffect(() => {
    if (!autoCoachEnabled) {
      return;
    }

    const timer = setInterval(() => {
      Alert.alert('Auto-coach', 'The app would request a new coach response on the configured interval.');
    }, Math.max(10_000, settings.refreshInterval * 1000));

    return () => clearInterval(timer);
  }, [autoCoachEnabled, settings.refreshInterval]);

  const delayed = Date.now() - Date.parse(dataFreshness || new Date().toISOString()) > settings.refreshInterval * 2 * 1000;

  return (
    <ScrollView contentContainerStyle={styles.page}>
      <Text style={styles.title}>Live</Text>
      <Text style={styles.subtitle}>Freshness: {dataFreshness}</Text>
      {delayed ? <Text style={styles.alert}>Data is delayed or the connection dropped.</Text> : <Text style={styles.ok}>Data is current.</Text>}
      <View style={styles.row}>
        <Text>Auto-coach</Text>
        <Switch value={autoCoachEnabled} onValueChange={setAutoCoachEnabled} />
      </View>
      <View style={styles.quoteList}>
        {watchlist.map((symbol) => {
          const quote = quotes[symbol] ?? { symbol, bid: 0, ask: 0, last: 0, timestamp: new Date().toISOString() };
          return (
            <View key={symbol} style={styles.card}>
              <Text style={styles.cardTitle}>{symbol}</Text>
              <Text>Bid: {quote.bid}</Text>
              <Text>Ask: {quote.ask}</Text>
              <Text>Last: {quote.last}</Text>
              <Text>Updated: {new Date(quote.timestamp).toLocaleTimeString()}</Text>
            </View>
          );
        })}
      </View>
    </ScrollView>
  );
}

function WatchlistScreen(): React.ReactElement {
  const [watchlist, setWatchlist] = useState<string[]>(['AAPL', 'MSFT']);
  const [draft, setDraft] = useState('');

  useEffect(() => {
    void (async (): Promise<void> => {
      setWatchlist(await readWatchlist());
    })();
  }, []);

  const addTicker = async (): Promise<void> => {
    const clean = normalizeTicker(draft);
    if (!clean || watchlist.includes(clean)) {
      return;
    }

    const nextList = [...watchlist, clean];
    setWatchlist(nextList);
    setDraft('');
    await saveWatchlist(nextList);
  };

  const removeTicker = async (symbol: string): Promise<void> => {
    const nextList = watchlist.filter((item) => item !== symbol);
    setWatchlist(nextList);
    await saveWatchlist(nextList);
  };

  return (
    <ScrollView contentContainerStyle={styles.page}>
      <Text style={styles.title}>Watchlist</Text>
      <View style={styles.inputRow}>
        <TextInput
          value={draft}
          placeholder="Ticker"
          autoCapitalize="characters"
          style={styles.input}
          onChangeText={setDraft}
        />
        <Button title="Add" onPress={() => { void addTicker(); }} />
      </View>
      <View style={styles.cardList}>
        {watchlist.map((symbol) => (
          <View key={symbol} style={styles.cardRow}>
            <Text>{symbol}</Text>
            <Pressable onPress={() => { void removeTicker(symbol); }}>
              <Text style={styles.deleteText}>Remove</Text>
            </Pressable>
          </View>
        ))}
      </View>
    </ScrollView>
  );
}

function SettingsScreen(): React.ReactElement {
  const [settings, setSettings] = useState<Settings>(defaultSettings);
  const [token, setToken] = useState('');
  const [realizedLoss, setRealizedLoss] = useState('0');
  const [serverUrlInput, setServerUrlInput] = useState('');
  const [serverStatus, setServerStatus] = useState<{ connected: boolean; message: string }>({
    connected: false,
    message: 'Server not connected',
  });

  useEffect(() => {
    void (async (): Promise<void> => {
      const loadedSettings = await readSettings();
      setSettings(loadedSettings);
      setServerUrlInput(loadedSettings.serverUrl);
      setToken((await SecureStore.getItemAsync(TOKEN_KEY)) ?? '');
      setServerStatus(await checkServerHealth(loadedSettings.serverUrl));
    })();
  }, []);

  const saveActiveSettings = async (nextSettings: Settings): Promise<void> => {
    const validated = validateSettings(nextSettings);
    setSettings(validated);
    setServerUrlInput(validated.serverUrl);
    await saveSettings(validated);
    setServerStatus(await checkServerHealth(validated.serverUrl));
  };

  const persistServerUrl = async (): Promise<void> => {
    const validated = validateSettings({ ...settings, serverUrl: serverUrlInput });
    setSettings(validated);
    setServerUrlInput(validated.serverUrl);
    await saveSettings(validated);
    setServerStatus(await checkServerHealth(validated.serverUrl));
  };

  const saveToken = async (): Promise<void> => {
    await SecureStore.setItemAsync(TOKEN_KEY, token);
  };

  const lossWarning = Number(realizedLoss || 0) > settings.maxDailyLoss;

  return (
    <ScrollView contentContainerStyle={styles.page}>
      <Text style={styles.title}>Settings</Text>
      <Text style={serverStatus.connected ? styles.ok : styles.alert}>Server {serverStatus.connected ? 'connected' : 'not connected'}</Text>
      <Text style={styles.subtitle}>{serverStatus.message}</Text>
      <View style={styles.form}>
        <Text>Account size</Text>
        <TextInput value={String(settings.accountSize)} keyboardType="numeric" style={styles.input} onChangeText={(value) => { void saveActiveSettings({ ...settings, accountSize: Number(value) || 0 }); }} />
        <Text>Risk % per trade</Text>
        <TextInput value={String(settings.riskPercent)} keyboardType="decimal-pad" style={styles.input} onChangeText={(value) => { void saveActiveSettings({ ...settings, riskPercent: Number(value) || 0 }); }} />
        <Text>Max daily loss</Text>
        <TextInput value={String(settings.maxDailyLoss)} keyboardType="numeric" style={styles.input} onChangeText={(value) => { void saveActiveSettings({ ...settings, maxDailyLoss: Number(value) || 0 }); }} />
        <Text>Server URL (https only)</Text>
        <TextInput
          value={serverUrlInput}
          autoCapitalize="none"
          autoCorrect={false}
          placeholder="https://your-render-url.onrender.com"
          style={styles.input}
          onChangeText={setServerUrlInput}
          onBlur={() => { void persistServerUrl(); }}
          onSubmitEditing={() => { void persistServerUrl(); }}
        />
        <Text>Refresh interval (seconds)</Text>
        <TextInput value={String(settings.refreshInterval)} keyboardType="numeric" style={styles.input} onChangeText={(value) => { void saveActiveSettings({ ...settings, refreshInterval: Number(value) || 0 }); }} />
        <Text>App token</Text>
        <TextInput value={token} secureTextEntry style={styles.input} onChangeText={setToken} onSubmitEditing={() => { void saveToken(); }} />
        <Button title="Save app token" onPress={() => { void saveToken(); }} />
        <Text>Realized loss today</Text>
        <TextInput value={realizedLoss} keyboardType="numeric" style={styles.input} onChangeText={setRealizedLoss} />
        {lossWarning ? <Text style={styles.alert}>Daily loss limit reached: ${Number(realizedLoss || 0)} exceeds ${settings.maxDailyLoss}.</Text> : null}
      </View>
    </ScrollView>
  );
}

function CameraScreen(): React.ReactElement {
  const [permission, requestPermission] = useCameraPermissions();
  const [active, setActive] = useState(false);
  const cameraRef = useRef<CameraView | null>(null);
  const [captured, setCaptured] = useState<string>('');

  useEffect(() => {
    void (async (): Promise<void> => {
      if (!permission) {
        await requestPermission();
      }
    })();
  }, [permission, requestPermission]);

  const handleCapture = async (): Promise<void> => {
    if (!cameraRef.current) {
      return;
    }

    const photo = await cameraRef.current.takePictureAsync({ quality: 0.5, base64: true, exif: false });
    setCaptured(photo?.base64 ? 'Frame captured and ready to attach.' : 'Camera capture completed.');
  };

  if (!permission || permission.status !== 'granted') {
    return (
      <View style={styles.page}>
        <Text style={styles.title}>Camera</Text>
        <Text style={styles.subtitle}>Camera access is required to capture optional chart images.</Text>
        <Button title="Allow camera" onPress={() => { void requestPermission(); }} />
      </View>
    );
  }

  return (
    <View style={styles.cameraContainer}>
      <Text style={styles.title}>Camera</Text>
      <Text style={styles.subtitle}>{active ? 'Camera is active' : 'Camera is idle'}</Text>
      <CameraView ref={cameraRef} style={styles.camera} />
      <View style={styles.row}>
        <Button title={active ? 'Stop camera' : 'Start camera'} onPress={() => setActive((current) => !current)} />
        <Button title="Capture" onPress={() => { void handleCapture(); }} />
      </View>
      {captured ? <Text style={styles.ok}>{captured}</Text> : null}
    </View>
  );
}

export default function App(): React.ReactElement {
  return (
    <>
      <StatusBar style="dark" />
      <NavigationContainer>
        <Tab.Navigator>
          <Tab.Screen name="Analyze Data" component={BriefingScreen} />
          <Tab.Screen name="Reports" component={LiveScreen} />
          <Tab.Screen name="My Picks" component={WatchlistScreen} />
          <Tab.Screen name="Settings" component={SettingsScreen} />
          <Tab.Screen name="My Coach" component={CameraScreen} />
        </Tab.Navigator>
      </NavigationContainer>
    </>
  );
}

const styles = StyleSheet.create({
  page: {
    flexGrow: 1,
    padding: 16,
    backgroundColor: NAVY,
  },
  title: {
    fontSize: 28,
    fontWeight: '700',
    color: TEXT_PRIMARY,
    marginBottom: 8,
  },
  subtitle: {
    fontSize: 14,
    color: TEXT_SECONDARY,
    marginBottom: 12,
  },
  inputRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 12,
  },
  input: {
    borderWidth: 1,
    borderColor: '#374151',
    borderRadius: 8,
    paddingHorizontal: 12,
    backgroundColor: NAVY_CARD,
    color: TEXT_PRIMARY,
    marginBottom: 12,
    minHeight: 44,
  },
  form: {
    gap: 8,
  },
  cardList: {
    gap: 12,
    marginTop: 12,
  },
  card: {
    backgroundColor: NAVY_CARD,
    borderRadius: 16,
    padding: 16,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 8,
    elevation: 2,
  },
  cardTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: TEXT_PRIMARY,
    marginBottom: 4,
  },
  cardMeta: {
    color: TEXT_SECONDARY,
    marginBottom: 8,
  },
  divider: {
    height: 1,
    backgroundColor: '#374151',
    marginVertical: 8,
  },
  disclaimer: {
    marginTop: 12,
    fontWeight: '600',
    color: '#6b7280',
  },
  setupBlock: {
    marginBottom: 8,
  },
  setupTitle: {
    fontWeight: '700',
    marginBottom: 4,
  },
  empty: {
    color: TEXT_SECONDARY,
  },
  alert: {
    color: '#ef4444',
    backgroundColor: '#fee2e2',
    padding: 10,
    borderRadius: 8,
    marginVertical: 8,
  },
  ok: {
    color: '#059669',
    backgroundColor: '#d1fae5',
    padding: 10,
    borderRadius: 8,
    marginVertical: 8,
  },
  error: {
    color: '#ef4444',
    marginTop: 8,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  quoteList: {
    gap: 12,
  },
  cardRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: NAVY_CARD,
    padding: 12,
    borderRadius: 12,
    marginBottom: 12,
  },
  deleteText: {
    color: '#b91c1c',
    fontWeight: '700',
  },
  cameraContainer: {
    flex: 1,
    backgroundColor: '#f8fafc',
    padding: 16,
  },
  camera: {
    flex: 1,
    minHeight: 300,
    borderRadius: 16,
    overflow: 'hidden',
    marginVertical: 12,
  },
});
