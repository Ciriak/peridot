<script setup lang="ts">
import { useI18n } from "#imports";
import { computed } from "vue";
import { useInteractionFrozenList } from "../composables/use-interaction-frozen-list";
import { useQuickPicks } from "../composables/use-quick-picks";
import { resolveQuickPicks } from "../lib/quick-picks";
import ListSkeleton from "./ListSkeleton.vue";
import QuickPickTile from "./QuickPickTile.vue";

const { items, loading, loaded, error } = useQuickPicks();
const { t } = useI18n();
const resolvedItems = computed(() => resolveQuickPicks(items.value));
const {
  items: visibleItems,
  beginPointerInteraction,
  endPointerInteraction,
  beginFocusInteraction,
  endFocusInteraction,
} = useInteractionFrozenList(resolvedItems);

function handleFocusOut(event: FocusEvent) {
  const currentTarget = event.currentTarget;
  const nextTarget = event.relatedTarget;
  if (
    currentTarget instanceof Node &&
    nextTarget instanceof Node &&
    currentTarget.contains(nextTarget)
  ) {
    return;
  }
  endFocusInteraction();
}
</script>

<template>
  <section aria-labelledby="quick-picks-heading">
    <h2
      id="quick-picks-heading"
      class="mb-3 text-xs font-medium text-muted-foreground"
    >
      {{ t("quickPicks.title") }}
    </h2>
    <ListSkeleton
      v-if="loading && !visibleItems.length"
      :label="t('quickPicks.loading')"
      :rows="4"
      compact
      variant="plain"
      :actions="false"
    />
    <p
      v-else-if="error && !visibleItems.length"
      role="alert"
      class="text-xs text-muted-foreground"
    >
      {{ t("quickPicks.unavailable") }}
    </p>
    <div
      v-else-if="visibleItems.length"
      class="flex flex-col gap-2"
      @pointerenter="beginPointerInteraction"
      @pointerleave="endPointerInteraction"
      @focusin="beginFocusInteraction"
      @focusout="handleFocusOut"
    >
      <QuickPickTile
        v-for="item in visibleItems"
        :key="item.key"
        :item="item"
      />
    </div>
    <p v-else-if="loaded" class="text-xs text-muted-foreground">
      {{ t("quickPicks.empty") }}
    </p>
  </section>
</template>
