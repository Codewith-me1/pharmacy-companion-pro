import { MutationCache, QueryCache, QueryClient } from "@tanstack/react-query";
import { createRouter } from "@tanstack/react-router";
import { routeTree } from "./routeTree.gen";

// requireUserId's message (src/lib/auth/require-user.server.ts). The signed-in user is cached for
// the whole tab (see routes/app.tsx), so an expired session first shows up as a server function
// failing with this — send the user back to log in rather than leaving a page of errors.
function redirectIfLoggedOut(error: unknown) {
  if (typeof window === "undefined") return;
  if (error instanceof Error && error.message.includes("Not authenticated")) {
    window.location.assign("/login");
  }
}

export const getRouter = () => {
  const queryClient = new QueryClient({
    queryCache: new QueryCache({ onError: redirectIfLoggedOut }),
    mutationCache: new MutationCache({ onError: redirectIfLoggedOut }),
    defaultOptions: {
      queries: {
        // Data is reused for 30s before a revisit refetches it. With the default of 0, every
        // page visit, tab switch and remount re-ran every query on the page — each one a full
        // server + database round trip — even when nothing had changed. Screens that change
        // data already invalidate the affected queries, so their own edits still show at once.
        staleTime: 30_000,
        // A failed request is retried once, not three times with back-off, so a real error is
        // reported in about a second instead of after ~7s of spinner.
        retry: 1,
      },
    },
  });

  const router = createRouter({
    routeTree,
    context: { queryClient },
    scrollRestoration: true,
    defaultPreloadStaleTime: 0,
  });

  return router;
};
