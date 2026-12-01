"""Draw a fake restaurant receipt and a matching "model output" for demo mode.

Writes public/sample-receipt.png and src/lib/sample-receipt.json. The JSON
deliberately includes one mistake (the subtotal read as an item) so the
review screen's red banner and suspect-line marking can be tried without an API key.

Run from web/:  python3 scripts/make-sample-receipt.py
"""

import json
from PIL import Image, ImageDraw, ImageFont

W, LINE, PAD = 640, 34, 40
FONT = ImageFont.truetype("/usr/share/fonts/TTF/FiraMono-Bold.ttf", 22)

items = [
    ("Wings (12)", 1, 16.00, "food"),
    ("Margherita Pizza", 1, 18.50, "food"),
    ("Caesar Salad", 1, 11.00, "food"),
    ("IPA Draft", 3, 21.00, "alcohol"),
    ("Coke", 2, 6.00, "drink"),
    ("Garlic Knots", 1, 7.50, "food"),
]
discount = ("Happy Hour", 4.00)
subtotal = sum(i[2] for i in items) - discount[1]
tax = round(subtotal * 0.08875, 2)
total = round(subtotal + tax, 2)

rows = [
    ("center", "LUPE'S PIZZERIA"),
    ("center", "412 Main St"),
    ("center", "11/28/2026  8:42 PM"),
    ("rule", ""),
]
item_rows_start = len(rows)
for name, qty, price, _ in items:
    rows.append(("pair", f"{qty} {name}", f"{price:.2f}"))
rows.append(("pair", discount[0], f"-{discount[1]:.2f}"))
rows.append(("rule", ""))
rows.append(("pair", "Subtotal", f"{subtotal:.2f}"))
rows.append(("pair", "Sales Tax", f"{tax:.2f}"))
rows.append(("pair", "TOTAL", f"{total:.2f}"))
rows.append(("rule", ""))
rows.append(("pair", "VISA ****4417", f"{total:.2f}"))
rows.append(("center", "Thank you!"))

H = PAD * 2 + LINE * len(rows)
img = Image.new("RGB", (W, H), (250, 248, 240))
d = ImageDraw.Draw(img)
for n, row in enumerate(rows):
    y = PAD + n * LINE
    kind = row[0]
    if kind == "center":
        tw = d.textlength(row[1], font=FONT)
        d.text(((W - tw) / 2, y), row[1], fill=(30, 30, 30), font=FONT)
    elif kind == "rule":
        d.line((PAD, y + LINE / 2, W - PAD, y + LINE / 2), fill=(120, 120, 120), width=2)
    else:
        d.text((PAD, y), row[1], fill=(30, 30, 30), font=FONT)
        tw = d.textlength(row[2], font=FONT)
        d.text((W - PAD - tw, y), row[2], fill=(30, 30, 30), font=FONT)
img.save("public/sample-receipt.png")


def band(row_index):
    top = PAD + row_index * LINE
    return round(top / H, 4), round((top + LINE) / H, 4)


model_items = []
for k, (name, qty, price, cat) in enumerate(items):
    t, b = band(item_rows_start + k)
    model_items.append({
        "name": name, "quantity": qty, "unit_price": round(price / qty, 2) if qty > 1 else None,
        "line_total": price, "category": cat, "y_top": t, "y_bottom": b,
    })
# The deliberate mistake: subtotal read as an item.
t, b = band(item_rows_start + len(items) + 2)
model_items.append({"name": "Subtotal", "quantity": 1, "unit_price": None, "line_total": round(subtotal, 2),
                    "category": "other", "y_top": t, "y_bottom": b})
t, b = band(item_rows_start + len(items))
out = {
    "merchant": "Lupe's Pizzeria",
    "date": "2026-11-28",
    "items": model_items,
    "discounts": [{"name": discount[0], "amount": discount[1], "y_top": t, "y_bottom": b}],
    "subtotal": round(subtotal, 2),
    "taxes": [{"name": "Sales Tax", "amount": tax}],
    "fees": [],
    "tip": None,
    "total": total,
    "notes": "",
}
with open("src/lib/sample-receipt.json", "w") as f:
    json.dump(out, f, indent=2)
print("subtotal", subtotal, "tax", tax, "total", total)
