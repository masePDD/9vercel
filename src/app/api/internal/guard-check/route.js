import { NextResponse } from "next/server";
import { validateApiKey } from "@/lib/localDb";
import { getConsistentMachineId } from "@/shared/utils/machineId";

// Node-runtime verdict route for the edge-safe dashboard guard
// (src/dashboardGuard.js). Netlify runs Next.js middleware as a Deno edge
// function with no filesystem or TCP database access, so the guard asks this
// route instead of importing the DB layer. Only the middleware may call it:
// the peer token header must match NINEROUTER_PEER_TOKEN, otherwise this
// would be a public oracle for API-key / CLI-token validity.
const CLI_TOKEN_SALT = "9r-cli-auth";

function timingSafeEqual(a, b) {
  const left = String(a || "");
  const right = String(b || "");
  if (left.length !== right.length) return false;
  let diff = 0;
  for (let i = 0; i < left.length; i++) diff |= left.charCodeAt(i) ^ right.charCodeAt(i);
  return diff === 0;
}

export async function POST(request) {
  const expected = process.env.NINEROUTER_PEER_TOKEN;
  const provided = request.headers.get("x-9r-peer-token");
  if (!expected || !timingSafeEqual(provided, expected)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid body" }, { status: 400 });
  }

  try {
    if (typeof body?.apiKey === "string" && body.apiKey) {
      return NextResponse.json({ ok: await validateApiKey(body.apiKey) });
    }
    if (typeof body?.cliToken === "string" && body.cliToken) {
      const expectedToken = await getConsistentMachineId(CLI_TOKEN_SALT);
      return NextResponse.json({ ok: timingSafeEqual(body.cliToken, expectedToken) });
    }
  } catch {
    return NextResponse.json({ ok: false });
  }
  return NextResponse.json({ ok: false });
}
