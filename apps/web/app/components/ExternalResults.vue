<script setup lang="ts">
import { useI18n } from "#imports";
import type { ReleaseResult } from "@peridot/contracts";
import { Button } from "@peridot/ui/components/ui/button";
import { computed } from "vue";
import type { TorznabImportRowState } from "../lib/torznab-import-status";
import ListSkeleton from "./ListSkeleton.vue";
import ReleaseResultRow from "./ReleaseResultRow.vue";

const props = defineProps<{
  emptyMessage: string;
  importStates: Readonly<Record<string, TorznabImportRowState>>;
  loading: boolean;
  playableTrackIds: readonly string[];
  releases: readonly ReleaseResult[];
  searchError: string | null;
}>();
const emit = defineEmits<{ add: [release: ReleaseResult]; play: [] }>();
const { t } = useI18n();

const empty = computed(
  () => !props.loading && !props.searchError && props.releases.length === 0,
);

function importStateFor(release: ReleaseResult): TorznabImportRowState | null {
  const local = props.importStates[release.id];
  if (local) return local;
  const torrent = release.torrentStatus;
  if (!torrent) return null;
  if (torrent.progress >= 1) {
    return { kind: "already-added" };
  }
  return {
    kind: "tracking",
    status: {
      taskId: torrent.taskId ?? "",
      releaseId: release.id,
      state: torrent.state,
      progress: torrent.progress,
      mediaIds: [],
    },
  };
}
</script>

<template>
  <div class="space-y-3">
    <ListSkeleton
      v-if="loading && !releases.length"
      :label="t('torznab.loading')"
      :rows="4"
    />
    <p v-if="searchError" role="alert" class="rounded-lg border p-6 text-sm">
      {{ searchError }}
    </p>
    <p
      v-if="empty"
      role="status"
      class="rounded-lg border p-6 text-sm text-muted-foreground"
    >
      {{ emptyMessage }}
    </p>

    <div
      v-if="releases.length"
      role="list"
      class="divide-y overflow-hidden rounded-lg border"
    >
      <ReleaseResultRow
        v-for="release in releases"
        :key="release.id"
        :release="release"
        :import-state="importStateFor(release)"
        @add="emit('add', $event)"
      />
    </div>

    <Button v-if="playableTrackIds.length" type="button" @click="emit('play')">
      {{ t("torznab.play") }}
    </Button>
  </div>
</template>
