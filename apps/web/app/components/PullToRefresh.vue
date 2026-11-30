<script setup lang="ts">
import { useI18n } from "#imports";
import { PeridotSpinner } from "@peridot/ui/components/ui/spinner";
import { useQueryClient } from "@tanstack/vue-query";
import { useEventListener, useMediaQuery, useSwipe } from "@vueuse/core";
import { computed, onBeforeUnmount, provide, ref, shallowRef } from "vue";
import {
  PULL_TO_REFRESH_REGISTRATION_KEY,
  type PullToRefreshHandler,
  type PullToRefreshRegistration,
} from "../composables/use-pull-to-refresh";
import {
  PULL_TO_REFRESH_AXIS_LOCK_PX,
  PULL_TO_REFRESH_SETTLED_OFFSET_PX,
  PULL_TO_REFRESH_THRESHOLD_PX,
  pullToRefreshAxis,
  pullToRefreshDistance,
  pullToRefreshReady,
  type PullToRefreshAxis,
} from "../lib/pull-to-refresh";

const MOBILE_QUERY = "(max-width: 767px)";
const GESTURE_CONTROL_SELECTOR =
  'input, textarea, select, [role="slider"], [data-slot="slider"], [contenteditable="true"], [data-pull-to-refresh-ignore], [data-sidebar-swipe-ignore]';
const NESTED_SCROLL_OVERFLOW = /(?:auto|scroll|overlay)/u;

const props = defineProps<{
  scrollElement: HTMLElement | null;
}>();

const { t } = useI18n();
const queryClient = useQueryClient();
const isMobile = useMediaQuery(MOBILE_QUERY);
const scrollTarget = computed(() => props.scrollElement);
const pullDistance = ref(0);
const pulling = ref(false);
const refreshing = ref(false);
const currentRegistration = shallowRef<{
  token: object;
  handler: PullToRefreshHandler;
} | null>(null);
let gestureActive = false;
let gestureBlocked = false;
let gestureAxis: PullToRefreshAxis = null;

const registration: PullToRefreshRegistration = {
  handler: shallowRef<PullToRefreshHandler | null>(null),
  register(handler) {
    const token = {};
    currentRegistration.value = { token, handler };
    registration.handler.value = handler;
    return () => {
      if (currentRegistration.value?.token !== token) return;
      currentRegistration.value = null;
      registration.handler.value = null;
    };
  },
};
provide(PULL_TO_REFRESH_REGISTRATION_KEY, registration);

const ready = computed(() =>
  pullToRefreshReady(pullDistance.value, PULL_TO_REFRESH_THRESHOLD_PX),
);
const indicatorVisible = computed(
  () => (pulling.value && pullDistance.value > 0) || refreshing.value,
);
const offset = computed(() => {
  if (pulling.value) return pullDistance.value;
  if (refreshing.value) return PULL_TO_REFRESH_SETTLED_OFFSET_PX;
  return 0;
});
const contentStyle = computed(() => ({
  transform: `translate3d(0, ${offset.value}px, 0)`,
}));
const contentClass = computed(() => [
  "relative z-10 min-h-full bg-background",
  pulling.value
    ? "transition-none"
    : "transition-transform duration-200 ease-out motion-reduce:transition-none",
]);
const spinnerClass = computed(() =>
  ready.value || refreshing.value ? "size-8" : "size-6",
);

const swipe = useSwipe(scrollTarget, {
  passive: true,
  threshold: PULL_TO_REFRESH_AXIS_LOCK_PX,
  onSwipeStart(event) {
    beginGesture(event);
  },
  onSwipe() {
    updateGesture();
  },
  onSwipeEnd(event) {
    finishGesture(event.type === "touchcancel");
  },
});

useEventListener(
  scrollTarget,
  "touchmove",
  (event) => {
    if (gestureAxis === "vertical" && pulling.value && event.cancelable) {
      event.preventDefault();
    }
  },
  { passive: false },
);
useEventListener(scrollTarget, ["touchend", "touchcancel"], (event) => {
  finishGesture(event.type === "touchcancel");
});

function beginGesture(event: TouchEvent) {
  gestureActive = false;
  gestureBlocked = false;
  gestureAxis = null;
  pulling.value = false;
  pullDistance.value = 0;

  const scroll = props.scrollElement;
  if (!isMobile.value || refreshing.value || !scroll || scroll.scrollTop > 0) {
    gestureBlocked = true;
    return;
  }
  if (
    !(event.target instanceof Node) ||
    !scroll.contains(event.target) ||
    (event.target instanceof Element &&
      event.target.closest(GESTURE_CONTROL_SELECTOR))
  ) {
    gestureBlocked = true;
    return;
  }
  if (hasNestedVerticalScroller(event.target, scroll)) {
    gestureBlocked = true;
    return;
  }
  gestureActive = true;
}

function updateGesture() {
  if (!gestureActive || gestureBlocked || !isMobile.value) return;

  if (gestureAxis === null) {
    const nextAxis = pullToRefreshAxis(
      swipe.lengthX.value,
      swipe.lengthY.value,
    );
    if (nextAxis === null) return;
    if (
      nextAxis === "horizontal" ||
      swipe.lengthY.value >= 0 ||
      (props.scrollElement?.scrollTop ?? 1) > 0
    ) {
      gestureBlocked = true;
      return;
    }
    gestureAxis = nextAxis;
    pulling.value = true;
  }

  if (gestureAxis === "vertical") {
    pullDistance.value = pullToRefreshDistance(swipe.lengthY.value);
  }
}

function finishGesture(cancelled = false) {
  if (!gestureActive) return;
  const shouldRefresh =
    !cancelled &&
    gestureAxis === "vertical" &&
    pullToRefreshReady(pullDistance.value, PULL_TO_REFRESH_THRESHOLD_PX);

  gestureActive = false;
  gestureBlocked = false;
  gestureAxis = null;
  pulling.value = false;
  pullDistance.value = 0;

  if (!shouldRefresh) return;
  refreshing.value = true;
  void runRefresh();
}

async function runRefresh() {
  try {
    const customHandler = registration.handler.value;
    if (customHandler) {
      await customHandler();
    } else {
      await queryClient.refetchQueries({ type: "active" });
    }
  } catch {
    // Current views already expose refresh failures through their error state.
  } finally {
    refreshing.value = false;
  }
}

function hasNestedVerticalScroller(target: Node, scroll: HTMLElement): boolean {
  let element = target instanceof Element ? target : target.parentElement;
  while (element && element !== scroll) {
    if (element instanceof HTMLElement) {
      const overflowY = getComputedStyle(element).overflowY;
      if (
        NESTED_SCROLL_OVERFLOW.test(overflowY) &&
        element.scrollHeight > element.clientHeight + 1
      ) {
        return true;
      }
    }
    element = element.parentElement;
  }
  return false;
}

onBeforeUnmount(() => {
  gestureActive = false;
  gestureBlocked = false;
  gestureAxis = null;
  pulling.value = false;
  refreshScrollState();
});

function refreshScrollState() {
  if (refreshing.value) return;
  pullDistance.value = 0;
}
</script>

<template>
  <div class="relative min-h-full bg-background">
    <div
      class="pointer-events-none absolute inset-x-0 top-0 z-0 flex h-14 items-center justify-center"
    >
      <PeridotSpinner
        v-if="indicatorVisible"
        :label="t('common.refreshing')"
        :class="spinnerClass"
      />
    </div>
    <div
      :class="contentClass"
      :style="contentStyle"
      :aria-busy="refreshing ? 'true' : undefined"
    >
      <slot />
    </div>
  </div>
</template>
