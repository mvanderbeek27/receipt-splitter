import { getPhoto } from "@/lib/bills";
import { handle } from "@/lib/api";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const { id } = await params;
    const { photo, type } = await getPhoto(id);
    return new Response(new Uint8Array(photo), {
      headers: {
        // Only image types are accepted on upload; nosniff stops a browser guessing anything else.
        "content-type": ["image/jpeg", "image/png", "image/webp"].includes(type) ? type : "application/octet-stream",
        "x-content-type-options": "nosniff",
        "cache-control": "private, max-age=86400, immutable",
      },
    });
  });
}
