import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { fromModel, ModelReceiptSchema, type ModelReceipt, type Receipt } from "./receipt";
import { dropNettedSavings, validateReceipt, type Validation } from "./validate";

const MODEL = "claude-haiku-5-5";

const INSTRUCTIONS = `Read this receipt photo and return its contents as JSON.

Items:
- One entry per purchased line, in the order printed. Copy the name as printed (expand obvious abbreviations only if you are sure).
- quantity is the count printed for the line (1 if none). line_total is the line's printed price; unit_price is the per-unit price only if printed, else null.
- Weighed items (e.g. "1.32 lb @ $3.99/lb"): quantity 1, line_total is the printed line price.
- category: alcohol for beer, wine, spirits and cocktails; drink for other drinks; food; household for cleaning, paper, toiletries and other non-food goods; other otherwise.
- NEVER list these as items: subtotal, tax, total, balance, amount due, tip or gratuity lines, payment lines (cash, card, change), loyalty point lines, or "you saved" summaries.
- A line that only voids or removes an earlier item: drop both lines.

Discounts: coupons, member savings, promos, comps that are their own line and get subtracted to reach the subtotal. amount is the positive amount taken off.
- Many grocery receipts print the sale price as the line price and add a note beside it such as "Saved 1.50" or "You saved". Those notes are NOT discounts: the price already includes them. Only list a discount if the line items, as printed, add up to more than the subtotal.

Totals: subtotal, each tax line separately, fees (service charges, delivery, bag fees, deposits), tip and total, exactly as printed. Use null for anything not printed. NEVER invent a tip: if no tip is printed or handwritten, tip is null. If a tip and a new total are handwritten, use those.

Position: for every item and discount, y_top and y_bottom give where that line sits on the photo, as fractions of the image height (0 = top edge, 1 = bottom edge). Estimate as well as you can.

notes: one short sentence on anything you were unsure about (blurry, cut off, handwritten), or "" if nothing.`;

export class ScanError extends Error {}

export interface ScanResult {
  receipt: Receipt;
  validation: Validation;
  /** 1 if the first read added up, 2 if it needed the re-ask. */
  attempts: number;
}

type MediaType = "image/jpeg" | "image/png" | "image/webp" | "image/gif";

export async function scanReceipt(imageBase64: string, mediaType: MediaType): Promise<ScanResult> {
  const client = new Anthropic();
  const format = zodOutputFormat(ModelReceiptSchema);

  const messages: Anthropic.MessageParam[] = [
    {
      role: "user",
      content: [
        { type: "image", source: { type: "base64", media_type: mediaType, data: imageBase64 } },
        { type: "text", text: INSTRUCTIONS },
      ],
    },
  ];

  const first = await read(client, messages, format);
  const firstReceipt = dropNettedSavings(fromModel(first.parsed));
  const firstCheck = validateReceipt(firstReceipt);
  if (firstCheck.ok) return { receipt: firstReceipt, validation: firstCheck, attempts: 1 };

  // One re-ask, telling the model exactly what doesn't add up.
  messages.push(
    // The parsed JSON, re-serialized: never empty, unlike the raw text could be.
    { role: "assistant", content: JSON.stringify(first.parsed) },
    {
      role: "user",
      content: `Those numbers don't add up:\n- ${firstCheck.messages.join("\n- ")}\n\nLook at the photo again, line by line, and return the corrected JSON. If the receipt itself really doesn't add up, return what is printed.`,
    },
  );
  let second;
  try {
    second = await read(client, messages, format);
  } catch (error) {
    // The first read is still usable; the review screen shows what doesn't add up.
    console.warn("re-read failed, keeping the first read", error);
    return { receipt: firstReceipt, validation: firstCheck, attempts: 2 };
  }
  const secondReceipt = dropNettedSavings(fromModel(second.parsed));
  const secondCheck = validateReceipt(secondReceipt);

  // Keep whichever read has fewer failed math checks, then fewer warnings; ties go to the re-read.
  const score = (v: Validation) => [v.checks.filter((c) => !c.ok).length, v.messages.length];
  const [secondFailed, secondWarnings] = score(secondCheck);
  const [firstFailed, firstWarnings] = score(firstCheck);
  if (secondFailed < firstFailed || (secondFailed === firstFailed && secondWarnings <= firstWarnings)) {
    return { receipt: secondReceipt, validation: secondCheck, attempts: 2 };
  }
  return { receipt: firstReceipt, validation: firstCheck, attempts: 2 };
}

async function read(
  client: Anthropic,
  messages: Anthropic.MessageParam[],
  format: ReturnType<typeof zodOutputFormat<typeof ModelReceiptSchema>>,
): Promise<{ parsed: ModelReceipt }> {
  const response = await client.messages.parse({
    model: MODEL,
    max_tokens: 16000,
    messages,
    output_config: { format },
  });

  if (response.stop_reason === "refusal") {
    throw new ScanError("The model declined to read this image. Try another photo.");
  }
  if (response.stop_reason === "max_tokens") {
    throw new ScanError("The receipt was too long to read in one go.");
  }
  if (!response.parsed_output) {
    throw new ScanError("Couldn't read the receipt. Try a clearer, flatter photo.");
  }
  return { parsed: response.parsed_output };
}
