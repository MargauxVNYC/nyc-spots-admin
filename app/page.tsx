import type { Metadata } from "next";
import { requireAdmin } from "../lib/admin";
import { VIBES, vibeLabel } from "../lib/vibes";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Overview · NYC Spots Admin" };

const TZ = "America/New_York";
const dayKey = new Intl.DateTimeFormat("en-CA", { timeZone: TZ });
const dayShort = new Intl.DateTimeFormat("en-US", { timeZone: TZ, month: "short", day: "numeric" });
const hourOf = new Intl.DateTimeFormat("en-US", { timeZone: TZ, hour: "numeric", hourCycle: "h23" });

const formatHour = (h: number) =>
    h === 0 ? "12 AM" : h < 12 ? `${h} AM` : h === 12 ? "12 PM" : `${h - 12} PM`;

export default async function Overview() {
    const { supabase, profile } = await requireAdmin();

    const [{ data: gens }, { data: votes }, { data: profiles }, { data: spots }] = await Promise.all([
        supabase
            .from("generations")
            .select("id, caption, vibe, created_at, user_id, batch_id, image_url, spot_id, model"),
        supabase.from("votes").select("generation_id, value, user_id, created_at"),
        supabase.from("profiles").select("id, first_name, avatar_url"),
        supabase.from("nyc_spots").select("id, name"),
    ]);

    const G = gens ?? [];
    const V = votes ?? [];
    const P = profiles ?? [];
    const profileMap = new Map(P.map((p) => [p.id, p]));
    const spotMap = new Map((spots ?? []).map((s) => [s.id, s.name]));
    const nameOf = (id: string) => profileMap.get(id)?.first_name ?? "Someone";

    // Votes per caption
    const tally = new Map<number, { up: number; down: number }>();
    let ups = 0;
    for (const v of V) {
        const t = tally.get(v.generation_id) ?? { up: 0, down: 0 };
        if (v.value > 0) {
            t.up++;
            ups++;
        } else {
            t.down++;
        }
        tally.set(v.generation_id, t);
    }
    const upOf = (id: number) => tally.get(id)?.up ?? 0;
    const downOf = (id: number) => tally.get(id)?.down ?? 0;
    const scoreOf = (id: number) => upOf(id) - downOf(id);

    // Headline numbers
    const batches = new Map<string, { isUpload: boolean; spotId: number | null }>();
    for (const g of G) batches.set(g.batch_id, { isUpload: !!g.image_url, spotId: g.spot_id });
    const postCount = batches.size;
    const photoPosts = [...batches.values()].filter((b) => b.isUpload).length;
    const photoPct = postCount ? Math.round((photoPosts / postCount) * 100) : 0;
    const upRate = V.length ? Math.round((ups / V.length) * 100) : 0;

    // Last 14 days
    const days = Array.from({ length: 14 }, (_, i) => {
        const d = new Date(Date.now() - (13 - i) * 86_400_000);
        return { key: dayKey.format(d), label: dayShort.format(d), captions: 0, votes: 0 };
    });
    const dayIndex = new Map(days.map((d, i) => [d.key, i]));
    for (const g of G) {
        const i = dayIndex.get(dayKey.format(new Date(g.created_at)));
        if (i !== undefined) days[i].captions++;
    }
    for (const v of V) {
        const i = dayIndex.get(dayKey.format(new Date(v.created_at)));
        if (i !== undefined) days[i].votes++;
    }
    const maxDay = Math.max(1, ...days.map((d) => Math.max(d.captions, d.votes)));

    // Vibe showdown
    const vibeStats = Object.keys(VIBES).map((key) => {
        const mine = G.filter((g) => g.vibe === key);
        const total = mine.reduce((sum, g) => sum + scoreOf(g.id), 0);
        return { key, count: mine.length, avg: mine.length ? total / mine.length : 0 };
    });
    vibeStats.sort((a, b) => b.avg - a.avg);
    const maxAvg = Math.max(0.01, ...vibeStats.map((v) => Math.abs(v.avg)));

    // When people post
    const hours = Array(24).fill(0) as number[];
    for (const g of G) hours[Number(hourOf.format(new Date(g.created_at))) % 24]++;
    const maxHour = Math.max(1, ...hours);
    const peakHour = hours.indexOf(Math.max(...hours));

    // Spotlights
    const hallOfFame = [...G].sort((a, b) => scoreOf(b.id) - scoreOf(a.id))[0];
    const controversial = [...G]
        .filter((g) => upOf(g.id) > 0 && downOf(g.id) > 0)
        .sort(
            (a, b) =>
                Math.min(upOf(b.id), downOf(b.id)) - Math.min(upOf(a.id), downOf(a.id)) ||
                upOf(b.id) + downOf(b.id) - (upOf(a.id) + downOf(a.id))
        )[0];
    const spotPosts = new Map<number, number>();
    for (const b of batches.values()) if (b.spotId) spotPosts.set(b.spotId, (spotPosts.get(b.spotId) ?? 0) + 1);
    const topSpot = [...spotPosts.entries()].sort((a, b) => b[1] - a[1])[0];

    // Leaderboards
    const captioners = new Map<string, { points: number; count: number }>();
    for (const g of G) {
        const c = captioners.get(g.user_id) ?? { points: 0, count: 0 };
        c.points += scoreOf(g.id);
        c.count++;
        captioners.set(g.user_id, c);
    }
    const topCaptioners = [...captioners.entries()].sort((a, b) => b[1].points - a[1].points).slice(0, 5);
    const voters = new Map<string, number>();
    for (const v of V) voters.set(v.user_id, (voters.get(v.user_id) ?? 0) + 1);
    const topVoters = [...voters.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);

    // AI models
    const models = new Map<string, number>();
    for (const g of G) models.set(g.model, (models.get(g.model) ?? 0) + 1);
    const modelList = [...models.entries()].sort((a, b) => b[1] - a[1]);

    const medal = (i: number) => ["🥇", "🥈", "🥉"][i] ?? `${i + 1}`;
    const Avatar = ({ id }: { id: string }) => {
        const url = profileMap.get(id)?.avatar_url;
        return url ? (
            <img src={url} alt="" className="rank-avatar" referrerPolicy="no-referrer" />
        ) : (
            <span className="rank-avatar" />
        );
    };

    return (
        <>
            <p className="eyebrow">Overview</p>
            <h1 className="title">Welcome back, {profile.first_name ?? "admin"}</h1>
            <p className="muted" style={{ margin: 0 }}>What&apos;s happening on NYC Spots right now.</p>

            <div className="stat-row">
                {[
                    { value: P.length, label: "Users" },
                    { value: postCount, label: "Posts" },
                    { value: G.length, label: "AI captions" },
                    { value: V.length, label: "Votes" },
                    { value: `${upRate}%`, label: "Upvote rate" },
                ].map((s) => (
                    <div key={s.label} className="panel stat">
                        <div className="stat-value">{s.value}</div>
                        <div className="stat-label">{s.label}</div>
                    </div>
                ))}
            </div>

            <div className="grid-wide">
                <section className="panel">
                    <div className="panel-head">
                        <h2 className="panel-title">Last 14 days</h2>
                        <div className="legend">
                            <span><i className="dot dot-a" /> Captions</span>
                            <span><i className="dot dot-b" /> Votes</span>
                        </div>
                    </div>
                    <div className="chart">
                        {days.map((d) => (
                            <div key={d.key} className="chart-col" title={`${d.label}: ${d.captions} captions, ${d.votes} votes`}>
                                <div className="chart-bars">
                                    <span className="bar bar-a" style={{ height: `${(d.captions / maxDay) * 100}%` }} />
                                    <span className="bar bar-b" style={{ height: `${(d.votes / maxDay) * 100}%` }} />
                                </div>
                                <span className="chart-label">{d.label.replace(" ", "\u00a0")}</span>
                            </div>
                        ))}
                    </div>
                </section>

                <section className="panel donut-panel">
                    <h2 className="panel-title">How people post</h2>
                    <div
                        className="donut"
                        style={{ background: `conic-gradient(var(--accent) 0 ${photoPct}%, var(--accent-2) ${photoPct}% 100%)` }}
                    >
                        <div className="donut-hole">
                            <b>{postCount}</b>
                            <span>posts</span>
                        </div>
                    </div>
                    <div className="legend legend-col">
                        <span><i className="dot dot-a" /> 📸 Own photos · {photoPct}%</span>
                        <span><i className="dot dot-b" /> 📍 Curated spots · {100 - photoPct}%</span>
                    </div>
                </section>
            </div>

            <div className="grid-2">
                <section className="panel">
                    <h2 className="panel-title">Vibe showdown</h2>
                    <p className="soft small">Average score per caption, by AI voice</p>
                    {vibeStats.map((v, i) => (
                        <div key={v.key} className="vibe-row">
                            <div className="vibe-row-top">
                                <span>{i === 0 && v.count ? "🏆 " : ""}{vibeLabel(v.key)}</span>
                                <span className="soft">
                  {v.avg.toFixed(2)} avg · {v.count} caption{v.count === 1 ? "" : "s"}
                </span>
                            </div>
                            <div className="track">
                                <div
                                    className={`fill${v.avg < 0 ? " negative" : ""}`}
                                    style={{ width: `${(Math.abs(v.avg) / maxAvg) * 100}%` }}
                                />
                            </div>
                        </div>
                    ))}
                </section>

                <section className="panel">
                    <h2 className="panel-title">When people post</h2>
                    <p className="soft small">
                        Captions by hour (NYC time) · Peak: <strong>{G.length ? formatHour(peakHour) : "n/a"}</strong>
                    </p>
                    <div className="heat">
                        {hours.map((n, h) => (
                            <div
                                key={h}
                                className="heat-cell"
                                title={`${formatHour(h)}: ${n} caption${n === 1 ? "" : "s"}`}
                                style={{ background: n ? `rgba(167, 139, 250, ${0.18 + 0.82 * (n / maxHour)})` : "#ffffff08" }}
                            />
                        ))}
                    </div>
                    <div className="heat-labels">
                        <span>12 AM</span><span>6 AM</span><span>12 PM</span><span>6 PM</span><span>11 PM</span>
                    </div>
                </section>
            </div>

            <div className="grid-3">
                <section className="panel spotlight">
                    <p className="spot-tag">👑 Hall of fame</p>
                    {hallOfFame ? (
                        <>
                            <p className="spot-quote">{hallOfFame.caption}</p>
                            <p className="soft small">by {nameOf(hallOfFame.user_id)} · {scoreOf(hallOfFame.id)} pts</p>
                        </>
                    ) : (
                        <p className="soft small">No captions yet.</p>
                    )}
                </section>

                <section className="panel spotlight">
                    <p className="spot-tag">🌶️ Most controversial</p>
                    {controversial ? (
                        <>
                            <p className="spot-quote">{controversial.caption}</p>
                            <p className="soft small">
                                ▲ {upOf(controversial.id)} · ▼ {downOf(controversial.id)} · by {nameOf(controversial.user_id)}
                            </p>
                        </>
                    ) : (
                        <p className="soft small">Nothing divisive yet. Needs captions with both ▲ and ▼.</p>
                    )}
                </section>

                <section className="panel spotlight">
                    <p className="spot-tag">📍 Most captioned spot</p>
                    {topSpot ? (
                        <>
                            <p className="spot-quote">{spotMap.get(topSpot[0]) ?? "Unknown"}</p>
                            <p className="soft small">{topSpot[1]} post{topSpot[1] === 1 ? "" : "s"}</p>
                        </>
                    ) : (
                        <p className="soft small">No spot posts yet.</p>
                    )}
                </section>
            </div>

            <div className="grid-2">
                <section className="panel">
                    <h2 className="panel-title">🏆 Top captioners</h2>
                    {topCaptioners.length === 0 && <p className="soft small">No captions yet.</p>}
                    {topCaptioners.map(([id, c], i) => (
                        <div key={id} className="rank-row">
                            <span className="rank">{medal(i)}</span>
                            <Avatar id={id} />
                            <div>
                                <div className="strong">{nameOf(id)}</div>
                                <div className="soft small" style={{ margin: 0 }}>{c.count} caption{c.count === 1 ? "" : "s"}</div>
                            </div>
                            <span className="rank-score">{c.points} pts</span>
                        </div>
                    ))}
                </section>

                <section className="panel">
                    <h2 className="panel-title">🗳️ Most active voters</h2>
                    {topVoters.length === 0 && <p className="soft small">No votes yet.</p>}
                    {topVoters.map(([id, n], i) => (
                        <div key={id} className="rank-row">
                            <span className="rank">{medal(i)}</span>
                            <Avatar id={id} />
                            <div className="strong">{nameOf(id)}</div>
                            <span className="rank-score">{n} vote{n === 1 ? "" : "s"}</span>
                        </div>
                    ))}
                </section>
            </div>

            <section className="panel" style={{ marginTop: 12 }}>
                <h2 className="panel-title">🤖 AI models used</h2>
                <div className="model-list">
                    {modelList.length === 0 && <p className="soft small">No captions yet.</p>}
                    {modelList.map(([model, n]) => (
                        <div key={model} className="model-pill">
                            <code>{model}</code>
                            <span>{n} caption{n === 1 ? "" : "s"} · {Math.round((n / G.length) * 100)}%</span>
                        </div>
                    ))}
                </div>
            </section>
        </>
    );
}