import { useState } from "react";
import { Alert, Pressable, StyleSheet, Switch, Text, View } from "react-native";
import { Card } from "@/components/card";
import { CODE_LENGTH, CodeInput } from "@/components/code-input";
import { TextField } from "@/components/text-field";
import { PrimaryButton } from "@/components/primary-button";
import { apiFetch } from "@/lib/api";
import { isValidCui, normalizeCui, type Company } from "@ocrinvoice/shared";
import { useProfile } from "@/lib/profile-context";
import { showServerUnavailable, showTooManyAttempts } from "@/lib/alerts";
import { colors, radius, spacing, typography } from "@/constants/theme";
import { useT } from "@/i18n";

type CompanyFormProps = {
  submitTitle: string;
  onSaved: (company: Company) => void;
};

type Step = "cui" | "create" | "join";

export function CompanyForm({ submitTitle, onSaved }: CompanyFormProps) {
  const t = useT();
  const { setCompany, reload } = useProfile();
  const [step, setStep] = useState<Step>("cui");
  const [cui, setCui] = useState("");
  const [existingCompanyName, setExistingCompanyName] = useState<string | undefined>(undefined);
  const [inviteCode, setInviteCode] = useState("");
  const [name, setName] = useState("");
  const [address, setAddress] = useState("");
  const [registrationNumber, setRegistrationNumber] = useState("");
  const [vatPayer, setVatPayer] = useState(false);
  const [loading, setLoading] = useState(false);

  const cuiValid = isValidCui(cui);
  const showCuiError = cui.trim().length > 0 && !cuiValid;
  const canCreate = cuiValid && name.trim().length > 0 && address.trim().length > 0;

  function resetToCui() {
    setStep("cui");
    setInviteCode("");
    setExistingCompanyName(undefined);
  }

  async function handleCheckCui() {
    setLoading(true);
    try {
      const response = await apiFetch(`/api/company/lookup?cui=${encodeURIComponent(cui.trim())}`);
      if (!response.ok) {
        const data = await response.json().catch(() => null);
        if (data?.code === "INVALID_CUI") {
          Alert.alert(t.company.cuiInvalidTitle, t.company.cuiInvalidRetry);
        } else {
          Alert.alert(t.company.lookupFailedTitle, t.common.tryAgain);
        }
        return;
      }
      const data = await response.json();
      if (data.exists) {
        setExistingCompanyName(typeof data.companyName === "string" ? data.companyName : undefined);
        setInviteCode("");
        setStep("join");
      } else {
        setStep("create");
      }
    } catch {
      showServerUnavailable();
    } finally {
      setLoading(false);
    }
  }

  async function handleCreate() {
    setLoading(true);
    try {
      const response = await apiFetch("/api/company", {
        method: "POST",
        body: JSON.stringify({
          cui,
          name: name.trim(),
          address: address.trim(),
          registrationNumber: registrationNumber.trim(),
          vatPayer,
        }),
      });
      if (response.status === 409) {
        const data = await response.json().catch(() => null);
        if (data?.code === "COMPANY_CUI_ALREADY_EXISTS") {
          setExistingCompanyName(typeof data.companyName === "string" ? data.companyName : undefined);
          setInviteCode("");
          setStep("join");
          return;
        }
        await reload();
        return;
      }
      if (!response.ok) {
        const data = await response.json().catch(() => null);
        if (data?.code === "INVALID_CUI") {
          Alert.alert(t.company.cuiInvalidTitle, t.company.cuiInvalidRetry);
        } else {
          Alert.alert(t.company.saveFailedTitle, t.common.checkDataAndRetry);
        }
        return;
      }
      const data = await response.json();
      setCompany(data.company);
      onSaved(data.company);
    } catch {
      showServerUnavailable();
    } finally {
      setLoading(false);
    }
  }

  async function handleJoin() {
    setLoading(true);
    try {
      const response = await apiFetch("/api/company/join", {
        method: "POST",
        body: JSON.stringify({ cui, code: inviteCode }),
      });
      if (response.status === 409) {
        await reload();
        return;
      }
      if (response.status === 429) {
        setInviteCode("");
        showTooManyAttempts();
        return;
      }
      if (!response.ok) {
        setInviteCode("");
        const data = await response.json().catch(() => null);
        if (data?.code === "INVITE_CODE_EXPIRED") {
          Alert.alert(t.company.inviteExpiredTitle, t.company.inviteExpired);
        } else if (data?.code === "INVITE_CODE_USED") {
          Alert.alert(t.company.inviteUsedTitle, t.company.inviteUsed);
        } else if (data?.code === "INVALID_INVITE_CODE") {
          Alert.alert(t.company.inviteWrongTitle, t.company.inviteWrong);
        } else {
          Alert.alert(t.company.joinFailedTitle, t.common.tryAgain);
        }
        return;
      }
      const data = await response.json();
      setCompany(data.company);
      onSaved(data.company);
    } catch {
      showServerUnavailable();
    } finally {
      setLoading(false);
    }
  }

  if (step === "cui") {
    return (
      <Card>
        <View style={styles.field}>
          <TextField
            label={t.company.cui}
            value={cui}
            onChangeText={setCui}
            placeholder="RO12345678"
            autoCapitalize="characters"
            autoCorrect={false}
            maxLength={14}
          />
          {showCuiError ? <Text style={styles.error}>{t.company.cuiInvalid}</Text> : null}
        </View>
        <PrimaryButton title={t.common.continue} onPress={handleCheckCui} disabled={!cuiValid} loading={loading} />
      </Card>
    );
  }

  if (step === "join") {
    return (
      <Card>
        <View style={styles.notice}>
          <Text style={styles.noticeTitle}>{t.company.existsTitle}</Text>
          <Text style={styles.noticeText}>{t.company.existsSubtitle(existingCompanyName)}</Text>
        </View>
        <View style={styles.field}>
          <Text style={styles.codeLabel}>{t.company.inviteCodeLabel}</Text>
          <CodeInput value={inviteCode} onChangeText={setInviteCode} editable={!loading} />
        </View>
        <PrimaryButton
          title={t.company.joinSubmit}
          onPress={handleJoin}
          disabled={inviteCode.length !== CODE_LENGTH}
          loading={loading}
        />
        <Pressable accessibilityRole="button" onPress={resetToCui} disabled={loading}>
          <Text style={styles.changeLink}>{t.company.changeCui}</Text>
        </Pressable>
      </Card>
    );
  }

  return (
    <Card>
      <View style={styles.cuiSummary}>
        <Text style={styles.cuiValue}>{`${t.company.cui}: ${normalizeCui(cui)}`}</Text>
        <Pressable accessibilityRole="button" onPress={resetToCui} disabled={loading}>
          <Text style={styles.changeLink}>{t.company.changeCui}</Text>
        </Pressable>
      </View>
      <TextField
        label={t.company.name}
        value={name}
        onChangeText={setName}
        placeholder={t.company.namePlaceholder}
        maxLength={200}
      />
      <TextField
        label={t.company.address}
        value={address}
        onChangeText={setAddress}
        placeholder={t.company.addressPlaceholder}
        maxLength={300}
      />
      <TextField
        label={t.company.registrationNumber}
        value={registrationNumber}
        onChangeText={setRegistrationNumber}
        placeholder="J40/1234/2020"
        autoCapitalize="characters"
        autoCorrect={false}
        maxLength={30}
      />
      <View style={styles.switchRow}>
        <Text style={styles.switchLabel}>{t.company.vatPayer}</Text>
        <Switch
          value={vatPayer}
          onValueChange={setVatPayer}
          trackColor={{ false: colors.borderStrong, true: colors.primary }}
          thumbColor={colors.white}
        />
      </View>
      <PrimaryButton title={submitTitle} onPress={handleCreate} disabled={!canCreate} loading={loading} />
    </Card>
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
  notice: {
    padding: spacing.md,
    borderRadius: radius.base,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.background,
    gap: spacing.xs,
  },
  noticeTitle: {
    ...typography.headlineSm,
    color: colors.textPrimary,
  },
  noticeText: {
    ...typography.bodyMd,
    color: colors.textSecondary,
  },
  codeLabel: {
    ...typography.label,
    color: colors.textBody,
  },
  cuiSummary: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.sm,
  },
  cuiValue: {
    ...typography.label,
    color: colors.textPrimary,
  },
  changeLink: {
    ...typography.label,
    color: colors.primary,
    textAlign: "center",
  },
  switchRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  switchLabel: {
    ...typography.label,
    color: colors.textBody,
  },
});
