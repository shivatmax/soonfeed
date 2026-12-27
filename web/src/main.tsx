import "@fontsource-variable/atkinson-hyperlegible-next";
import "@fontsource-variable/bricolage-grotesque"; // titles, dates and big numbers; cards and videos take it from the built files
import "@fontsource/atkinson-hyperlegible-mono/500.css";
import "./styles/tokens.css";
import "./styles/base.css";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { lazy, StrictMode, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { createBrowserRouter, Navigate, RouterProvider, useParams } from "react-router";
import { ApiError } from "./lib/api";
import { startTheme } from "./lib/theme";
import Projects from "./screens/Projects";
import { Backdrop } from "./shell/Backdrop";
import { Shell } from "./shell/Shell";
import { PageHead } from "./shell/PageHead";
import { Failed, Loading, Toasts } from "./ui";

startTheme();
const client = new QueryClient({ defaultOptions: { queries: { staleTime: 5_000, retry: (n, e) => n < 1 && !(e instanceof ApiError && e.status >= 400 && e.status < 500) } } });
const screens = import.meta.glob<{ default: React.ComponentType }>("./screens/*/index.tsx");
const page = (name: string) => { const Screen = lazy(screens[`./screens/${name}/index.tsx`]!); return <Suspense fallback={<><PageHead title={name === "write" ? "Opening the post" : name[0]!.toUpperCase() + name.slice(1)} /><Loading /></>}><Screen /></Suspense>; };
const Home = () => <Navigate to={`/${useParams().slug}/today`} replace />; // from any depth
const broken = <main className="page"><Failed what="This page" error={new Error("Something broke while drawing it. Your posts are safe.")} retry={() => location.reload()} /></main>;

const router = createBrowserRouter([
  { path: "/", element: <Projects />, errorElement: broken }, { path: "/new", element: <Projects />, errorElement: broken },
  { path: "/:slug", element: <Shell />, errorElement: broken, children: [
    { index: true, element: <Navigate to="today" replace /> },
    { errorElement: broken, children: [
      ...["today", "ideas", "calendar", "drafts", "campaigns", "then", "library", "settings"].map((n) => ({ path: n, element: page(n) })),
      { path: "campaigns/:id", element: page("campaigns") }, { path: "library/:tab", element: page("library") }, { path: "write/:id", element: page("write") },
    ] },
    { path: "*", element: <Home /> },
  ] },
]);

createRoot(document.getElementById("root")!).render(
  <StrictMode><QueryClientProvider client={client}><Backdrop /><Toasts><RouterProvider router={router} /></Toasts></QueryClientProvider></StrictMode>,
);
