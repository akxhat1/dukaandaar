import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import {
  CORS_HEADERS,
  authenticateAndLogContext,
  callGeminiJson,
  jsonResponse,
  logAiRequest,
  validateAndSanitizeAiResponse,
  type ProductSummary,
} from '../_shared/aiContract.ts';

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: CORS_HEADERS });
  }
  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405);
  }

  let actorId = '';
  let adminClient: Awaited<ReturnType<typeof authenticateAndLogContext>>['adminClient'] | null = null;
  let inputChars = 0;

  try {
    const authCtx = await authenticateAndLogContext(req);
    actorId = authCtx.userId;
    adminClient = authCtx.adminClient;

    const body = (await req.json()) as {
      text?: string;
      shop_id?: string;
      mode?: 'order' | 'bill';
      products?: ProductSummary[];
    };

    const text = (body.text ?? '').trim();
    const shopId = body.shop_id ?? '';
    const mode = body.mode === 'bill' ? 'bill' : 'order';
    const products = Array.isArray(body.products) ? body.products : [];
    inputChars = text.length;

    if (!text || !shopId || products.length === 0) {
      return jsonResponse({
        intent: 'unknown',
        items: [],
        ambiguities: ['Provide text, shop_id, and shop products.'],
      });
    }

    // Detect "pichli baar wala order" (Section 9.5)
    const lower = text.toLowerCase();
    if (
      mode === 'order' &&
      (lower.includes('pichli baar') ||
        lower.includes('pichhla order') ||
        lower.includes('last order') ||
        lower.includes('repeat order'))
    ) {
      await logAiRequest(adminClient, actorId, 'parse-order', inputChars, 'reorder_detected');
      return jsonResponse({
        intent: 'create_order',
        items: [],
        ambiguities: [],
        reorder_requested: true,
      });
    }

    const allowedIds = new Set(products.map((p) => p.id));
    const defaultIntent = mode === 'bill' ? 'create_bill' : 'create_order';

    const systemPrompt = `You are DukaanDaar's multilingual order/bill parser (Hindi, Hinglish, and English).
CRITICAL RULES:
1. Prices, stock availability, and payments must NEVER be inferred, calculated, or included in your output.
2. AI output is ONLY a draft. The database decides authoritative prices, stock, and totals.
3. Match items ONLY to product IDs present in the provided catalogue list. NEVER invent a UUID.
4. If multiple products match (e.g. "atta" matches both "Atta 5 kg" and "Atta 10 kg"), set matched_product_id to null, list all matching IDs in candidate_product_ids, and set needs_clarification: true with a short clarification_question.
5. Normalize units: kilo/kg/kilogram -> "kg", litre/liter/ltr -> "litre", gram/gm/g -> "g", ml -> "ml", packet/pkt -> "packet", piece/pc -> "piece", dozen/darjan -> "dozen".
6. Notice Hindi/Hinglish equivalents (e.g. tel=Oil, chini=Sugar, chawal=Rice, doodh=Milk, dahi=Curd, ande=Eggs, tamatar=Tomatoes, pyaaz=Onions, aaloo=Potatoes, sabun=Soap).
7. If the user asks "5 kilo atta" and there is an "Atta (5 kg)" product, match that product with quantity: 1 (or if product is 1 kg/unit price, match the requested pack). Prefer exact variant match when variant includes pack size, otherwise quantity equals the requested number of units.
Return ONLY strict JSON matching:
{
  "intent": "${defaultIntent} | unknown",
  "items": [
    {
      "raw_text": "string",
      "matched_product_id": "uuid or null",
      "candidate_product_ids": ["uuid"],
      "quantity": number,
      "unit": "kg|g|litre|ml|packet|piece|dozen",
      "needs_clarification": boolean,
      "clarification_question": "string or null"
    }
  ],
  "ambiguities": ["string"]
}`;

    const userPrompt = `Mode: ${mode}
User input: ${text}
Shop product catalogue summary:
${JSON.stringify(products)}`;

    let attempts = 0;
    while (attempts < 2) {
      attempts++;
      try {
        const parsed = await callGeminiJson({
          systemPrompt,
          userParts: [{ text: userPrompt }],
        });
        const checked = validateAndSanitizeAiResponse(parsed, allowedIds, defaultIntent);
        if (checked.valid) {
          await logAiRequest(adminClient, actorId, 'parse-order', inputChars, 'ok');
          return jsonResponse(checked.response);
        }
      } catch (innerErr) {
        if (attempts >= 2) {
          const msg = innerErr instanceof Error ? innerErr.message : 'AI_FAILED';
          await logAiRequest(adminClient, actorId, 'parse-order', inputChars, msg.slice(0, 80));
          return jsonResponse({
            intent: 'unknown',
            items: [],
            ambiguities: ['AI parser could not match items automatically. Use manual selection below.'],
            fallback_reason: msg.includes('GEMINI_UNAVAILABLE') ? 'gemini_unavailable' : 'parse_failed',
          });
        }
      }
    }

    await logAiRequest(adminClient, actorId, 'parse-order', inputChars, 'unknown_fallback');
    return jsonResponse({
      intent: 'unknown',
      items: [],
      ambiguities: ['Could not parse items cleanly. Please pick products manually.'],
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Request failed';
    if (adminClient && actorId) {
      await logAiRequest(adminClient, actorId, 'parse-order', inputChars, `error:${message.slice(0, 60)}`);
    }
    const status = message.startsWith('UNAUTHORIZED') ? 401 : 500;
    return jsonResponse({
      intent: 'unknown',
      items: [],
      ambiguities: [message],
      fallback_reason: message.includes('GEMINI_UNAVAILABLE') ? 'gemini_unavailable' : 'error',
    }, status);
  }
});
