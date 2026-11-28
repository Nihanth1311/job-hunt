// The keep-awake address. Render's free server sleeps after 15 minutes with no incoming requests,
// so the server calls this on itself through its public address every 10 minutes (startScheduler
// in src/server/fetching/scheduler.ts). It touches nothing: no sign-in, no database.
export const dynamic = "force-dynamic";

export function GET() {
  return new Response(null, { status: 204, headers: { "cache-control": "no-store" } });
}
