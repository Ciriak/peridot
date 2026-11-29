<script setup lang="ts">
import { useHead, useI18n } from "#imports";
import { Badge } from "@peridot/ui/components/ui/badge";
import { Button } from "@peridot/ui/components/ui/button";
import { Skeleton } from "@peridot/ui/components/ui/skeleton";
import { onMounted } from "vue";
import AlbumCardPlaceholder from "../../components/AlbumCardPlaceholder.vue";
import CardGridSkeleton from "../../components/CardGridSkeleton.vue";
import CatalogUpdateBadge from "../../components/CatalogUpdateBadge.vue";
import ListSearchBar from "../../components/ListSearchBar.vue";
import MediaCollectionCard from "../../components/MediaCollectionCard.vue";
import VirtualCardGrid from "../../components/VirtualCardGrid.vue";
import { useListSearch } from "../../composables/use-list-search";
import { useLikes } from "../../composables/use-likes";
import { useVirtualAudiobooks } from "../../composables/use-virtual-catalog";

const { t } = useI18n();
useHead({ title: t("page.audiobooks.title") });

const { query, searchQuery, clear } = useListSearch();
const {
  items: audiobooks,
  loading,
  loadingMore,
  error,
  loaded,
  hasMore,
  totalCount,
  loadedCount,
  load,
  setVisibleRange,
} = useVirtualAudiobooks(() => ({
  query: searchQuery.value || undefined,
}));
const { load: loadLikes } = useLikes();

onMounted(() => {
  void load();
  void loadLikes();
});
</script>

<template>
  <div class="flex flex-wrap items-center gap-4">
    <h1 class="text-2xl font-semibold tracking-tight">
      {{ t("navigation.audiobooks") }}
    </h1>
    <ListSearchBar
      v-model="query"
      :label="
        t('components.listSearch.label', {
          collection: t('navigation.audiobooks'),
        })
      "
      :clear-label="t('components.listSearch.clear')"
      class="w-full md:max-w-sm"
      @clear="clear"
    />
  </div>
  <section aria-labelledby="audiobooks-heading" class="space-y-4">
    <div class="flex flex-wrap items-center gap-2">
      <h2 id="audiobooks-heading" class="text-lg font-semibold">
        {{ t("page.audiobooks.all") }}
      </h2>
      <Skeleton v-if="loading" class="h-5 w-10 rounded-full" />
      <Badge v-else variant="secondary">{{ totalCount }}</Badge>
      <CatalogUpdateBadge />
    </div>
    <CardGridSkeleton
      v-if="loading && !audiobooks.length"
      :label="t('page.audiobooks.loading')"
    />
    <div
      v-else-if="error"
      role="alert"
      class="space-y-3 rounded-lg border p-6 text-sm"
    >
      <p>{{ error }}</p>
      <Button variant="outline" @click="load(true)">{{
        t("common.tryAgain")
      }}</Button>
    </div>
    <VirtualCardGrid
      v-else-if="audiobooks.length"
      :items="audiobooks"
      layout="standard"
      :item-key="(book) => book.id"
      :estimate-row-height="340"
      :total-count="totalCount"
      :loaded-count="loadedCount"
      :has-more="hasMore"
      :loading-more="loadingMore"
      paging-mode="window"
      :aria-busy="loading"
      @visible-range="setVisibleRange"
    >
      <template #default="{ item }">
        <MediaCollectionCard :collection="item" />
      </template>
      <template #placeholder>
        <AlbumCardPlaceholder />
      </template>
    </VirtualCardGrid>
    <CardGridSkeleton
      v-else-if="!loaded"
      :label="t('page.audiobooks.loading')"
    />
    <p
      v-else
      role="status"
      class="rounded-lg border p-6 text-sm text-muted-foreground"
    >
      {{
        searchQuery
          ? t("page.audiobooks.noMatches")
          : t("page.audiobooks.empty")
      }}
    </p>
  </section>
</template>
