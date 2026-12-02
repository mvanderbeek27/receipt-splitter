import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { fromModel, ModelReceiptSchema, type ModelReceipt, type Receipt } from "./receipt";
import { repairRead, validateReceipt, type Validation } from "./validate";

const MODEL = "claude-haiku-5-5";

const INSTRUCTIONS = `Read this receipt photo and return its contents as JSON.

Items:
- One entry per purchased line, in the order printed.
- name: the item text exactly as printed, abbreviations and all (leave out item numbers and barcodes).
- display_name: what the product is, in plain words and normal capitalization, the way a roommate would say it, e.g. "KS ORG BNNA" -> "Organic bananas", "GV 2% MLK GAL" -> "2% milk, gallon", "HNY CRSP APL" -> "Honeycrisp apples". Leave out brand names when the line also says what the product is. Keep details that tell two similar items apart (flavor, variety, size). If the line is only a brand, or you can't tell what the product is, don't guess: keep the printed words, cleaned up (e.g. "KODIAK" -> "Kodiak", "FRZ VEG MIX" -> "Frz veg mix").
- quantity is the count printed for the line (1 if none). line_total is the number in the price column on that same line, exactly as printed; unit_price is the per-unit price only if printed, else null.
- NEVER change a printed price, for example to subtract a saving or to make the totals add up. If the photo is tilted or crumpled, follow each line across carefully so the price matches its name.
- A bottle deposit, bag fee or similar charge printed among the items, before the subtotal, is an item (category other).
- Weighed items (e.g. "1.32 lb @ $3.99/lb"): quantity 1, line_total is the printed line price.
- category: alcohol for beer, wine, spirits and cocktails; drink for other drinks; food; household for cleaning, paper, toiletries and other non-food goods; other otherwise.
- NEVER list these as items: subtotal, tax, total, balance, amount due, tip or gratuity lines, payment lines (cash, card, change), loyalty point lines, or "you saved" summaries.
- A line that only voids or removes an earlier item: drop both lines.

Discounts: coupons, member savings, promos and comps printed as their own line with an amount taken off. amount is the positive amount taken off.
- A note beside an item such as "Saved 1.50" or "You saved" is NOT a discount: the line price already includes it. Leave such notes out entirely.

Totals: subtotal, each tax line separately, fees (only charges printed after the subtotal, such as service charges or delivery), tip and total, exactly as printed. Use null for anything not printed. NEVER invent a tip: if no tip is printed or handwritten, tip is null. If a tip and a new total are handwritten, use those.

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
  const firstReceipt = repairRead(fromModel(first.parsed));
  const firstCheck = validateReceipt(firstReceipt);
  if (firstCheck.ok) return { receipt: firstReceipt, validation: firstCheck, attempts: 1 };

  // One re-ask, telling the model exactly what doesn't add up.
  messages.push(
    // The parsed JSON, re-serialized: never empty, unlike the raw text could be.
    { role: "assistant", content: JSON.stringify(first.parsed) },
    {
      role: "user",
      content: `Those numbers don't add up:\n- ${firstCheck.messages.join("\n- ")}\n\nLook at the photo again, line by line, and return the corrected JSON. Fix lines you misread, but never change a price to force the totals to match. If the receipt itself really doesn't add up, return what is printed.`,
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
  const secondReceipt = repairRead(fromModel(second.parsed));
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
