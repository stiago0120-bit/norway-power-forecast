import { createSystem, defaultConfig, defineConfig } from "@chakra-ui/react";

const font = { value: 'Inter, system-ui, -apple-system, "Segoe UI", sans-serif' };
const pair = (light: string, dark: string) => ({ value: { _light: light, _dark: dark } });

export const system = createSystem(
  defaultConfig,
  defineConfig({
    globalCss: {
      html: { colorPalette: "blue", scrollBehavior: "smooth", scrollPaddingTop: "20" },
      body: { bg: "bg.subtle", fontVariantNumeric: "tabular-nums" },
    },
    theme: {
      tokens: { fonts: { body: font, heading: font } },
      semanticTokens: {
        colors: {
          price: {
            cheap: pair("{colors.green.500}", "{colors.green.400}"),
            normal: pair("{colors.yellow.400}", "{colors.yellow.300}"),
            dear: pair("{colors.red.500}", "{colors.red.400}"),
          },
        },
      },
    },
  }),
);
