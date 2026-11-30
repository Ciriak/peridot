import {
  inject,
  onScopeDispose,
  type InjectionKey,
  type ShallowRef,
} from "vue";

export type PullToRefreshHandler = () => unknown | Promise<unknown>;

export interface PullToRefreshRegistration {
  handler: ShallowRef<PullToRefreshHandler | null>;
  register: (handler: PullToRefreshHandler) => () => void;
}

export const PULL_TO_REFRESH_REGISTRATION_KEY: InjectionKey<PullToRefreshRegistration> =
  Symbol("peridot-pull-to-refresh");

export function usePullToRefresh(handler: PullToRefreshHandler) {
  const registration = inject(PULL_TO_REFRESH_REGISTRATION_KEY, null);
  if (!registration) return;

  const unregister = registration.register(handler);
  onScopeDispose(unregister);
}
