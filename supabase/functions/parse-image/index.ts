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
      image_base64?: string;
      mime_type?: string;
      shop_id?: string;
      products?: ProductSummary[];
    };

    const imageBase64 = (body.image_base64 ?? '').trim();
    const mimeType = body.mime_type || 'image/jpeg';
    const shopId = body.shop_id ?? '';
    const products = Array.isArray(body.products) ? body.products : [];
    inputChars = imageBase64.length;

    if (!imageBase64 || !shopId || products.length === 0) {
      return jsonResponse({
        intent: 'unknown',
        items: [],
        ambiguities: ['Provide image_base64, shop_id, and products.'],
      });
    }

    const allowedIds = new Set(products.map((p) => p.id));

    const systemPrompt = `You read handwritten grocery/kirana shopping lists (in English, Hindi, or Hinglish) from photos and draft items matched ONLY to the provided product catalogue IDs.
CRITICAL RULES:
1. Never infer or output prices, stock, or payments. Output is strictly a draft.
2. matched_product_id and candidate_product_ids MUST come only from the provided product IDs.
3. Normalize units: kilo/kg -> kg, litre/ltr -> litre, gram/gm -> g, ml -> ml, packet -> packet, piece -> piece, dozen -> dozen.
Return ONLY strict JSON:
{
  "intent": "create_order | unknown",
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

    let attempts = 0;
    while (attempts < 2) {
      attempts++;
      try {
        const parsed = await callGeminiJson({
          systemPrompt,
          userParts: [
            { text: `Read the handwritten grocery list and match against:\n${JSON.stringify(products)}` },
            { inlineData: { mimeType, data: imageBase64 } },
          ],
        });
        const checked = validateAndSanitizeAiResponse(parsed, allowedIds, 'create_order');
        if (checked.valid) {
          await logAiRequest(adminClient, actorId, 'parse-image', inputChars, 'ok');
          return jsonResponse(checked.response);
        }
      } catch (innerErr) {
        if (attempts >= 2) {
          const msg = innerErr instanceof Error ? innerErr.message : 'AI_FAILED';
          await logAiRequest(adminClient, actorId, 'parse-image', inputChars, msg.slice(0, 80));
          return jsonResponse({
            intent: 'unknown',
            items: [],
            ambiguities: ['Could not read handwritten list. Please type or pick items manually.'],
            fallback_reason: msg.includes('GEMINI_UNAVAILABLE') ? 'gemini_unavailable' : 'parse_failed',
          });
        }
      }
    }

    await logAiRequest(adminClient, actorId, 'parse-image', inputChars, 'unknown_fallback');
    return jsonResponse({
      intent: 'unknown',
      items: [],
      ambiguities: ['Could not read handwritten list.'],
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Request failed';
    if (adminClient && actorId) {
      await logAiRequest(adminClient, actorId, 'parse-image', inputChars, `error:${message.slice(0, 60)}`);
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
