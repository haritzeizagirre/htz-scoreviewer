import React, { useEffect, useState } from 'react';
import {
  View,
  Text,
  ScrollView,
  TouchableOpacity,
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  StyleSheet,
} from 'react-native';
import Wifi from 'lucide-react-native/icons/wifi';
import CheckCircle2 from 'lucide-react-native/icons/circle-check-big';
import AlertCircle from 'lucide-react-native/icons/circle-alert';
import Eye from 'lucide-react-native/icons/eye';
import EyeOff from 'lucide-react-native/icons/eye-off';
import { ScoreService } from '../services/scoreService';
import { HtzButton, HtzCard, HtzInput, htzTokens } from './htz';

export interface ApiSettingsViewProps {
  pandaToken: string;
  footballToken: string;
  appVersion: string;
  onSaveTokens: (pandaToken: string, footballToken: string) => Promise<void> | void;
}

type TestResult = { success: boolean; message: string; count?: number } | null;

/**
 * Pestaña de configuración y diagnóstico de claves API (PandaScore y Football-Data).
 */
export const ApiSettingsView: React.FC<ApiSettingsViewProps> = ({
  pandaToken,
  footballToken,
  appVersion,
  onSaveTokens,
}) => {
  const [pandaTokenDraft, setPandaTokenDraft] = useState(pandaToken);
  const [footballTokenDraft, setFootballTokenDraft] = useState(footballToken);
  const [showPandaToken, setShowPandaToken] = useState(false);
  const [showFootballToken, setShowFootballToken] = useState(false);
  const [testingPanda, setTestingPanda] = useState(false);
  const [pandaTestResult, setPandaTestResult] = useState<TestResult>(null);
  const [testingFootball, setTestingFootball] = useState(false);
  const [footballTestResult, setFootballTestResult] = useState<TestResult>(null);

  useEffect(() => {
    setPandaTokenDraft(pandaToken);
  }, [pandaToken]);

  useEffect(() => {
    setFootballTokenDraft(footballToken);
  }, [footballToken]);

  const handleTestPanda = async () => {
    setTestingPanda(true);
    setPandaTestResult(null);
    try {
      const result = await ScoreService.testPandaScore(pandaTokenDraft.trim());
      setPandaTestResult(result);
    } catch (err: any) {
      setPandaTestResult({ success: false, message: err?.message || 'Error inesperado' });
    } finally {
      setTestingPanda(false);
    }
  };

  const handleTestFootball = async () => {
    setTestingFootball(true);
    setFootballTestResult(null);
    try {
      const result = await ScoreService.testFootball(footballTokenDraft.trim());
      setFootballTestResult(result);
    } catch (err: any) {
      setFootballTestResult({ success: false, message: err?.message || 'Error inesperado' });
    } finally {
      setTestingFootball(false);
    }
  };

  const handleSave = async () => {
    const cleanPanda = pandaTokenDraft.trim();
    const cleanFootball = footballTokenDraft.trim();
    setPandaTokenDraft(cleanPanda);
    setFootballTokenDraft(cleanFootball);
    await onSaveTokens(cleanPanda, cleanFootball);
  };

  return (
    <KeyboardAvoidingView
      style={styles.apiScroll}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
    >
    <ScrollView
      style={styles.apiScroll}
      contentContainerStyle={styles.apiContent}
      keyboardShouldPersistTaps="handled"
    >
      <Text style={styles.apiSectionTitle}>Conexiones API</Text>
      <Text style={styles.apiSectionDesc}>
        Claves para marcadores en vivo en la app y Amazfit GTR 3.
      </Text>

      {/* PandaScore Card */}
      <HtzCard elevated style={styles.apiCard}>
        <View style={styles.apiHeaderRow}>
          <Text style={styles.apiCardTitle}>PandaScore (Esports)</Text>
          <Text style={styles.apiCardSubtitle}>LoL, CS2, Valorant, R6, Dota 2</Text>
        </View>

        <HtzInput
          label="Token de Acceso PandaScore:"
          value={pandaTokenDraft}
          onChangeText={(val) => {
            setPandaTokenDraft(val);
            setPandaTestResult(null);
          }}
          placeholder="Pega aquí tu clave token de PandaScore"
          autoCapitalize="none"
          autoCorrect={false}
          spellCheck={false}
          autoComplete="off"
          secureTextEntry={!showPandaToken}
          rightAccessory={
            <TouchableOpacity
              onPress={() => setShowPandaToken((v) => !v)}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              accessibilityRole="button"
              accessibilityLabel={
                showPandaToken ? 'Ocultar token de PandaScore' : 'Mostrar token de PandaScore'
              }
            >
              {showPandaToken ? (
                <EyeOff size={16} color={htzTokens.colors.outline} />
              ) : (
                <Eye size={16} color={htzTokens.colors.outline} />
              )}
            </TouchableOpacity>
          }
        />
        <Text style={styles.apiHelp}>
          Gratuita en pandascore.co (Plan Hobbyist).
        </Text>

        <View style={styles.testRow}>
          <HtzButton
            variant="secondary"
            size="sm"
            onPress={handleTestPanda}
            disabled={testingPanda}
            icon={
              testingPanda ? (
                <ActivityIndicator size="small" color={htzTokens.colors.primary} />
              ) : (
                <Wifi size={14} color={htzTokens.colors.onSurface} />
              )
            }
          >
            {testingPanda ? 'Probando...' : 'Probar Conexión'}
          </HtzButton>

          {pandaTestResult && (
            <View
              style={[
                styles.resultBadge,
                pandaTestResult.success ? styles.resultSuccess : styles.resultError,
              ]}
            >
              {pandaTestResult.success ? (
                <CheckCircle2 size={14} color={htzTokens.colors.inversePrimary} />
              ) : (
                <AlertCircle size={14} color={htzTokens.colors.error} />
              )}
              <Text
                style={[
                  styles.resultText,
                  pandaTestResult.success ? styles.resultTextSuccess : styles.resultTextError,
                ]}
              >
                {pandaTestResult.message}
              </Text>
            </View>
          )}
        </View>
      </HtzCard>

      <View style={{ height: 16 }} />

      {/* Football-Data Card */}
      <HtzCard elevated style={styles.apiCard}>
        <View style={styles.apiHeaderRow}>
          <Text style={styles.apiCardTitle}>Football-Data.org (Fútbol)</Text>
          <Text style={styles.apiCardSubtitle}>LaLiga EA Sports, Champions League, etc.</Text>
        </View>

        <HtzInput
          label="Token Football-Data.org:"
          value={footballTokenDraft}
          onChangeText={(val) => {
            setFootballTokenDraft(val);
            setFootballTestResult(null);
          }}
          placeholder="Pega aquí tu X-Auth-Token de Football-Data"
          autoCapitalize="none"
          autoCorrect={false}
          spellCheck={false}
          autoComplete="off"
          secureTextEntry={!showFootballToken}
          rightAccessory={
            <TouchableOpacity
              onPress={() => setShowFootballToken((v) => !v)}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              accessibilityRole="button"
              accessibilityLabel={
                showFootballToken
                  ? 'Ocultar token de Football-Data'
                  : 'Mostrar token de Football-Data'
              }
            >
              {showFootballToken ? (
                <EyeOff size={16} color={htzTokens.colors.outline} />
              ) : (
                <Eye size={16} color={htzTokens.colors.outline} />
              )}
            </TouchableOpacity>
          }
        />
        <Text style={styles.apiHelp}>
          Gratuita en football-data.org.
        </Text>

        <View style={styles.testRow}>
          <HtzButton
            variant="secondary"
            size="sm"
            onPress={handleTestFootball}
            disabled={testingFootball}
            icon={
              testingFootball ? (
                <ActivityIndicator size="small" color={htzTokens.colors.primary} />
              ) : (
                <Wifi size={14} color={htzTokens.colors.onSurface} />
              )
            }
          >
            {testingFootball ? 'Probando...' : 'Probar Conexión'}
          </HtzButton>

          {footballTestResult && (
            <View
              style={[
                styles.resultBadge,
                footballTestResult.success ? styles.resultSuccess : styles.resultError,
              ]}
            >
              {footballTestResult.success ? (
                <CheckCircle2 size={14} color={htzTokens.colors.inversePrimary} />
              ) : (
                <AlertCircle size={14} color={htzTokens.colors.error} />
              )}
              <Text
                style={[
                  styles.resultText,
                  footballTestResult.success ? styles.resultTextSuccess : styles.resultTextError,
                ]}
              >
                {footballTestResult.message}
              </Text>
            </View>
          )}
        </View>
      </HtzCard>

      <View style={{ height: 24 }} />

      <HtzButton
        variant="primary"
        size="md"
        accessibilityLabel="Guardar y aplicar claves de API"
        icon={<CheckCircle2 size={18} color="#FFFFFF" />}
        onPress={handleSave}
      >
        Guardar y Aplicar Claves
      </HtzButton>
      <Text style={styles.appVersion}>Score Viewer Pro · v{appVersion}</Text>
    </ScrollView>
    </KeyboardAvoidingView>
  );
};

