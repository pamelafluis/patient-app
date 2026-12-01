// Managed login branding that matches the public demo page (apps/web/public/demo/index.html):
// the same teal, surfaces and text colors, 8 px corners, and the heart logo. Light and dark
// follow the visitor's device, as the demo page does.
// Settings format: https://docs.aws.amazon.com/cognito-user-identity-pools/latest/APIReference/API_CreateManagedLoginBranding.html
// Colors are RRGGBBAA.

/** The demo page's color tokens, light and dark. */
export const PALETTE = {
  light: { bg: "ffffff", soft: "f4f7f6", text: "14201d", muted: "4a5753", line: "dfe6e3", brand: "0b7a68", brandStrong: "075e50", brandSoft: "e3f4f0", onBrand: "ffffff" },
  dark: { bg: "0f1514", soft: "161e1c", text: "e8efed", muted: "a9b7b3", line: "26312e", brand: "3cc2a6", brandStrong: "63d4bb", brandSoft: "173a33", onBrand: "06231d" },
} as const;

type Mode = (typeof PALETTE)["light" | "dark"];
const c = (hex: string) => `${hex}ff`;
const both = (f: (p: Mode) => object) => ({ lightMode: f(PALETTE.light), darkMode: f(PALETTE.dark) });

/** The logo on the form: the demo page's heart and wordmark. Cognito accepts logos from 1:1 to 4:1 wide; this is 4:1. */
export function logoSvg(mode: "light" | "dark") {
  const p = PALETTE[mode];
  return `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="50" viewBox="0 0 200 50">
<g transform="translate(4 12) scale(1.1)" fill="none" stroke="#${p.brand}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/></g>
<text x="40" y="32" font-family="system-ui, -apple-system, Segoe UI, Roboto, sans-serif" font-size="20" font-weight="700" fill="#${p.text}">Patient app</text>
</svg>`;
}

export const loginBrandingAssets = (["light", "dark"] as const).map((mode) => ({
  category: "FORM_LOGO",
  colorMode: mode.toUpperCase(),
  extension: "SVG",
  bytes: Buffer.from(logoSvg(mode)).toString("base64"),
}));

