import { getSeal } from '../../lib/newsletter';
// Read on Thursday mornings by the private newsletter Worker, which compares it with its own.
export const GET = async () => new Response(JSON.stringify(await getSeal()), { headers: { 'Content-Type': 'application/json' } });
