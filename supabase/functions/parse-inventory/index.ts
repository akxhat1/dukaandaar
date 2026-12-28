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
      products?: ProductSummary[];
    };

    const text = (body.text ?? '').trim();
    const shopId = body.shop_id ?? '';
    const products = Array.isArray(body.products) ? body.products : [];
    inputChars = text.length;

    if (!text || !shopId || products.length === 0) {
      return jsonResponse({
        intent: 'unknown',
        items: [],
        ambiguities: ['Provide text, shop_id, and products.'],
      });
    }

    const allowedIds = new Set(products.map((p) => p.id));

    const systemPrompt = `You are DukaanDaar's multilingual inventory command parser (Hindi, Hinglish, and English).
CRITICAL RULES:
1. Prices, stock counts, and payments must NEVER be inferred or fabricated. AI output is ONLY a proposed draft change; the shopkeeper must confirm before database update.
2. Match ONLY product IDs from the provided list. Never invent IDs.
3. Determine the action for each item:
   - "out_of_stock": phrases like "khatam ho gaya", "out of stock", "stock zero", "nahi hai" (set quantity: 0).
   - "add": phrases like "aur add kar do", "aaya hai", "restock", "add 20" (quantity: amount to add).
   - "remove": phrases like "kam kar do", "damaged", "nikal do", "reduce by 5" (quantity: amount to remove).
   - "set": phrases like "stock 5 kilo bacha hai", "abhi 10 bacha hai", "set stock to 5" (quantity: target new physical stock).
4. Normalize units (kilo/kg -> kg, litre/ltr -> litre, gram -> g).
Return ONLY strict JSON matching:
{
  "intent": "update_inventory | unknown",
  "items": [
    {
      "raw_text": "string",
      "matched_product_id": "uuid or null",
      "candidate_product_ids": ["uuid"],
      "quantity": number,
      "unit": "kg|g|litre|ml|packet|piece|dozen",
      "action": "set|add|remove|out_of_stock",
      "needs_clarification": boolean,
      "clarification_question": "string or null"
    }
  ],
  "ambiguities": ["string"]
}`;

    const userPrompt = `Command: ${text}
Shop products:
${JSON.stringify(products)}`;

    let attempts = 0;
    while (attempts < 2) {
      attempts++;
      try {
        const parsed = await callGeminiJson({
          systemPrompt,
          userParts: [{ text: userPrompt }],
        });
        const checked = validateAndSanitizeAiResponse(parsed, allowedIds, 'update_inventory');
        if (checked.valid) {
          await logAiRequest(adminClient, actorId, 'parse-inventory', inputChars, 'ok');
          return jsonResponse(checked.response);
        }
      } catch (innerErr) {
        if (attempts >= 2) {
          const msg = innerErr instanceof Error ? innerErr.message : 'AI_FAILED';
          await logAiRequest(adminClient, actorId, 'parse-inventory', inputChars, msg.slice(0, 80));
          return jsonResponse({
            intent: 'unknown',
            items: [],
            ambiguities: ['Could not parse inventory command. Adjust stock manually below.'],
            fallback_reason: msg.includes('GEMINI_UNAVAILABLE') ? 'gemini_unavailable' : 'parse_failed',
          });
        }
      }
    }

    await logAiRequest(adminClient, actorId, 'parse-inventory', inputChars, 'unknown_fallback');
    return jsonResponse({
      intent: 'unknown',
      items: [],
      ambiguities: ['Could not parse command cleanly.'],
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Request failed';
    if (adminClient && actorId) {
      await logAiRequest(adminClient, actorId, 'parse-inventory', inputChars, `error:${message.slice(0, 60)}`);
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
