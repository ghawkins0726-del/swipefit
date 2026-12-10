import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@clerk/nextjs/server';
import Anthropic from '@anthropic-ai/sdk';
import { getUserSwipes, getItems, getLikedItems, getDailyDrop, saveDailyDrop, getItemsByIds } from '@/lib/db';
import { computeStyleDna } from '@/lib/styleDna';
import { AI_MODELS } from '@/lib/ai-models';
import { checkRateLimit, dropDailyLimiter } from '@/lib/ratelimit';

/** Max Claude generations per user per UTC day (first generation + refreshes). */
const MAX_DROP_GENERATIONS_PER_DAY = 3;

type DropPayload = { drop: unknown[]; archetype: string };

const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

export async function GET(req: NextRequest) {
  const { userId } = await auth();
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  // Serve today's cached drop unless the caller explicitly asks to regenerate (?refresh=1).
  // Regeneration is capped per day in the DB (works without Redis) and by dropDailyLimiter.
  const refresh = new URL(req.url).searchParams.get('refresh') === '1';
  const cached = await getDailyDrop<DropPayload>(userId);
  const usable = !!cached && cached.payload.drop.length > 0;
  if (cached && usable && !refresh) {
    return NextResponse.json({ ...cached.payload, date: new Date().toDateString(), cached: true });
  }
  if (cached && cached.generations >= MAX_DROP_GENERATIONS_PER_DAY) {
    return NextResponse.json(
      { error: 'Daily Drop refresh limit reached - come back tomorrow.', ...cached.payload, cached: true },
      { status: 429 },
    );
  }
  const limited = await checkRateLimit(dropDailyLimiter, userId);
  if (limited) return limited;

  // Premium gate temporarily disabled — Daily Drop free for all users.
  // To re-enable, uncomment the block below and import getOrCreateUser from '@/lib/db'.
  // const profile = await getOrCreateUser(userId);
  // if (!profile.isPremium) {
  //   return NextResponse.json({ error: 'Premium required' }, { status: 403 });
  // }

  const [swipes, allItems, liked] = await Promise.all([
    getUserSwipes(userId),
    getItems(100),
    getLikedItems(userId),
  ]);

  // Style DNA from the items the user actually swiped (not just the newest 100 listings) - B-01.
  const swipedItems = await getItemsByIds(swipes.map(s => s.itemId));
  const dnaItemMap = new Map(swipedItems.map(i => [i.id, { styles: i.styles, priceRange: i.priceRange }]));
  const dna = computeStyleDna(swipes, dnaItemMap);

  const likedIds = new Set(liked.map(i => i.id));
  const unseenItems = allItems.filter(i => !likedIds.has(i.id)).slice(0, 30);

  const itemSummaries = unseenItems.map(i =>
    `ID:${i.id} | "${i.title}" by ${i.brand} | $${i.price} | styles:${i.styles.join(',')} | category:${i.category}`
  ).join('\n');

  const prompt = `You are SwipeFit's AI stylist. A user has this Style DNA profile:
Archetype: ${dna.archetype}
Top styles: ${Object.entries(dna.dimensions).sort((a,b) => b[1]-a[1]).slice(0,3).map(([k,v]) => `${k}(${v}%)`).join(', ')}

Here are available items. Pick exactly 5 that would excite this user most. For each, write a 1-sentence reason WHY it fits their DNA (be specific, reference their archetype).

Available items:
${itemSummaries}

Respond ONLY with valid JSON array, no markdown:
[{"id":"item_id","reason":"why this fits their DNA"}]`;

  let picks: { id: string; reason: string }[] = [];
  try {
    const message = await anthropic.messages.create({
      model: AI_MODELS.dailyDrop,
      max_tokens: 500,
      messages: [{ role: 'user', content: prompt }],
    });
    const text = message.content[0]?.type === 'text' ? message.content[0].text : '[]';
    const parsed = JSON.parse(text.trim());
    if (Array.isArray(parsed)) picks = parsed;
  } catch (err) {
    console.error('Daily drop generation failed:', err);
    // A failed attempt still counts toward the daily cap so a broken model can't be hammered.
    await saveDailyDrop(userId, cached?.payload ?? { drop: [], archetype: '' }).catch(() => {});
    if (cached && usable) return NextResponse.json({ ...cached.payload, date: new Date().toDateString(), cached: true });
    return NextResponse.json({ error: 'Daily Drop is unavailable right now. Try again soon.' }, { status: 502 });
  }

  const itemMap = new Map(unseenItems.map(i => [i.id, i]));
  const drop = picks
    .map(p => ({ ...itemMap.get(p.id), reason: p.reason }))
    .filter(p => p.id);

  const payload: DropPayload = { drop, archetype: dna.archetype };
  // Always saved (even if empty) so the attempt counts toward the daily cap; an empty
  // cached drop is treated as unusable above and regenerated until the cap is hit.
  await saveDailyDrop(userId, payload).catch(err => console.error('Daily drop cache write failed:', err));
  return NextResponse.json({ ...payload, date: new Date().toDateString() });
}
