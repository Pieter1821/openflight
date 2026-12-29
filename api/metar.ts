/**
 * Hands the page one airfield's latest weather report. The weather service does not let web pages read it directly, so this passes it on.
 * Vercel runs this file as it is. The dev server and our own server call the same function. It must not import anything from the game.
 */
const SOURCE = 'https://aviationweather.gov/api/data/metar', KEEP = 90_000, PER_MINUTE = 60, MOST = 200;
const held = new Map<string, { at: number; body: string }>(); let minute = 0, asked = 0;
const reply = (status: number, body: string) => new Response(body, { status, headers: { 'content-type': 'application/json', 'x-content-type-options': 'nosniff', 'cache-control': status === 200 ? 'public, max-age=60, s-maxage=90' : 'no-store' } });

export async function GET(request: Request): Promise<Response> {
  const id = new URL(request.url, 'http://x').searchParams.get('ids') ?? ''; if (!/^[A-Z]{4}$/.test(id)) return reply(400, '[]');
  const now = Date.now(), have = held.get(id); if (have && now - have.at < KEEP) return reply(200, have.body);
  // The service allows 100 questions a minute, so we stay well below that however many people are flying.
  if (now - minute > 60_000) { minute = now; asked = 0; } if (++asked > PER_MINUTE) return reply(503, '[]');
  try {
    const r = await fetch(`${SOURCE}?ids=${id}&format=json`, { headers: { 'user-agent': 'browser-flight-game/1.0' }, signal: AbortSignal.timeout(6000) }); if (!r.ok) return reply(502, '[]');
    // An airfield without a report comes back empty.
    const text = (await r.text()).trim() || '[]'; JSON.parse(text); held.delete(id); held.set(id, { at: now, body: text }); if (held.size > MOST) held.delete(held.keys().next().value!); return reply(200, text);
  } catch { return reply(502, '[]'); }
}
