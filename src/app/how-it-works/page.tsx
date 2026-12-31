import type { Metadata } from "next";
import Link from "next/link";
import { OutlookLine, StatusPill, UsualBadge } from "@/components/bits";
import { MIN_DAYS_PER_CELL } from "@/lib/typical";
import { statusMeta } from "@/lib/wait-format";

export const metadata: Metadata = {
    title: "How it works",
    description: "What posted waits, usual waits, the forecast and “go now” mean on Line Magic, and how far to trust each one.",
};

/**
 * Walk-forward backtest of the forecast (npm run backtest:usual, results in the
 * README): its average miss in minutes, next to assuming the posted wait stays
 * put, and how often its advice held. Update these when it is re-tested.
 */
const BACKTEST = {
    rides: 17,
    days: 42,
    averageMiss: [
        { ahead: "30 minutes", forecast: 7.5, sign: 8.1 },
        { ahead: "1 hour", forecast: 8.0, sign: 9.3 },
        { ahead: "2 hours", forecast: 8.7, sign: 10.9 },
        { ahead: "4 hours", forecast: 9.6, sign: 13.4 },
    ],
    goNowHeld: 75,
    betterLaterHeld: 87,
};

const STATUSES = [
    { status: "OPERATING", wait: 20, stale: false, text: "Running, with a wait on the sign." },
    { status: "DOWN", wait: null, stale: false, text: "Stopped without warning. Often back within the hour, so check again before crossing the park." },
    { status: "CLOSED", wait: null, stale: false, text: "Outside the ride’s hours." },
    { status: "REFURBISHMENT", wait: null, stale: false, text: "Out for days or weeks." },
    { status: "OPERATING", wait: 20, stale: true, text: "The last reading is over 20 minutes old. You still see it, but it isn’t treated as current." },
];