const styles = StyleSheet.create({
  apiScroll: {
    flex: 1,
  },
  apiContent: {
    padding: 16,
    paddingBottom: 40,
  },
  apiSectionTitle: {
    color: htzTokens.colors.onSurface,
    fontSize: 16,
    fontWeight: '700',
    marginBottom: 4,
  },
  apiSectionDesc: {
    color: htzTokens.colors.onSurfaceVariant,
    fontSize: 13,
    lineHeight: 18,
    marginBottom: 16,
  },
  apiCard: {
    padding: 16,
  },
  apiHeaderRow: {
    marginBottom: 12,
  },
  apiCardTitle: {
    color: htzTokens.colors.onSurface,
    fontSize: 15,
    fontWeight: '700',
  },
  apiCardSubtitle: {
    color: htzTokens.colors.outline,
    fontSize: 11,
    marginTop: 2,
  },
  apiHelp: {
    color: htzTokens.colors.outline,
    fontSize: 11,
    marginTop: 6,
    marginBottom: 12,
  },
  testRow: {
    marginTop: 4,
    gap: 8,
  },
  resultBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 6,
    borderWidth: 1,
  },
  resultSuccess: {
    backgroundColor: 'rgba(74, 124, 89, 0.2)',
    borderColor: 'rgba(74, 124, 89, 0.5)',
  },
  resultError: {
    backgroundColor: 'rgba(255, 180, 171, 0.15)',
    borderColor: 'rgba(255, 180, 171, 0.4)',
  },
  resultText: {
    fontSize: 12,
    fontWeight: '600',
    flex: 1,
  },
  resultTextSuccess: {
    color: htzTokens.colors.inversePrimary,
  },
  resultTextError: {
    color: htzTokens.colors.error,
  },
  appVersion: {
    marginTop: 14,
    textAlign: 'center',
    color: htzTokens.colors.outline,
    fontSize: 11,
  },
});
