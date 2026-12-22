import { createSystem, defaultConfig, defineConfig } from "@chakra-ui/react";

const font = { value: 'system-ui, -apple-system, "Segoe UI", sans-serif' };
const pair = (light: string, dark: string) => ({ value: { _light: light, _dark: dark } });

export const system = createSystem(
  defaultConfig,
  defineConfig({
    globalCss: { html: { colorPalette: "brand", scrollBehavior: "smooth" } },
    theme: {
      tokens: { fonts: { body: font, heading: font } },
      semanticTokens: {
        colors: {
          bg: { DEFAULT: pair("#fbfcfb", "#0f1716"), panel: pair("#ffffff", "#162120") },
          fg: { DEFAULT: pair("#14211f", "#e7eeec"), muted: pair("#5a6a67", "#9bacaa") },
          border: { DEFAULT: pair("#d9e0de", "#2b3a38") },
          brand: {
            solid: pair("#0b6e69", "#5cc4bb"),
            contrast: pair("#ffffff", "#0f1716"),
            fg: pair("#0b6e69", "#5cc4bb"),
            subtle: pair("#e6f2ef", "#17302d"),
            muted: pair("#cfe5e2", "#1e3b39"),
            emphasized: pair("#9ccbc6", "#2c5f5b"),
            focusRing: pair("#0b6e69", "#5cc4bb"),
          },
          chart: {
            actual: pair("#c2410c", "#fb923c"),
            band80: pair("#cfe5e2", "#1e3b39"),
            band50: pair("#9ccbc6", "#2c5f5b"),
          },
        },
      },
    },
  }),
);
