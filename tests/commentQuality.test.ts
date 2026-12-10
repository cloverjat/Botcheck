import { describe, expect, it } from "vitest";
import { classifyComments, summariseLabels, type CommentLabel } from "@/lib/commentQuality";
import { commentQualitySignal } from "@/lib/scoring/signals";
import { shouldReadComments } from "@/lib/tracking";

const comments = (n: number) => Array.from({ length: n }, (_, i) => ({ text: `comment ${i}`, author: `u${i}`, authorHasAvatar: i % 2 === 0 ? false : null, likes: null }));

function fakeClient(reply: { stop_reason: string; text?: string }) {
  const requests: any[] = [];
  return {
    requests,
    client: {
      beta: {
        messages: {
          create: async (req: any) => {
            requests.push(req);
            return { stop_reason: reply.stop_reason, stop_details: null, content: reply.text ? [{ type: "text", text: reply.text }] : [] };
          },
        },
      },
    } as any,
  };
}

describe("summariseLabels", () => {
  const L = (real: number, generic: number, suspicious: number): CommentLabel[] => [
    ...Array(real).fill("real"), ...Array(generic).fill("generic"), ...Array(suspicious).fill("suspicious"),
  ];
  it("buckets by share of real comments", () => {
    expect(summariseLabels(L(60, 30, 10)).quality).toBe("mostly_real");
    expect(summariseLabels(L(45, 45, 10)).quality).toBe("mixed");
    expect(summariseLabels(L(30, 50, 20)).quality).toBe("mostly_generic");
    expect(summariseLabels(L(3, 1, 1))).toEqual({ quality: "mostly_real", real: 3, generic: 1, suspicious: 1, sample: 5 });
  });
});

describe("classifyComments", () => {
  it("sends a structured-output request with fallbacks and maps labels", async () => {
    const labels = [0, 1, 2, 3, 4, 5].map((i) => ({ i, label: i < 1 ? "real" : "generic" }));
    const f = fakeClient({ stop_reason: "end_turn", text: JSON.stringify({ labels }) });
    const r = await classifyComments(comments(6), f.client);
    expect(r).toEqual({ quality: "mostly_generic", real: 1, generic: 5, suspicious: 0, sample: 6 });
    const req = f.requests[0];
    expect(req.model).toBe("claude-opus-5-5");
    expect(req.fallbacks).toBe("default");
    expect(req.betas).toContain("server-side-fallback-2026-07-01");
    expect(req.output_config.format.type).toBe("json_schema");
    expect(req.messages[0].content).toContain('"author_has_profile_picture":false');
  });

  it("skips posts with too few comments without calling the API", async () => {
    const f = fakeClient({ stop_reason: "end_turn", text: "{}" });
    expect(await classifyComments(comments(3), f.client)).toBeNull();
    expect(f.requests).toHaveLength(0);
  });

  it("returns null on refusal, throws on truncation", async () => {
    expect(await classifyComments(comments(10), fakeClient({ stop_reason: "refusal" }).client)).toBeNull();
    await expect(classifyComments(comments(10), fakeClient({ stop_reason: "max_tokens", text: "{" }).client)).rejects.toThrow(/max_tokens/);
  });

  it("caps the sample at 100 comments", async () => {
    const labels = Array.from({ length: 100 }, (_, i) => ({ i, label: "real" }));
    const f = fakeClient({ stop_reason: "end_turn", text: JSON.stringify({ labels }) });
    const r = await classifyComments(comments(250), f.client);
    expect(r?.sample).toBe(100);
    expect(JSON.parse(f.requests[0].messages[0].content.split("\n")[1])).toHaveLength(100);
  });
});

describe("comment quality signal", () => {
  it("includes the counts in the reason", () => {
    const s = commentQualitySignal({ platform: "tiktok", views: 1, commentQuality: "mixed", commentQualityDetail: { real: 40, generic: 50, suspicious: 10, sample: 100 } });
    expect(s.risk).toBe(0.4);
    expect(s.reason).toContain("40 of 100");
  });
});

describe("shouldReadComments", () => {
  const now = new Date("2026-12-10T12:00:00Z");
  const hoursAgo = (h: number) => new Date(now.getTime() - h * 3600_000).toISOString();
  it("reads on first check when there are enough comments", () => {
    expect(shouldReadComments({ comment_quality_at: null, comment_quality_comments: null }, 50, now)).toBe(true);
    expect(shouldReadComments({ comment_quality_at: null, comment_quality_comments: null }, 2, now)).toBe(false);
  });
  it("re-reads only after a day and 1.5× more comments", () => {
    expect(shouldReadComments({ comment_quality_at: hoursAgo(5), comment_quality_comments: 10 }, 100, now)).toBe(false);
    expect(shouldReadComments({ comment_quality_at: hoursAgo(30), comment_quality_comments: 100 }, 120, now)).toBe(false);
    expect(shouldReadComments({ comment_quality_at: hoursAgo(30), comment_quality_comments: 100 }, 150, now)).toBe(true);
  });
});
