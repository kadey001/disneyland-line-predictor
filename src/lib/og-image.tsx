import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";

export const OG_SIZE = { width: 1200, height: 630 };

const FONT_DIR = join(process.cwd(), "src/app/fonts");

const STAR = "M32 9 L36.2 26.8 L55 32 L36.2 37.2 L32 55 L27.8 37.2 L9 32 L27.8 26.8 Z";

// x %, y %, size px, opacity: placed by hand to stay clear of the text.
const STARS: [number, number, number, number][] = [
    [6, 14, 4, 0.9], [13, 32, 3, 0.5], [21, 9, 3, 0.7], [31, 18, 4, 0.5], [43, 7, 3, 0.8], [57, 13, 4, 0.6],
    [68, 6, 3, 0.9], [78, 17, 5, 0.7], [88, 9, 3, 0.6], [94, 25, 4, 0.9], [90, 46, 3, 0.5], [96, 62, 3, 0.7],
    [4, 52, 3, 0.7], [9, 71, 4, 0.5], [85, 72, 4, 0.5],
];

/** The Line Magic social card: a serif headline under a gold spark in a night sky. */
export async function renderOgImage({ title, tagline, wordmark = false }: {
    title: string;
    tagline: string;
    /** Adds the brand under the spark, for cards whose headline isn't the brand itself. */
    wordmark?: boolean;
}): Promise<ImageResponse> {
    const [serif, sans] = await Promise.all([
        readFile(join(FONT_DIR, "cormorant-garamond-latin-700.ttf")),
        readFile(join(FONT_DIR, "mulish-latin-500.ttf")),
    ]);
    const titleSize = title.length > 34 ? 76 : title.length > 20 ? 96 : 140;

    return new ImageResponse(
        (
            <div
                style={{
                    width: "100%",
                    height: "100%",
                    display: "flex",
                    flexDirection: "column",
                    alignItems: "center",
                    justifyContent: "center",
                    position: "relative",
                    background: "linear-gradient(180deg, #13112e 0%, #241a4d 55%, #3f2168 100%)",
                    color: "#f4efff",
                    fontFamily: "Mulish",
                    textAlign: "center",
                }}
            >
                {STARS.map(([left, top, size, opacity]) => (
                    <div
                        key={`${left}-${top}`}
                        style={{ position: "absolute", left: `${left}%`, top: `${top}%`, width: size, height: size, borderRadius: size, background: "#fff", opacity }}
                    />
                ))}
                <svg width="120" height="120" viewBox="0 0 64 64">
                    <path d={STAR} fill="#f0d383" />
                </svg>
                {wordmark && (
                    <div style={{ display: "flex", fontFamily: "Cormorant", fontSize: 44 }}>
                        <span>Line</span>
                        <span style={{ color: "#f0d383", marginLeft: 11 }}>Magic</span>
                    </div>
                )}
                <div style={{ display: "flex", justifyContent: "center", maxWidth: 1060, marginTop: 14, fontFamily: "Cormorant", fontSize: titleSize, lineHeight: 1.05, color: wordmark ? "#f4efff" : "#f0d383" }}>
                    {title}
                </div>
                <div style={{ display: "flex", width: 120, height: 3, marginTop: 28, marginBottom: 26, background: "#ecc764", borderRadius: 3 }} />
                <div style={{ display: "flex", fontSize: 34, color: "#cfc5ec" }}>{tagline}</div>
            </div>
        ),
        {
            ...OG_SIZE,
            fonts: [
                { name: "Cormorant", data: serif, weight: 700, style: "normal" },
                { name: "Mulish", data: sans, weight: 500, style: "normal" },
            ],
            // The default is a year, immutable; a ride can be renamed.
            headers: { "Cache-Control": "public, max-age=86400, s-maxage=604800, stale-while-revalidate=86400" },
        },
    );
}
