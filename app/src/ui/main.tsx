import { ChakraProvider, Container, EmptyState, Skeleton, Stack } from "@chakra-ui/react";
import { ThemeProvider } from "next-themes";
import { StrictMode, Suspense, use } from "react";
import { createRoot } from "react-dom/client";
import { createClient } from "../client";
import type { Forecast } from "../schema";
import { App } from "./App";
import { system } from "./theme";

// Relative to the page, so it works on the Elysia server and under a GitHub Pages path.
const base = new URL(".", location.href).href.replace(/\/$/, "");
const forecast: Promise<Forecast | null> = createClient(base)
  ["forecast.json"].get({ fetch: { cache: "no-cache" } })
  .then(({ data }) => data)
  .catch(() => null);

function Main() {
  const data = use(forecast);
  if (data) return <App data={data} />;
  return (
    <EmptyState.Root role="alert">
      <EmptyState.Content>
        <EmptyState.Title>The forecast could not be loaded</EmptyState.Title>
        <EmptyState.Description>Try again in a few minutes.</EmptyState.Description>
      </EmptyState.Content>
    </EmptyState.Root>
  );
}

const Loading = () => (
  <Container maxW="4xl" py="5" aria-busy="true" aria-label="Loading">
    <Stack gap="6">
      <Skeleton h="8" w="40" />
      <Skeleton h="10" />
      <Skeleton h="24" w="64" />
      <Skeleton h="72" />
    </Stack>
  </Container>
);

const root = document.getElementById("root");
if (!root) throw new Error("Missing #root");
createRoot(root).render(
  <StrictMode>
    <ChakraProvider value={system}>
      <ThemeProvider attribute="class" disableTransitionOnChange>
        <Suspense fallback={<Loading />}>
          <Main />
        </Suspense>
      </ThemeProvider>
    </ChakraProvider>
  </StrictMode>,
);
