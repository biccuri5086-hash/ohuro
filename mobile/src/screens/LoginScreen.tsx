// ログインの画面（Issue #137・D-038）。メールアドレスを入れると 6 桁のコードが届き、それを入れるとログインできる。
// パスワードは使わない。「そのメールアドレスにアカウントがあるか」は画面に出さない。
import type { SupabaseClient } from "@supabase/supabase-js";
import { useState } from "react";
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, TextInput } from "react-native";
import { loginErrorMessage, normalizeEmail, normalizeOtpCode } from "../shared/app";

type Step = { kind: "email" } | { kind: "code"; email: string };

export function LoginScreen({ supabase }: { supabase: SupabaseClient }) {
  const [step, setStep] = useState<Step>({ kind: "email" });
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function sendCode() {
    const normalized = normalizeEmail(email);
    if (!normalized) {
      setMessage("メールアドレスの形を確かめてください。");
      return;
    }
    setBusy(true);
    setMessage(null);
    const { error } = await supabase.auth.signInWithOtp({ email: normalized, options: { shouldCreateUser: true } });
    setBusy(false);
    if (error) {
      setMessage(loginErrorMessage("send", error));
      return;
    }
    setCode("");
    setStep({ kind: "code", email: normalized });
    setMessage("メールに届いた 6 桁のコードを入れてください。");
  }

  async function verify(target: string) {
    const token = normalizeOtpCode(code);
    if (!token) {
      setMessage("6 桁の数字を入れてください。");
      return;
    }
    setBusy(true);
    setMessage(null);
    const { error } = await supabase.auth.verifyOtp({ email: target, token, type: "email" });
    setBusy(false);
    if (error) setMessage(loginErrorMessage("verify", error));
    // 成功したときは App の onAuthStateChange が画面を切り替える
  }

  return (
    // キーボードで入力欄とボタンが隠れないようにする
    <KeyboardAvoidingView style={styles.container} behavior={Platform.OS === "ios" ? "padding" : "height"}>
      <Text style={styles.title}>ログイン</Text>
      {step.kind === "email" ? (
        <>
          <Text style={styles.label}>メールアドレス</Text>
          <TextInput
            style={styles.input}
            value={email}
            onChangeText={setEmail}
            autoCapitalize="none"
            autoComplete="email"
            keyboardType="email-address"
            textContentType="emailAddress"
            accessibilityLabel="メールアドレス"
            editable={!busy}
          />
          <Button label="コードを送る" onPress={sendCode} disabled={busy} />
        </>
      ) : (
        <>
          <Text style={styles.label}>{step.email} に届いた 6 桁のコード</Text>
          <TextInput
            style={styles.input}
            value={code}
            onChangeText={setCode}
            keyboardType="number-pad"
            autoComplete="one-time-code"
            textContentType="oneTimeCode"
            maxLength={12}
            accessibilityLabel="6 桁のコード"
            editable={!busy}
          />
          <Button label="ログインする" onPress={() => verify(step.email)} disabled={busy} />
          <Pressable onPress={() => setStep({ kind: "email" })} disabled={busy} accessibilityRole="button">
            <Text style={styles.link}>メールアドレスを入れ直す</Text>
          </Pressable>
        </>
      )}
      {busy && <ActivityIndicator />}
      {message && (
        <Text style={styles.message} accessibilityLiveRegion="polite">
          {message}
        </Text>
      )}
      <Text style={styles.note}>パスワードは使いません。ログインのたびに、メールでコードをお送りします。</Text>
    </KeyboardAvoidingView>
  );
}

export function Button({ label, onPress, disabled }: { label: string; onPress: () => void; disabled?: boolean }) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      style={({ pressed }) => [styles.button, (pressed || disabled) && styles.buttonDim]}
    >
      <Text style={styles.buttonText}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, padding: 24, justifyContent: "center", gap: 12, backgroundColor: "#fff" },
  title: { fontSize: 24, fontWeight: "bold" },
  label: { fontSize: 14, color: "#333" },
  input: { borderWidth: 1, borderColor: "#999", borderRadius: 8, padding: 12, fontSize: 16, minHeight: 48 },
  button: { backgroundColor: "#d9633b", borderRadius: 8, padding: 14, alignItems: "center", minHeight: 48 },
  buttonDim: { opacity: 0.6 },
  buttonText: { color: "#fff", fontSize: 16, fontWeight: "bold" },
  link: { color: "#1a5fb4", textDecorationLine: "underline", paddingVertical: 8 },
  message: { fontSize: 14, color: "#333" },
  note: { fontSize: 12, color: "#555" },
});