export const loginBrandingSettings = {
  categories: {
    auth: {
      authMethodOrder: [[{ display: "INPUT", type: "USERNAME_PASSWORD" }]],
      federation: { interfaceStyle: "BUTTON_LIST", order: [] },
    },
    form: {
      displayGraphics: true,
      instructions: { enabled: false },
      languageSelector: { enabled: false },
      location: { horizontal: "CENTER", vertical: "CENTER" },
      sessionTimerDisplay: "NONE",
    },
    global: { colorSchemeMode: "DYNAMIC", pageFooter: { enabled: false }, pageHeader: { enabled: false }, spacingDensity: "REGULAR" },
    signUp: { acceptanceElements: [{ enforcement: "NONE", textKey: "en" }] },
  },
  componentClasses: {
    buttons: { borderRadius: 8.0 },
    divider: both((p) => ({ borderColor: c(p.line) })),
    dropDown: {
      borderRadius: 8.0,
      ...both((p) => ({
        defaults: { itemBackgroundColor: c(p.bg) },
        hover: { itemBackgroundColor: c(p.soft), itemBorderColor: c(p.line), itemTextColor: c(p.text) },
        match: { itemBackgroundColor: c(p.brandSoft), itemTextColor: c(p.brandStrong) },
      })),
    },
    focusState: both((p) => ({ borderColor: c(p.brand) })),
    idpButtons: { icons: { enabled: true } },
    input: {
      borderRadius: 8.0,
      ...both((p) => ({ defaults: { backgroundColor: c(p.bg), borderColor: c(p.muted) }, placeholderColor: c(p.muted) })),
    },
    inputDescription: both((p) => ({ textColor: c(p.muted) })),
    inputLabel: both((p) => ({ textColor: c(p.text) })),
    link: both((p) => ({ defaults: { textColor: c(p.brandStrong) }, hover: { textColor: c(p.brand) } })),
    optionControls: both((p) => ({
      defaults: { backgroundColor: c(p.bg), borderColor: c(p.muted) },
      selected: { backgroundColor: c(p.brand), foregroundColor: c(p.onBrand) },
    })),
    statusIndicator: {
      lightMode: {
        error: { backgroundColor: "fff7f7ff", borderColor: "d91515ff", indicatorColor: "d91515ff" },
        pending: { indicatorColor: "AAAAAAAA" },
        success: { backgroundColor: "f2fcf3ff", borderColor: "037f0cff", indicatorColor: "037f0cff" },
        warning: { backgroundColor: "fffce9ff", borderColor: "8d6605ff", indicatorColor: "8d6605ff" },
      },
      darkMode: {
        error: { backgroundColor: "1a0000ff", borderColor: "eb6f6fff", indicatorColor: "eb6f6fff" },
        pending: { indicatorColor: "AAAAAAAA" },
        success: { backgroundColor: "001a02ff", borderColor: "29ad32ff", indicatorColor: "29ad32ff" },
        warning: { backgroundColor: "1d1906ff", borderColor: "e0ca57ff", indicatorColor: "e0ca57ff" },
      },
    },
  },
  components: {
    alert: {
      borderRadius: 12.0,
      lightMode: { error: { backgroundColor: "fff7f7ff", borderColor: "d91515ff" } },
      darkMode: { error: { backgroundColor: "1a0000ff", borderColor: "eb6f6fff" } },
    },
    favicon: { enabledTypes: ["ICO", "SVG"] },
    form: {
      backgroundImage: { enabled: false },
      borderRadius: 14.0,
      ...both((p) => ({ backgroundColor: c(p.bg), borderColor: c(p.line) })),
      logo: { enabled: true, formInclusion: "IN", location: "CENTER", position: "TOP" },
    },
    idpButton: {
      custom: {},
      standard: both((p) => ({
        active: { backgroundColor: c(p.brandSoft), borderColor: c(p.brandStrong), textColor: c(p.brandStrong) },
        defaults: { backgroundColor: c(p.bg), borderColor: c(p.line), textColor: c(p.text) },
        hover: { backgroundColor: c(p.soft), borderColor: c(p.brand), textColor: c(p.text) },
      })),
    },
    pageBackground: { image: { enabled: false }, ...both((p) => ({ color: c(p.soft) })) },
    pageFooter: {
      backgroundImage: { enabled: false },
      ...both((p) => ({ background: { color: c(p.bg) }, borderColor: c(p.line) })),
      logo: { enabled: false, location: "START" },
    },
    pageHeader: {
      backgroundImage: { enabled: false },
      ...both((p) => ({ background: { color: c(p.bg) }, borderColor: c(p.line) })),
      logo: { enabled: false, location: "START" },
    },
    pageText: both((p) => ({ bodyColor: c(p.muted), descriptionColor: c(p.muted), headingColor: c(p.text) })),
    phoneNumberSelector: { displayType: "TEXT" },
    primaryButton: both((p) => ({
      active: { backgroundColor: c(p.brandStrong), textColor: c(p.onBrand) },
      defaults: { backgroundColor: c(p.brand), textColor: c(p.onBrand) },
      disabled: { backgroundColor: c(p.line), borderColor: c(p.line) },
      hover: { backgroundColor: c(p.brandStrong), textColor: c(p.onBrand) },
    })),
    secondaryButton: both((p) => ({
      active: { backgroundColor: c(p.brandSoft), borderColor: c(p.brandStrong), textColor: c(p.brandStrong) },
      defaults: { backgroundColor: c(p.bg), borderColor: c(p.line), textColor: c(p.text) },
      hover: { backgroundColor: c(p.soft), borderColor: c(p.brand), textColor: c(p.text) },
    })),
  },
};
