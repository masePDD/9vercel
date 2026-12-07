export default {
  id: "muse-web",
  priority: 220,
  // Distinct alias: "muse" belongs to the Muse API provider; this cookie/web
  // variant for muse.ai Hatch is addressed by its own id.
  alias: "muse-web",
  aliases: [
    "mu",
  ],
  uiAlias: "muse-web",
  display: {
    name: "Muse AI (Cookie)",
    icon: "auto_awesome",
    color: "#7C3AED",
    textIcon: "MU",
    website: "https://muse.ai",
  },
  category: "webCookie",
  authType: "cookie",
  // Cookie-based Muse AI provider (muse.ai session, like muse2api):
  // muse-chat is a first-class LLM model alongside image/video generation.
  // Execution drives the Hatch web client through a Chromium browser pool,
  // so the host needs a browser engine or a remote CDP endpoint
  // (OBSCURA_CDP_ENDPOINT); serverless hosts without one cannot run it.
  serviceKinds: ["llm", "image", "video"],
  videoConfig: { executorDriven: true },
  authHint: "Paste your muse.ai cookies (hatch_sess=...; hatch_gw=...; hatch_vml=...; hatch_native_auth_device=...) from a logged-in muse.ai session",
  transport: {
    baseUrl: "https://muse.ai",
    format: "openai",
    authType: "cookie",
  },
  models: [
    { id: "muse-chat", name: "Muse Chat" },
    { id: "muse-image", name: "Muse Image", params: ["n", "size"], kind: "image" },
    { id: "muse-video", name: "Muse Video", params: ["size", "seconds", "image"], kind: "video" },
  ],
};
