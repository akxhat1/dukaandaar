import { createClient } from 'jsr:@supabase/supabase-js@2';

export const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

export interface ProductSummary {
  id: string;
  name: string;
  name_hi?: string | null;
  variant: string;
  unit: string;
}

export interface AIParseItem {
  raw_text: string;
  matched_product_id: string | null;
  candidate_product_ids: string[];
  quantity: number | null;
  unit: string | null;
  needs_clarification: boolean;
  clarification_question: string | null;
  action?: 'set' | 'add' | 'remove' | 'out_of_stock';
}

export interface AIParseResponse {
  intent: 'create_order' | 'update_inventory' | 'create_bill' | 'unknown';
  items: AIParseItem[];
  ambiguities: string[];
  reorder_requested?: boolean;
  fallback_reason?: string;
}

export function normalizeUnit(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const u = raw.trim().toLowerCase();
  if (['kg', 'kilo', 'kilos', 'kilogram', 'kilograms', 'किलो'].includes(u)) return 'kg';
  if (['g', 'gm', 'gms', 'gram', 'grams', 'ग्राम'].includes(u)) return 'g';
  if (['litre', 'liter', 'litres', 'liters', 'ltr', 'l', 'लीटर'].includes(u)) return 'litre';
  if (['ml', 'millilitre', 'milliliter', 'मिली'].includes(u)) return 'ml';
  if (['packet', 'packets', 'pkt', 'pkts', 'pack', 'पैकेट'].includes(u)) return 'packet';
  if (['piece', 'pieces', 'pc', 'pcs', 'nag', 'पीस'].includes(u)) return 'piece';
  if (['dozen', 'dozens', 'dz', 'darjan', 'दर्जन'].includes(u)) return 'dozen';
  return u;
}

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
  });
}

export async function authenticateAndLogContext(req: Request) {
  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const authHeader = req.headers.get('Authorization');

  if (!supabaseUrl || !serviceKey) {
    throw new Error('SERVER_MISCONFIGURED: Missing Supabase runtime environment');
  }
  if (!authHeader) {
    throw new Error('UNAUTHORIZED: Missing authorization token');
  }

  const adminClient = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const jwt = authHeader.replace(/^Bearer\s+/i, '');
  const { data, error } = await adminClient.auth.getUser(jwt);
  if (error || !data.user) {
    throw new Error('UNAUTHORIZED: Invalid session');
  }

  return { adminClient, userId: data.user.id };
}

export async function logAiRequest(
  adminClient: ReturnType<typeof createClient>,
  actorId: string,
  kind: 'parse-order' | 'parse-inventory' | 'parse-image',
  inputChars: number,
  status: string
): Promise<void> {
  await adminClient.from('ai_requests').insert({
    actor_id: actorId,
    kind,
    input_chars: Math.max(0, Math.floor(inputChars)),
    status,
  });
}

export function validateAndSanitizeAiResponse(
  raw: unknown,
  allowedIds: Set<string>,
  defaultIntent: AIParseResponse['intent']
): { valid: boolean; response: AIParseResponse } {
  if (!raw || typeof raw !== 'object') {
    return {
      valid: false,
      response: { intent: 'unknown', items: [], ambiguities: ['Invalid AI response format'] },
    };
  }

  const obj = raw as Record<string, unknown>;
  const intentRaw = typeof obj.intent === 'string' ? obj.intent : 'unknown';
  const allowedIntents = new Set(['create_order', 'update_inventory', 'create_bill', 'unknown']);
  const intent = (allowedIntents.has(intentRaw) ? intentRaw : defaultIntent) as AIParseResponse['intent'];

  if (!Array.isArray(obj.items)) {
    return {
      valid: false,
      response: { intent: 'unknown', items: [], ambiguities: ['Missing items array'] },
    };
  }

  const cleanItems: AIParseItem[] = [];
  for (const entry of obj.items) {
    if (!entry || typeof entry !== 'object') continue;
    const item = entry as Record<string, unknown>;

    const matchedId =
      typeof item.matched_product_id === 'string' && item.matched_product_id.trim() !== ''
        ? item.matched_product_id.trim()
        : null;

    if (matchedId !== null && !allowedIds.has(matchedId)) {
      return {
        valid: false,
        response: { intent: 'unknown', items: [], ambiguities: ['Unknown product id returned by model'] },
      };
    }

    const candidatesRaw = Array.isArray(item.candidate_product_ids) ? item.candidate_product_ids : [];
    const candidateIds: string[] = [];
    for (const cid of candidatesRaw) {
      if (typeof cid === 'string' && allowedIds.has(cid)) {
        candidateIds.push(cid);
      }
    }

    let qty: number | null = null;
    if (typeof item.quantity === 'number' && Number.isFinite(item.quantity) && item.quantity >= 0) {
      qty = Math.min(999, item.quantity);
    } else if (typeof item.quantity === 'string' && item.quantity.trim() !== '') {
      const parsed = Number(item.quantity);
      if (Number.isFinite(parsed) && parsed >= 0) qty = Math.min(999, parsed);
    }

    const actionRaw = typeof item.action === 'string' ? item.action : undefined;
    const validActions = new Set(['set', 'add', 'remove', 'out_of_stock']);

    cleanItems.push({
      raw_text: typeof item.raw_text === 'string' ? item.raw_text : '',
      matched_product_id: matchedId,
      candidate_product_ids: candidateIds,
      quantity: qty,
      unit: normalizeUnit(typeof item.unit === 'string' ? item.unit : null),
      needs_clarification: Boolean(item.needs_clarification) || (matchedId === null && candidateIds.length > 0),
      clarification_question:
        typeof item.clarification_question === 'string' ? item.clarification_question : null,
      ...(actionRaw && validActions.has(actionRaw)
        ? { action: actionRaw as AIParseItem['action'] }
        : {}),
    });
  }

  const ambiguities = Array.isArray(obj.ambiguities)
    ? obj.ambiguities.filter((a): a is string => typeof a === 'string')
    : [];

  return {
    valid: true,
    response: {
      intent,
      items: cleanItems,
      ambiguities,
      reorder_requested: Boolean(obj.reorder_requested),
    },
  };
}

export async function callGeminiJson(params: {
  systemPrompt: string;
  userParts: Array<{ text?: string; inlineData?: { mimeType: string; data: string } }>;
}): Promise<unknown> {
  const apiKey = Deno.env.get('GEMINI_API_KEY');
  const model = Deno.env.get('GEMINI_MODEL') || 'gemini-2.5-flash';

  if (!apiKey) {
    throw new Error('GEMINI_UNAVAILABLE: GEMINI_API_KEY secret is not configured');
  }

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model
  )}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: params.systemPrompt }] },
      contents: [{ role: 'user', parts: params.userParts }],
      generationConfig: {
        temperature: 0.1,
        responseMimeType: 'application/json',
      },
    }),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`GEMINI_HTTP_${res.status}: ${errText.slice(0, 200)}`);
  }

  const data = await res.json();
  const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (typeof text !== 'string' || !text.trim()) {
    throw new Error('GEMINI_EMPTY_RESPONSE');
  }

  const cleaned = text.replace(/^```json\s*/i, '').replace(/```\s*$/i, '').trim();
  return JSON.parse(cleaned);
}
