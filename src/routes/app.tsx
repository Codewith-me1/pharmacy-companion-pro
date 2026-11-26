import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";
import { getCurrentUser } from "@/lib/api/auth.functions";
import { AppShell } from "@/components/app-shell";

export const Route = createFileRoute("/app")({
  // Runs before EVERY navigation inside /app, not just the first, so it must not hit the server
  // each time — that put a full server + database round trip in front of every click. The user
  // is fetched once and cached for the tab; login, signup and logout clear the query cache, and
  // an expired session is caught when a server function rejects it (see router.tsx).
  beforeLoad: async ({ context }) => {
    const user = await context.queryClient.ensureQueryData({
      queryKey: ["current-user"],
      queryFn: () => getCurrentUser(),
      staleTime: Infinity,
    });
    if (!user) {
      context.queryClient.removeQueries({ queryKey: ["current-user"] });
      throw redirect({ to: "/login" });
    }
    return { user };
  },
  component: AppLayout,
});

function AppLayout() {
  const { user } = Route.useRouteContext();
  return (
    <AppShell user={user}>
      <Outlet />
    </AppShell>
  );
}
