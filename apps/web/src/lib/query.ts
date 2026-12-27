import { QueryClient } from "@tanstack/react-query";
import { ApiError, isOffline } from "./api";

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 10_000,
      // Seules les coupures réseau et les pannes serveur méritent un nouvel essai.
      retry: (count, e) => count < 3 && (isOffline(e) || (e instanceof ApiError && e.status >= 500)),
      retryDelay: (n) => Math.min(1000 * 2 ** n, 15_000),
      refetchOnReconnect: true,
    },
  },
});
