import { useState } from "react";
import { Alert, StyleSheet, Text, View } from "react-native";
import { router } from "expo-router";
import { Screen } from "@/components/screen";
import { Card } from "@/components/card";
import { TextField } from "@/components/text-field";
import { PrimaryButton } from "@/components/primary-button";
import { SuccessMessage } from "@/components/success-message";
import { BackLink } from "@/components/back-link";
import { apiFetch } from "@/lib/api";
import { isValidEmail } from "@/lib/validation";
import { useProfile } from "@/lib/profile-context";
import { showServerUnavailable, showTooManyAttempts } from "@/lib/alerts";
import { colors, spacing, typography } from "@/constants/theme";
import { useT } from "@/i18n";

/**
 * CA-21.6 / CA-21.9: lets a company administrator invite a colleague by email with a one-time code.
 */
export default function InviteMemberScreen() {
  const t = useT();
  const { company } = useProfile();
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);

  const trimmed = email.trim();
  const valid = isValidEmail(trimmed);
  const showEmailError = trimmed.length > 0 && !valid;

  async function handleSend() {
    setLoading(true);
    try {
      const response = await apiFetch("/api/company/invitations", {
        method: "POST",
        body: JSON.stringify({ email: trimmed }),
      });
      if (response.status === 429) {
        showTooManyAttempts();
        return;
      }
      if (response.status === 403) {
        Alert.alert(t.invite.forbiddenTitle, t.invite.forbidden);
        return;
      }
      if (!response.ok) {
        const data = await response.json().catch(() => null);
        if (data?.code === "ALREADY_A_MEMBER") {
          Alert.alert(t.invite.alreadyMemberTitle, t.invite.alreadyMember);
        } else if (data?.code === "CANNOT_INVITE_SELF") {
          Alert.alert(t.invite.selfTitle, t.invite.self);
        } else {
          Alert.alert(t.invite.failedTitle, t.common.tryAgain);
        }
        return;
      }
      setSentTo(trimmed.toLowerCase());
    } catch {
      showServerUnavailable();
    } finally {
      setLoading(false);
    }
  }

  if (sentTo && company) {
    return (
      <SuccessMessage
        title={t.invite.sentTitle}
        message={t.invite.sentMessage(sentTo, company.name)}
        buttonTitle={t.invite.backToAccount}
        onPress={() => router.back()}
      />
    );
  }

  return (
    <Screen title={t.invite.title} subtitle={company ? t.invite.subtitle(company.name) : undefined}>
      <Card>
        <View style={styles.field}>
          <TextField
            label={t.invite.emailLabel}
            value={email}
            onChangeText={setEmail}
            placeholder={t.common.emailPlaceholder}
            keyboardType="email-address"
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="email"
            textContentType="emailAddress"
            maxLength={254}
          />
          {showEmailError ? <Text style={styles.error}>{t.invite.emailInvalid}</Text> : null}
        </View>
        <PrimaryButton title={t.invite.submit} onPress={handleSend} disabled={!valid} loading={loading} />
      </Card>
      <BackLink>{t.common.back}</BackLink>
    </Screen>
  );
}

const styles = StyleSheet.create({
  field: {
    gap: spacing.xs,
  },
  error: {
    ...typography.bodySm,
    color: colors.error,
  },
});
