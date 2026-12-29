import { getFeed } from '../../lib/newsletter';
// Read on Thursday mornings by the private newsletter Worker.
export const GET = async () => new Response(JSON.stringify(await getFeed()), { headers: { 'Content-Type': 'application/json' } });