export default function HowItWorksPage() {
    return (
        <div className="lm-shell lm-prose" style={{ width: "min(1000px,100%)", paddingBlock: "clamp(26px,5vh,56px) clamp(36px,7vh,72px)" }}>
            <h1 className="font-serif" style={{ margin: "0 0 12px", fontWeight: 700, fontSize: "clamp(36px,6vw,58px)", lineHeight: 1.02, letterSpacing: "-0.4px" }}>How it works</h1>
            <p style={{ fontSize: "clamp(16.5px,1.6vw,18.5px)", marginBottom: "clamp(20px,3vh,32px)" }}>
                Line Magic puts three things side by side: what the sign says, what it usually says, and where it is probably going. Here is what each label means and how far to trust it.
            </p>

            <div className="lm-panel" style={{ padding: "0 clamp(18px,3.4vw,40px)" }}>
                <Entry id="posted" title="Posted wait" sample={<><span style={{ fontWeight: 800, fontSize: 40, lineHeight: 1, color: "var(--mod)" }}>40</span><span style={{ marginLeft: 5, fontWeight: 600, color: "var(--ink-3)" }}>min posted</span></>}>
                    <p>
                        <strong>The number on the sign at the ride.</strong> We collect it every few minutes, and an open page checks for a new one every minute.
                    </p>
                    <p>
                        It is the park&apos;s own estimate, not a measurement. It moves in steps of about five minutes, it can lag behind the real line, and parks sometimes round it up. Treat it as a good guide, not a promise.
                    </p>
                    <p>
                        <strong>A 0 usually means no wait is posted yet</strong>, not that you can walk straight on. It is common in the first minutes after opening, and the home page never suggests a ride because of it.
                    </p>
                    <p>The color shows the length at a glance: green up to 20 minutes, amber up to 45, red beyond that.</p>
                </Entry>

                <Entry id="usual" title="Usual for this hour" sample={<UsualBadge verdict={{ kind: "quieter", usual: 55, delta: -15, label: "", short: "15 min under usual", color: "var(--open)" }} style={{ fontSize: 15.5 }} />}>
                    <p>
                        <strong>What this ride normally posts at this time of day.</strong> For each half hour we take the middle value from the last four weeks. Monday to Thursday and Friday to Sunday are kept apart, because they run differently.
                    </p>
                    <p>
                        A wait is only called quieter or busier than usual when it falls outside the ride&apos;s normal range, the middle half of recent days, and the gap is big enough to matter: at least five minutes and a fifth of the usual wait.
                    </p>
                    <p>
                        <strong>Where it falls short:</strong> four weeks can&apos;t know about a holiday or a special event, so on those days &ldquo;usual&rdquo; may be low. A half hour with fewer than {MIN_DAYS_PER_CELL} days behind it shows nothing.
                    </p>
                </Entry>

                <Entry id="forecast" title="The forecast" sample={<ForecastSketch />}>
                    <p>
                        <strong>Where the line is likely to be over the next four hours.</strong> It starts from the wait posted now, looks at how today has been running against usual, and follows the shape of a usual day from there. If the ride is 15 minutes over usual, the forecast stays over usual too, and drifts back as it looks further ahead.
                    </p>
                    <p>
                        The shaded band around it is the likely range. <strong>The wait lands inside about half the time</strong>, so a wide band is a plain way of saying &ldquo;hard to call.&rdquo;
                    </p>
                    <p>
                        We test the forecast on days it hasn&apos;t seen, against simply assuming the sign won&apos;t change. In the last test, over {BACKTEST.days} days and {BACKTEST.rides} rides, it was closer at every distance. This is how far off each was on average, in minutes:
                    </p>
                    <table style={{ width: "min(420px,100%)", margin: "0 0 16px", borderCollapse: "collapse", fontSize: 15.5 }}>
                        <thead>
                            <tr style={{ textAlign: "left", color: "var(--ink-3)", fontSize: 14 }}>
                                <th scope="col" style={{ padding: "6px 0", fontWeight: 600 }}>Looking ahead</th>
                                <th scope="col" style={{ padding: "6px 0", fontWeight: 600, textAlign: "right" }}>Forecast</th>
                                <th scope="col" style={{ padding: "6px 0", fontWeight: 600, textAlign: "right" }}>Sign unchanged</th>
                            </tr>
                        </thead>
                        <tbody>
                            {BACKTEST.averageMiss.map((r) => (
                                <tr key={r.ahead} style={{ borderTop: "1px solid var(--line)" }}>
                                    <th scope="row" style={{ padding: "8px 0", textAlign: "left", fontWeight: 600 }}>{r.ahead}</th>
                                    <td style={{ padding: "8px 0", textAlign: "right", fontWeight: 800, fontVariantNumeric: "tabular-nums" }}>{r.forecast.toFixed(1)}</td>
                                    <td style={{ padding: "8px 0", textAlign: "right", color: "var(--ink-2)", fontVariantNumeric: "tabular-nums" }}>{r.sign.toFixed(1)}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                    <p>For the next half hour the sign is nearly as good. The forecast earns its keep when you are deciding about later. It can&apos;t foresee a breakdown, a parade letting out or a change in the weather.</p>
                </Entry>

                <Entry
                    id="timing"
                    title="Go now, or better later"
                    sample={
                        <span style={{ display: "grid", gap: 8 }}>
                            <OutlookLine advice={{ kind: "go", title: "", detail: "", at: "2026-06-02T22:00:00Z", wait: 60 }} style={{ fontSize: 15 }} />
                            <OutlookLine advice={{ kind: "wait", title: "", detail: "", at: "2026-06-03T03:30:00Z", wait: 25 }} style={{ fontSize: 15 }} />
                        </span>
                    }
                >
                    <p><strong>The forecast turned into a suggestion, when it is clear enough to act on.</strong></p>
                    <ul>
                        <li><strong>Go now</strong> means the line is expected to grow by at least 10 minutes within two hours. In testing it did get longer {BACKTEST.goNowHeld}% of the time.</li>
                        <li><strong>Better later</strong>, or &ldquo;shorter around 8:30 PM,&rdquo; means a wait at least 10 minutes shorter is expected within four hours. In testing the line did get shorter {BACKTEST.betterLaterHeld}% of the time.</li>
                    </ul>
                    <p>In both cases the change also has to stand clear of the forecast&apos;s own margin of error. When it doesn&apos;t, cards show no hint and the ride page says there is no clear reason to wait.</p>
                    <p>
                        <strong>Ride this next</strong> on the home page combines these. It looks for the ride that saves you the most minutes, against its usual wait or the climb ahead, and counts a long line against it. It doesn&apos;t know where you are standing.
                    </p>
                </Entry>

                <Entry id="status" title="Ride status" sample={null}>
                    <dl style={{ margin: 0, display: "grid", gap: 14 }}>
                        {STATUSES.map((s) => (
                            <div key={s.text} style={{ display: "flex", flexWrap: "wrap", gap: "6px 14px", alignItems: "baseline" }}>
                                <dt style={{ flex: "0 0 158px" }}><StatusPill status={statusMeta(s.status, s.wait, { stale: s.stale })} size="md" /></dt>
                                <dd style={{ margin: 0, flex: "1 1 240px", fontSize: 16, lineHeight: 1.55, color: "var(--ink-2)" }}>{s.text}</dd>
                            </div>
                        ))}
                    </dl>
                </Entry>

                <Entry id="data" title="Where the numbers come from" sample={null}>
                    <p>
                        Posted waits come from the public <a href="https://themeparks.wiki" className="lm-link" rel="noreferrer">themeparks.wiki</a> feed. The usual waits and the forecast are worked out here from our own record of it. All times are park time (Pacific), wherever you are.
                    </p>
                    <p>Your saved rides and theme are kept in your browser, not in an account.</p>
                    <Link href="/wait-times" className="lm-btn lm-btn-gold" style={{ marginTop: 8 }}>See every wait time</Link>
                </Entry>
            </div>
        </div>
    );
}

/** One label: how it looks on the site on the left, what it means on the right. */
function Entry({ id, title, sample, children }: { id: string; title: string; sample: React.ReactNode; children: React.ReactNode }) {
    return (
        <section id={id} aria-labelledby={`${id}-title`} className="lm-entry">
            <div>
                <h2 id={`${id}-title`} className="lm-h2" style={{ fontSize: "clamp(25px,2.6vw,30px)" }}>{title}</h2>
                {sample && <div style={{ marginTop: 14 }}>{sample}</div>}
            </div>
            <div>{children}</div>
        </section>
    );
}

/** A small picture of the ride page's chart: today so far, then the forecast and its band. */
function ForecastSketch() {
    return (
        <svg viewBox="0 0 240 110" width="240" height="110" role="img" aria-label="Sketch of a forecast: a solid line for today so far, then a dashed line inside a band that widens with time." style={{ maxWidth: "100%", height: "auto" }}>
            <path d="M110 58 C140 40 165 26 236 30 L236 78 C180 62 145 58 110 58 Z" style={{ fill: "var(--gold)", opacity: 0.22 }} />
            <path d="M4 88 C30 84 40 66 62 70 S92 62 110 58" style={{ fill: "none", stroke: "var(--gold)", strokeWidth: 3, strokeLinecap: "round" }} />
            <path d="M110 58 C142 48 170 44 236 53" style={{ fill: "none", stroke: "var(--gold)", strokeWidth: 2.6, strokeDasharray: "6 6", strokeLinecap: "round" }} />
            <circle cx="110" cy="58" r="5.5" style={{ fill: "var(--gold)", stroke: "var(--ink)", strokeWidth: 2 }} />
            <text x="110" y="100" textAnchor="middle" style={{ fill: "var(--ink)", fontSize: 13, fontWeight: 700 }}>Now</text>
            <text x="236" y="100" textAnchor="end" style={{ fill: "var(--ink-3)", fontSize: 13 }}>4 hours ahead</text>
        </svg>
    );
}
