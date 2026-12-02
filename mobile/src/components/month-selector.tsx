import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { isFutureMonth, shiftYearMonth } from "@ocrinvoice/shared";
import { BottomSheet } from "@/components/bottom-sheet";
import { colors, elevation, fonts, radius, spacing, typography } from "@/constants/theme";
import { monthName, useLanguage, useT } from "@/i18n";

const MIN_YEAR = 1900;
const MONTH_ROWS = [
  [0, 1, 2],
  [3, 4, 5],
  [6, 7, 8],
  [9, 10, 11],
] as const;

function capitalize(text: string): string {
  return text ? `${text.charAt(0).toUpperCase()}${text.slice(1)}` : text;
}

type MonthSelectorProps = {
  /** Selected month in "YYYY-MM" format (e.g. "2026-11"). */
  value: string;
  /** Latest selectable month in "YYYY-MM" format (the current month). Future months are disabled. */
  maxMonth: string;
  onChange: (month: string) => void;
  /** "surface" for light screen headers (Statistics); "onCard" for dark teal cards (Home). */
  variant?: "surface" | "onCard";
};

export function MonthSelector({ value, maxMonth, onChange, variant = "surface" }: MonthSelectorProps) {
  const t = useT();
  const { language } = useLanguage();
  const [open, setOpen] = useState(false);
  const onCard = variant === "onCard";

  const selectedYear = Number(value.slice(0, 4));
  const maxYear = Number(maxMonth.slice(0, 4));
  const [pickerYear, setPickerYear] = useState(selectedYear);

  const prevMonth = shiftYearMonth(value, -1);
  const nextMonth = shiftYearMonth(value, 1);
  const canGoPrev = Number(prevMonth.slice(0, 4)) >= MIN_YEAR;
  const canGoNext = !isFutureMonth(nextMonth, maxMonth);

  const formattedLabel = `${capitalize(monthName(value, language))} ${value.slice(0, 4)}`;

  function openPicker() {
    setPickerYear(Math.min(selectedYear, maxYear));
    setOpen(true);
  }

  function handleSelect(candidate: string) {
    if (isFutureMonth(candidate, maxMonth)) {
      return;
    }
    onChange(candidate);
    setOpen(false);
  }

  const canGoPrevYear = pickerYear > MIN_YEAR;
  const canGoNextYear = pickerYear < maxYear;
  const activeIconColor = onCard ? colors.white : colors.primary;
  const disabledIconColor = onCard ? "rgba(255, 255, 255, 0.38)" : colors.borderStrong;
  const chevronDownColor = onCard ? "#CCFBF1" : colors.textSecondary;

  return (
    <>
      <View style={[styles.bar, onCard && styles.barOnCard]} testID="statistics-month-selector">
        <Pressable
          testID="month-selector-prev"
          accessibilityRole="button"
          accessibilityLabel={t.statistics.previousMonth}
          accessibilityState={{ disabled: !canGoPrev }}
          disabled={!canGoPrev}
          onPress={() => {
            if (canGoPrev) {
              onChange(prevMonth);
            }
          }}
          hitSlop={6}
          style={({ pressed }) => [
            styles.navButton,
            !canGoPrev && styles.navButtonDisabled,
            pressed && canGoPrev && styles.pressed,
          ]}
        >
          <Ionicons
            name="chevron-back"
            size={20}
            color={canGoPrev ? activeIconColor : disabledIconColor}
          />
        </Pressable>

        <Pressable
          testID="month-selector-trigger"
          accessibilityRole="button"
          accessibilityLabel={t.statistics.selectMonthLabel(formattedLabel)}
          onPress={openPicker}
          style={({ pressed }) => [
            styles.centerButton,
            pressed && (onCard ? styles.centerButtonPressedOnCard : styles.centerButtonPressed),
          ]}
        >
          <Ionicons name="calendar-outline" size={16} color={activeIconColor} />
          <Text style={[styles.centerLabel, onCard && styles.centerLabelOnCard]} numberOfLines={1}>
            {formattedLabel}
          </Text>
          <Ionicons name="chevron-down" size={15} color={chevronDownColor} />
        </Pressable>

        <Pressable
          testID="month-selector-next"
          accessibilityRole="button"
          accessibilityLabel={t.statistics.nextMonth}
          accessibilityState={{ disabled: !canGoNext }}
          disabled={!canGoNext}
          onPress={() => {
            if (canGoNext) {
              onChange(nextMonth);
            }
          }}
          hitSlop={6}
          style={({ pressed }) => [
            styles.navButton,
            !canGoNext && styles.navButtonDisabled,
            pressed && canGoNext && styles.pressed,
          ]}
        >
          <Ionicons
            name="chevron-forward"
            size={20}
            color={canGoNext ? activeIconColor : disabledIconColor}
          />
        </Pressable>
      </View>

      <BottomSheet visible={open} title={t.statistics.chooseMonth} onClose={() => setOpen(false)}>
        <View style={styles.yearRow}>
          <Pressable
            testID="month-picker-prev-year"
            accessibilityRole="button"
            accessibilityLabel={t.statistics.previousYear}
            accessibilityState={{ disabled: !canGoPrevYear }}
            disabled={!canGoPrevYear}
            onPress={() => setPickerYear((y) => Math.max(MIN_YEAR, y - 1))}
            hitSlop={8}
            style={({ pressed }) => [
              styles.yearArrow,
              !canGoPrevYear && styles.navButtonDisabled,
              pressed && canGoPrevYear && styles.pressed,
            ]}
          >
            <Ionicons
              name="chevron-back"
              size={20}
              color={canGoPrevYear ? colors.primary : colors.borderStrong}
            />
          </Pressable>

          <Text testID="month-picker-year" style={styles.yearText}>
            {pickerYear}
          </Text>

          <Pressable
            testID="month-picker-next-year"
            accessibilityRole="button"
            accessibilityLabel={t.statistics.nextYear}
            accessibilityState={{ disabled: !canGoNextYear }}
            disabled={!canGoNextYear}
            onPress={() => setPickerYear((y) => Math.min(maxYear, y + 1))}
            hitSlop={8}
            style={({ pressed }) => [
              styles.yearArrow,
              !canGoNextYear && styles.navButtonDisabled,
              pressed && canGoNextYear && styles.pressed,
            ]}
          >
            <Ionicons
              name="chevron-forward"
              size={20}
              color={canGoNextYear ? colors.primary : colors.borderStrong}
            />
          </Pressable>
        </View>

        <View style={styles.grid}>
          {MONTH_ROWS.map((row, rowIndex) => (
            <View key={rowIndex} style={styles.gridRow}>
              {row.map((monthIndex) => {
                const candidate = `${String(pickerYear).padStart(4, "0")}-${String(monthIndex + 1).padStart(2, "0")}`;
                const isFuture = isFutureMonth(candidate, maxMonth);
                const isSelected = candidate === value;
                const isCurrent = candidate === maxMonth;
                const label = capitalize(t.dates.monthNames[monthIndex]);

                return (
                  <Pressable
                    key={candidate}
                    testID={`month-option-${candidate}`}
                    accessibilityRole="button"
                    accessibilityLabel={`${label} ${pickerYear}`}
                    accessibilityState={{ selected: isSelected, disabled: isFuture }}
                    disabled={isFuture}
                    onPress={() => handleSelect(candidate)}
                    style={({ pressed }) => [
                      styles.monthCell,
                      isCurrent && !isSelected && styles.monthCellCurrent,
                      isSelected && styles.monthCellSelected,
                      isFuture && styles.monthCellDisabled,
                      pressed && !isFuture && styles.pressed,
                    ]}
                  >
                    <Text
                      numberOfLines={1}
                      adjustsFontSizeToFit
                      style={[
                        styles.monthCellText,
                        isCurrent && !isSelected && styles.monthCellTextCurrent,
                        isSelected && styles.monthCellTextSelected,
                        isFuture && styles.monthCellTextDisabled,
                      ]}
                    >
                      {label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          ))}
        </View>

        {value !== maxMonth && (
          <Pressable
            testID="month-picker-current"
            accessibilityRole="button"
            onPress={() => handleSelect(maxMonth)}
            style={({ pressed }) => [styles.currentMonthButton, pressed && styles.pressed]}
          >
            <Ionicons name="today-outline" size={16} color={colors.primary} />
            <Text style={styles.currentMonthButtonText}>{t.statistics.backToCurrentMonth}</Text>
          </Pressable>
        )}
      </BottomSheet>
    </>
  );
}

const styles = StyleSheet.create({
  bar: {
    ...elevation.level1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    borderRadius: radius.full,
    paddingHorizontal: spacing.xs,
    paddingVertical: spacing.xs,
    gap: spacing.xs,
  },
  barOnCard: {
    backgroundColor: "rgba(15, 23, 42, 0.18)",
    borderColor: "rgba(255, 255, 255, 0.24)",
    boxShadow: "none",
  },
  navButton: {
    width: 38,
    height: 38,
    borderRadius: radius.full,
    alignItems: "center",
    justifyContent: "center",
  },
  navButtonDisabled: {
    opacity: 0.45,
  },
  centerButton: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: spacing.sm,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    borderRadius: radius.full,
  },
  centerButtonPressed: {
    backgroundColor: colors.primaryTint,
  },
  centerButtonPressedOnCard: {
    backgroundColor: "rgba(255, 255, 255, 0.14)",
  },
  centerLabel: {
    ...typography.headlineSm,
    color: colors.textPrimary,
    flexShrink: 1,
  },
  centerLabelOnCard: {
    color: colors.white,
  },
  yearRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: colors.background,
    borderRadius: radius.md,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
  },
  yearArrow: {
    width: 36,
    height: 36,
    borderRadius: radius.full,
    alignItems: "center",
    justifyContent: "center",
  },
  yearText: {
    ...typography.headlineMd,
    color: colors.textPrimary,
    fontVariant: ["tabular-nums"],
  },
  grid: {
    gap: spacing.sm,
  },
  gridRow: {
    flexDirection: "row",
    gap: spacing.sm,
  },
  monthCell: {
    flex: 1,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.xs,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.background,
    alignItems: "center",
    justifyContent: "center",
  },
  monthCellCurrent: {
    backgroundColor: colors.primaryTint,
    borderColor: colors.primary,
  },
  monthCellSelected: {
    backgroundColor: colors.primary,
    borderColor: colors.primary,
  },
  monthCellDisabled: {
    backgroundColor: colors.background,
    borderColor: "transparent",
    opacity: 0.38,
  },
  monthCellText: {
    fontFamily: fonts.bodySemiBold,
    fontSize: 13,
    lineHeight: 18,
    color: colors.textPrimary,
  },
  monthCellTextCurrent: {
    color: colors.primaryActive,
  },
  monthCellTextSelected: {
    color: colors.white,
  },
  monthCellTextDisabled: {
    color: colors.textSecondary,
  },
  currentMonthButton: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: spacing.sm,
    paddingVertical: spacing.sm + 2,
    borderRadius: radius.md,
    backgroundColor: colors.primaryTint,
    borderWidth: 1,
    borderColor: "#99F6E4",
  },
  currentMonthButtonText: {
    ...typography.label,
    color: colors.primaryActive,
  },
  pressed: {
    opacity: 0.7,
  },
});
