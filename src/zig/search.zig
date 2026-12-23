// Track search and shuffle, compiled to wasm32-freestanding.
// JS writes strings into `buf` at the offsets it chooses, then calls the exports.

const std = @import("std");

// shortcut: order holds at most 16384 tracks, raise the array when the library grows
var buf: [1 << 16]u8 = undefined;
var order: [16384]u32 = undefined;

export fn buffer() [*]u8 {
    return &buf;
}

export fn order_ptr() [*]u32 {
    return &order;
}

fn slice(off: u32, len: u32) ?[]const u8 {
    if (@as(u64, off) + len > buf.len) return null;
    return buf[off..][0..len];
}

fn lower(c: u8) u8 {
    return if (c >= 'A' and c <= 'Z') c + 32 else c;
}

/// Splits the spectrum in buf[0..len] into n bands spaced the way we hear, 40 Hz to 14 kHz.
/// Writes the loudest value of each band at `out`. Narrow low bands share a bin.
export fn bands(len: u32, rate: f32, n: u32, out: u32) void {
    if (len == 0 or n == 0 or @as(u64, len) > out or @as(u64, out) + n > buf.len) return;
    const bins_per_hz = @as(f32, @floatFromInt(len)) * 2 / rate;
    var from: u32 = edge(0, n, bins_per_hz, len - 1);
    for (0..n) |i| {
        const next = edge(@intCast(i + 1), n, bins_per_hz, len - 1);
        var loudest: u8 = 0;
        for (buf[from .. @max(next, from + 1)]) |v| loudest = @max(loudest, v);
        buf[out + i] = loudest;
        from = next;
    }
}

fn edge(i: u32, n: u32, bins_per_hz: f32, last: u32) u32 {
    const part = @as(f32, @floatFromInt(i)) / @as(f32, @floatFromInt(n));
    const hz = 40 * std.math.pow(f32, 14000.0 / 40.0, part);
    return @min(last, @as(u32, @intFromFloat(hz * bins_per_hz)));
}

pub fn contains(hay: []const u8, needle: []const u8) bool {
    if (needle.len == 0) return true;
    if (needle.len > hay.len) return false;
    var i: usize = 0;
    while (i + needle.len <= hay.len) : (i += 1) {
        var j: usize = 0;
        while (j < needle.len and lower(hay[i + j]) == lower(needle[j])) : (j += 1) {}
        if (j == needle.len) return true;
    }
    return false;
}

/// 1 when the needle (both ASCII case-insensitive) occurs in the haystack.
export fn matches(hay_off: u32, hay_len: u32, needle_off: u32, needle_len: u32) u32 {
    const hay = slice(hay_off, hay_len) orelse return 0;
    const needle = slice(needle_off, needle_len) orelse return 0;
    return @intFromBool(contains(hay, needle));
}

/// Fills `order[0..n]` with a permutation of 0..n. Returns n, or 0 if n is too large.
export fn shuffle(n: u32, seed: u32) u32 {
    if (n > order.len) return 0;
    for (order[0..n], 0..) |*o, i| o.* = @intCast(i);
    var s: u32 = seed | 1; // xorshift must not start at 0
    var i: u32 = n;
    while (i > 1) {
        s ^= s << 13;
        s ^= s >> 17;
        s ^= s << 5;
        i -= 1;
        const j = s % (i + 1);
        const tmp = order[i];
        order[i] = order[j];
        order[j] = tmp;
    }
    return n;
}

/// Most common hue (0..359) of the RGBA pixels in `buf`, weighted by how colourful they are.
/// Returns -1 for greyscale images.
export fn dominant_hue(len: u32) i32 {
    const pixels = slice(0, len) orelse return -1;
    var bins: [24]f32 = @splat(0);
    var total: f32 = 0;
    var i: usize = 0;
    while (i + 4 <= pixels.len) : (i += 4) {
        const r: f32 = @floatFromInt(pixels[i]);
        const g: f32 = @floatFromInt(pixels[i + 1]);
        const b: f32 = @floatFromInt(pixels[i + 2]);
        const max = @max(r, g, b);
        const chroma = max - @min(r, g, b);
        if (chroma < 20) continue;
        const sixth = if (max == r) (g - b) / chroma else if (max == g) (b - r) / chroma + 2 else (r - g) / chroma + 4;
        const turn = if (sixth < 0) sixth + 6 else sixth;
        const bin: usize = @intFromFloat(turn * 4);
        bins[@min(bin, 23)] += chroma;
        total += chroma;
    }
    if (total * 4 < @as(f32, @floatFromInt(pixels.len)) * 8) return -1;
    var best: usize = 0;
    for (bins, 0..) |weight, k| {
        if (weight > bins[best]) best = k;
    }
    return @intCast(best * 15 + 7);
}

test "contains is ASCII case-insensitive" {
    const t = @import("std").testing;
    try t.expect(contains("Hello World", "WORLD"));
    try t.expect(contains("anything", ""));
    try t.expect(!contains("abc", "abcd"));
    try t.expect(!contains("abc", "d"));
}

test "shuffle returns a permutation" {
    const t = @import("std").testing;
    try t.expectEqual(@as(u32, 100), shuffle(100, 42));
    var seen: [100]bool = @splat(false);
    for (order[0..100]) |v| {
        try t.expect(!seen[v]);
        seen[v] = true;
    }
}

test "dominant_hue finds the main colour and rejects grey" {
    const t = @import("std").testing;
    const px = [_][4]u8{ .{ 20, 40, 220, 255 }, .{ 30, 50, 200, 255 }, .{ 200, 30, 30, 255 }, .{ 128, 128, 128, 255 } };
    for (px, 0..) |p, i| buf[i * 4 ..][0..4].* = p;
    const hue = dominant_hue(16);
    try t.expect(hue > 210 and hue < 250);
    for (0..4) |i| buf[i * 4 ..][0..4].* = .{ 90, 92, 91, 255 };
    try t.expectEqual(@as(i32, -1), dominant_hue(16));
}

test "bands: a tone lights only its own band" {
    @memset(buf[0..2048], 0);
    buf[43] = 200; // 1 kHz at 48 kHz with 1024 bins
    bands(1024, 48000, 32, 1024);
    var lit: u32 = 0;
    for (buf[1024..][0..32]) |v| lit += @intFromBool(v == 200);
    try std.testing.expectEqual(1, lit);
    bands(1024, 48000, 32, buf.len); // no room: ignored
}
