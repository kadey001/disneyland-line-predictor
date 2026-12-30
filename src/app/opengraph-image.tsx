import { OG_SIZE, renderOgImage } from "@/lib/og-image";
import { SITE_NAME } from "@/lib/site";

export const alt = "Line Magic: live theme-park wait times";
export const size = OG_SIZE;
export const contentType = "image/png";

export default function OpengraphImage() {
    return renderOgImage({ title: SITE_NAME, tagline: "Live theme-park wait times, and what’s usual for the hour" });
}
