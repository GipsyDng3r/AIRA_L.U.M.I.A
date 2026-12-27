import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toastError, useUi } from "@/stores/ui";
import { api } from "./api";

export const useGet = <T>(key: unknown[], path: string, options: { enabled?: boolean; refetchInterval?: number } = {}) =>
  useQuery({ queryKey: key, queryFn: () => api.get<T>(path), ...options });

/** Écriture : signale l'échec, confirme si demandé, puis relit les données concernées. */
export function useAct<V = void, R = unknown>(fn: (v: V) => Promise<R>, refresh: string[], done?: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onError: toastError,
    onSuccess: () => {
      if (done) useUi.getState().toast(done, "good");
      return Promise.all(refresh.map((k) => client.invalidateQueries({ queryKey: [k] })));
    },
  });
}
