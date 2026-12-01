import { Alert, Pressable, StyleSheet, Text, View } from "react-native";
import { isDescriptionValid, parseLineAmount, type CategoryOption } from "@ocrinvoice/shared";
import { Card } from "@/components/card";
import { CategoryField } from "@/components/category-field";
import { PrimaryButton } from "@/components/primary-button";
import { TextField } from "@/components/text-field";
import { amountToCents, formatLei } from "@/lib/expense-list";
import type { EditedProducts } from "@/lib/use-edited-products";
import { colors, spacing, typography } from "@/constants/theme";
import { useT } from "@/i18n";

type EditProductsProps = {
  products: EditedProducts;
  categories: CategoryOption[];
  onCategoriesChange: (categories: CategoryOption[]) => void;
  /** Makes the sum of the products the document's amount. */
  onUseItemsTotal: () => void;
};

/**
 * US-13: one card for each product of a saved receipt or invoice (name, amount, category), with removing (undoable)
 * and adding, then their sum.
 */
export function EditProducts({ products, categories, onCategoriesChange, onUseItemsTotal }: EditProductsProps) {
  const t = useT();
  const { items, update, total } = products;

  return (
    <>
      <Text style={styles.sectionTitle}>{t.review.products}</Text>
      {items.map((item, index) => {
        const number = index + 1;
        if (item.removedCents !== null) {
          // Still undoable: the product leaves the document only when the changes are saved.
          return (
            <Card key={item.key}>
              <View style={styles.removed}>
                <Text style={styles.removedText}>
                  {t.edit.removedProduct(item.name.trim() || t.edit.unnamedProduct)}
                </Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t.edit.undoLabel(number)}
                  onPress={() => products.undoRemove(item.key)}
                  hitSlop={8}
                  style={({ pressed }) => pressed && styles.pressed}
                >
                  <Text style={styles.undo}>{t.edit.undo}</Text>
                </Pressable>
              </View>
            </Card>
          );
        }
        const amount = parseLineAmount(item.amount);
        // A product just added shows one hint instead of two errors while nothing is typed in it.
        const untouched = item.isNew && !item.name && !item.amount;
        return (
          <Card key={item.key}>
            {untouched ? <Text style={styles.warning}>{t.edit.newProductHint}</Text> : null}
            <TextField
              label={t.review.product(number)}
              value={item.name}
              onChangeText={(name) => update(item.key, { name })}
              error={untouched || isDescriptionValid(item.name) ? null : t.edit.productName}
            />
            <View style={styles.field}>
              <TextField
                label={t.review.productAmount(number)}
                value={item.amount}
                onChangeText={(value) => update(item.key, { amount: value })}
                placeholder="0,00"
                // Discounts are negative, so the keyboard needs the minus sign.
                keyboardType="numbers-and-punctuation"
                accessory={<Text style={styles.currency}>{t.common.currency}</Text>}
                error={untouched || amount !== null ? null : t.review.invalidAmount}
              />
              {item.hasInvoiceDetails && amount !== null && amount !== item.savedAmount ? (
                <Text style={styles.warning}>{t.edit.invoiceDetailsDropped}</Text>
              ) : null}
            </View>
            <CategoryField
              label={t.review.productCategory(number)}
              value={item.category}
              categories={categories}
              onCategoriesChange={onCategoriesChange}
              onChange={(category) => update(item.key, { category })}
            />
            {products.canRemove ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t.review.deleteProductLabel(number)}
                onPress={() => {
                  if (!products.remove(item.key)) {
                    Alert.alert(t.edit.cannotRemoveTitle, t.edit.cannotRemove);
                  }
                }}
                hitSlop={8}
                style={({ pressed }) => [styles.delete, pressed && styles.pressed]}
              >
                <Text style={styles.deleteText}>{t.review.deleteProduct}</Text>
              </Pressable>
            ) : (
              <Text style={styles.note}>{t.edit.lastProduct}</Text>
            )}
          </Card>
        );
      })}
      <PrimaryButton title={t.review.addProduct} variant="outline" onPress={products.add} />

      <View style={styles.summary}>
        <Text style={styles.summaryTotal}>{t.review.itemsTotal(formatLei(amountToCents(total.itemsTotal)))}</Text>
        {total.matches ? (
          <Text style={[styles.check, styles.checkOk]}>{t.review.totalMatches}</Text>
        ) : (
          <>
            <Text style={[styles.check, styles.checkWarn]}>
              {t.review.totalDiffers(formatLei(amountToCents(total.difference)))}
            </Text>
            <Text style={[styles.check, styles.checkWarn]}>{t.edit.itemsMismatch}</Text>
          </>
        )}
      </View>
      {products.canUseItemsTotal ? (
        <PrimaryButton title={t.edit.useItemsTotal} variant="outline" onPress={onUseItemsTotal} />
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  sectionTitle: {
    ...typography.label,
    fontSize: 12,
    letterSpacing: 0.6,
    marginBottom: -spacing.sm,
    color: colors.textSecondary,
  },
  field: {
    gap: spacing.xs,
  },
  currency: {
    ...typography.bodyLg,
    paddingRight: spacing.lg,
    color: colors.textSecondary,
  },
  warning: {
    ...typography.bodySm,
    color: "#92400E",
  },
  removed: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.md,
  },
  removedText: {
    ...typography.bodyMd,
    flex: 1,
    color: colors.textSecondary,
  },
  undo: {
    ...typography.label,
    color: colors.primary,
  },
  delete: {
    alignSelf: "flex-start",
  },
  deleteText: {
    ...typography.label,
    color: colors.error,
  },
  note: {
    ...typography.bodySm,
    color: colors.textSecondary,
  },
  pressed: {
    opacity: 0.6,
  },
  summary: {
    alignItems: "center",
    gap: spacing.xs,
  },
  summaryTotal: {
    ...typography.label,
    color: colors.textPrimary,
  },
  check: {
    ...typography.bodyMd,
    textAlign: "center",
  },
  checkOk: {
    color: colors.successText,
  },
  checkWarn: {
    color: "#92400E",
  },
});
