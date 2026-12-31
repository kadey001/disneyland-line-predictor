/**
 * Fixed decorative sky behind every page: stars and fireflies at night, clouds
 * by day. The two sets of scenery are switched by the theme class in CSS, so
 * the hidden one costs nothing.
 *
 * The stars are three SVG fields rather than one element per star; two of them
 * fade gently, so the whole sky is a handful of opacity/transform animations
 * the compositor can run without repainting. Positions come from a seeded RNG
 * evaluated at module load, which keeps the markup stable. Purely decorative
 * and aria-hidden, and a server component (ships no JS).
 */

function rng(seed: number) {
    let t = seed >>> 0;
    return () => {
        t += 0x6d2b79f5;
        let x = Math.imul(t ^ (t >>> 15), 1 | t);
        x ^= x + Math.imul(x ^ (x >>> 7), 61 | x);
        return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
    };
}

const R = rng(20240707);

const starField = (count: number, maxRadius: number) =>
    Array.from({ length: count }, () => ({
        cx: `${(R() * 100).toFixed(1)}%`,
        // Thinner toward the horizon, where the sky is still glowing.
        cy: `${(R() ** 1.4 * 94).toFixed(1)}%`,
        r: (0.4 + R() * maxRadius).toFixed(2),
        opacity: (0.35 + R() * 0.65).toFixed(2),
    }));

const STAR_FIELDS = [
    { stars: starField(44, 0.7), twinkle: undefined },
    { stars: starField(14, 1.2), twinkle: { animationDuration: "5s" } },
    { stars: starField(12, 1.2), twinkle: { animationDuration: "7s", animationDelay: "-3s" } },
];

// Kept to the edges and the lower sky, clear of headings and body text.
const FIREFLIES = [
    { left: "3%", top: "46%", duration: "11s" },
    { left: "8%", top: "78%", duration: "13s" },
    { left: "91%", top: "34%", duration: "12s" },
    { left: "95%", top: "70%", duration: "9s" },
    { left: "47%", top: "93%", duration: "14s" },
];

const CLOUDS = [
    { left: "-6%", top: "9%", width: 380, height: 150, duration: "26s" },
    { left: "62%", top: "4%", width: 440, height: 170, duration: "32s" },
    { left: "28%", top: "30%", width: 320, height: 120, duration: "23s" },
];

export default function SkyBackground() {
    return (
        <div aria-hidden="true" className="lm-sky">
            <div className="lm-sky-day">
                {CLOUDS.map((c) => (
                    <span key={c.left} className="lm-cloud" style={{ left: c.left, top: c.top, width: c.width, height: c.height, animationDuration: c.duration }} />
                ))}
            </div>
            <div className="lm-sky-night">
                {STAR_FIELDS.map(({ stars, twinkle }, i) => (
                    <svg key={i} className={twinkle ? "lm-stars lm-stars-twinkle" : "lm-stars"} style={twinkle}>
                        {stars.map((s, j) => (
                            <circle key={j} cx={s.cx} cy={s.cy} r={s.r} opacity={s.opacity} />
                        ))}
                    </svg>
                ))}
                {FIREFLIES.map((f) => (
                    <span key={f.left} className="lm-firefly" style={{ left: f.left, top: f.top, animationDuration: f.duration }} />
                ))}
            </div>
        </div>
    );
}
