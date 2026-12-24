//! Songs playing in other apps on this PC: Spotify, a browser tab, any player that speaks MPRIS on the session bus.
//! Every change is sent to the page as one "ame-players" event; the page sends commands back. See public/remote.js.

const std = @import("std");

const Ptr = *anyopaque;
const Opt = ?*anyopaque;
const Str = [*:0]const u8;
extern fn g_bus_get_sync(kind: c_int, cancel: Opt, err: Opt) Opt;
extern fn g_dbus_connection_call(bus: Ptr, name: Str, path: Str, iface: Str, method: Str, args: Opt, reply: ?Str, flags: c_int, ms: c_int, cancel: Opt, done: Opt, data: Opt) void;
extern fn g_dbus_connection_call_finish(bus: Ptr, result: Ptr, err: Opt) Opt;
extern fn g_dbus_connection_signal_subscribe(bus: Ptr, sender: ?Str, iface: Str, member: Str, path: Str, arg0: ?Str, flags: c_int, run: *const anyopaque, data: Opt, free: Opt) c_uint;
extern fn g_variant_new(format: Str, ...) Ptr;
extern fn g_variant_unref(v: Ptr) void;
extern fn g_variant_get_type_string(v: Ptr) Str;
extern fn g_variant_get_string(v: Ptr, len: Opt) Str;
extern fn g_variant_get_int64(v: Ptr) i64;
extern fn g_variant_get_uint64(v: Ptr) u64;
extern fn g_variant_get_double(v: Ptr) f64;
extern fn g_variant_get_boolean(v: Ptr) c_int;
extern fn g_variant_is_object_path(text: Str) c_int;
extern fn g_variant_n_children(v: Ptr) usize;
extern fn g_variant_get_child_value(v: Ptr, i: usize) Ptr;
extern fn g_variant_lookup_value(dict: Ptr, key: Str, kind: ?Str) Opt;
extern fn g_filename_from_uri(uri: Str, host: Opt, err: Opt) ?[*:0]u8;
extern fn g_file_get_contents(path: Str, data: *?[*]u8, len: *usize, err: Opt) c_int;
extern fn g_get_user_runtime_dir() Str;
extern fn g_build_filename(first: Str, ...) [*:0]u8;
extern fn g_dir_open(path: Str, flags: c_uint, err: Opt) Opt;
extern fn g_dir_read_name(dir: Ptr) ?Str;
extern fn g_dir_close(dir: Ptr) void;
extern fn g_free(p: Opt) void;
extern fn g_get_monotonic_time() i64;
extern fn g_app_info_launch_default_for_uri(uri: Str, context: Opt, err: Opt) c_int;
extern fn g_timeout_add(ms: c_uint, run: *const anyopaque, data: Opt) c_uint;

const prefix = "org.mpris.MediaPlayer2.";
const spotify = prefix ++ "spotify";
const object = "/org/mpris/MediaPlayer2";
const player_iface = "org.mpris.MediaPlayer2.Player";
const properties = "org.freedesktop.DBus.Properties";
// This app itself, and a proxy that repeats the other players.
const ignored = [_][]const u8{ prefix ++ "io.github.tatsuyam2667.AmeMusic", prefix ++ "playerctld" };

const Report = struct {
    id: [:0]const u8,
    app: []const u8 = "",
    playing: bool = false,
    title: []const u8 = "",
    artist: []const u8 = "",
    album: []const u8 = "",
    url: []const u8 = "",
    track: []const u8 = "", // the player's own id of the song
    art: []const u8 = "",
    position: f64 = 0,
    duration: f64 = 0,
    canSeek: bool = false,
};

var bus: Opt = null;
var send: *const fn ([:0]const u8) void = undefined;
var scheduled = false;

// One round of questions to every player. A change during a round starts another one after it.
var arena: std.heap.ArenaAllocator = .init(std.heap.page_allocator);
var reports: []Report = &.{};
var waiting: usize = 0; // answers still to come; 0 between rounds

/// `script` runs JavaScript in the page.
pub fn start(script: *const fn ([:0]const u8) void) void {
    send = script;
    bus = g_bus_get_sync(2, null, null); // 2: session bus
    const b = bus orelse return;
    _ = g_dbus_connection_signal_subscribe(b, "org.freedesktop.DBus", "org.freedesktop.DBus", "NameOwnerChanged", "/org/freedesktop/DBus", "org.mpris.MediaPlayer2", 2, &onSignal, null, null); // 2: names below arg0
    _ = g_dbus_connection_signal_subscribe(b, null, properties, "PropertiesChanged", object, null, 0, &onSignal, null, null);
    _ = g_dbus_connection_signal_subscribe(b, null, player_iface, "Seeked", object, null, 0, &onSignal, null, null);
}

fn onSignal(_: Ptr, _: Opt, _: Opt, _: Opt, _: Opt, _: Opt, _: Opt) callconv(.c) void {
    refresh();
}

/// Changes arrive in bursts (title, then cover, then length), so they are read together a moment later.
pub fn refresh() void {
    if (bus == null or scheduled) return;
    scheduled = true;
    _ = g_timeout_add(100, &askNames, null);
}

fn askNames(_: Opt) callconv(.c) c_int {
    if (waiting > 0) return 1; // a round is still running: try again after another 100 ms
    scheduled = false;
    waiting = 1;
    g_dbus_connection_call(bus.?, "org.freedesktop.DBus", "/org/freedesktop/DBus", "org.freedesktop.DBus", "ListNames", null, null, 1, 1000, null, @constCast(&onNames), null);
    return 0;
}

fn onNames(_: Opt, result: Ptr, _: Opt) callconv(.c) void {
    _ = arena.reset(.retain_capacity);
    const a = arena.allocator();
    reports = &.{};
    if (g_dbus_connection_call_finish(bus.?, result, null)) |reply| {
        defer g_variant_unref(reply);
        const names = g_variant_get_child_value(reply, 0);
        defer g_variant_unref(names);
        var list: std.ArrayList(Report) = .empty;
        for (0..g_variant_n_children(names)) |i| {
            const v = g_variant_get_child_value(names, i);
            defer g_variant_unref(v);
            const name = std.mem.span(g_variant_get_string(v, null));
            if (isPlayer(name)) list.append(a, .{ .id = a.dupeSentinel(u8, name, 0) catch continue }) catch continue;
        }
        reports = list.items;
    }
    for (reports, 0..) |r, i| for ([_]Str{ player_iface, "org.mpris.MediaPlayer2" }, 0..) |iface, k| {
        waiting += 1;
        g_dbus_connection_call(bus.?, r.id, object, properties, "GetAll", g_variant_new("(s)", iface), null, 1, 1000, null, @constCast(&onProperties), @ptrFromInt(i * 2 + k + 1));
    };
    answered();
}

/// `which`: the player's place in `reports` times two, plus 1 for its song or 2 for its name.
fn onProperties(_: Opt, result: Ptr, which: Ptr) callconv(.c) void {
    defer answered();
    const reply = g_dbus_connection_call_finish(bus.?, result, null) orelse return;
    defer g_variant_unref(reply);
    if (!std.mem.eql(u8, std.mem.span(g_variant_get_type_string(reply)), "(a{sv})")) return;
    const all = g_variant_get_child_value(reply, 0);
    defer g_variant_unref(all);
    const n = @intFromPtr(which) - 1;
    const r = &reports[n / 2];
    if (n % 2 == 1) {
        r.app = text(all, "Identity");
        return;
    }
    const status = text(all, "PlaybackStatus");
    if (std.mem.eql(u8, status, "Stopped")) return; // without a title the page leaves it out
    r.playing = std.mem.eql(u8, status, "Playing");
    r.position = number(all, "Position") / 1e6;
    if (g_variant_lookup_value(all, "CanSeek", "b")) |v| {
        defer g_variant_unref(v);
        r.canSeek = g_variant_get_boolean(v) != 0;
    }
    const song = g_variant_lookup_value(all, "Metadata", "a{sv}") orelse return;
    defer g_variant_unref(song);
    r.title = text(song, "xesam:title");
    r.artist = text(song, "xesam:artist");
    r.album = text(song, "xesam:album");
    r.url = text(song, "xesam:url");
    r.track = text(song, "mpris:trackid");
    r.art = picture(text(song, "mpris:artUrl"));
    r.duration = number(song, "mpris:length") / 1e6;
}

fn answered() void {
    waiting -= 1;
    if (waiting > 0) return;
    const a = arena.allocator();
    const list = std.json.Stringify.valueAlloc(a, reports, .{}) catch return;
    send(std.fmt.allocPrintSentinel(a, "dispatchEvent(new CustomEvent('ame-players',{{detail:{s}}}))", .{list}, 0) catch return);
}

/// A string, or a list of strings joined with commas. Anything else is "".
fn text(dict: Ptr, key: Str) [:0]const u8 {
    const a = arena.allocator();
    const v = g_variant_lookup_value(dict, key, null) orelse return "";
    defer g_variant_unref(v);
    const kind = std.mem.span(g_variant_get_type_string(v));
    if (std.mem.eql(u8, kind, "s") or std.mem.eql(u8, kind, "o")) return a.dupeSentinel(u8, std.mem.span(g_variant_get_string(v, null)), 0) catch "";
    if (!std.mem.eql(u8, kind, "as")) return "";
    var out: std.ArrayList(u8) = .empty;
    for (0..g_variant_n_children(v)) |i| {
        const part = g_variant_get_child_value(v, i);
        defer g_variant_unref(part);
        if (i > 0) out.appendSlice(a, ", ") catch return "";
        out.appendSlice(a, std.mem.span(g_variant_get_string(part, null))) catch return "";
    }
    return out.toOwnedSliceSentinel(a, 0) catch "";
}

/// Players disagree on the type of a length.
fn number(dict: Ptr, key: Str) f64 {
    const v = g_variant_lookup_value(dict, key, null) orelse return 0;
    defer g_variant_unref(v);
    return switch (g_variant_get_type_string(v)[0]) {
        'x' => @floatFromInt(g_variant_get_int64(v)),
        't' => @floatFromInt(g_variant_get_uint64(v)),
        'd' => if (std.math.isFinite(g_variant_get_double(v))) g_variant_get_double(v) else 0,
        else => 0,
    };
}

/// Web addresses pass. A page may not open files, so browsers' cover files are put into the address itself.
fn picture(uri: [:0]const u8) []const u8 {
    for ([_][]const u8{ "https://", "http://", "data:image/" }) |ok| if (std.mem.startsWith(u8, uri, ok)) return uri;
    if (!std.mem.startsWith(u8, uri, "file://")) return "";
    const path = g_filename_from_uri(uri, null, null) orelse return "";
    defer g_free(path);
    var data: ?[*]u8 = null;
    var len: usize = 0;
    if (g_file_get_contents(path, &data, &len, null) == 0 and !readFromFlatpak(path, &data, &len)) return "";
    defer g_free(data);
    const bytes = data.?[0..len];
    const kind = imageType(bytes) orelse return "";
    if (len > 4 << 20) return "";
    const encoder = std.base64.standard.Encoder;
    const a = arena.allocator();
    const encoded = a.alloc(u8, encoder.calcSize(len)) catch return "";
    return std.mem.concat(a, u8, &.{ "data:image/", kind, ";base64,", encoder.encode(encoded, bytes) }) catch "";
}

/// A Flatpak browser names a file in its own /tmp, which the host sees as $XDG_RUNTIME_DIR/.flatpak/<app>/tmp.
fn readFromFlatpak(path: Str, data: *?[*]u8, len: *usize) bool {
    if (!std.mem.startsWith(u8, std.mem.span(path), "/tmp/")) return false;
    const none: ?Str = null;
    const root = g_build_filename(g_get_user_runtime_dir(), ".flatpak", none);
    defer g_free(root);
    const dir = g_dir_open(root, 0, null) orelse return false;
    defer g_dir_close(dir);
    while (g_dir_read_name(dir)) |app| {
        const file = g_build_filename(root, app, path, none);
        defer g_free(file);
        if (g_file_get_contents(file, data, len, null) != 0) return true;
    }
    return false;
}

/// Only pictures reach the page, whatever file a player names.
fn imageType(bytes: []const u8) ?[]const u8 {
    if (std.mem.startsWith(u8, bytes, "\x89PNG\r\n\x1a\n")) return "png";
    if (std.mem.startsWith(u8, bytes, "\xff\xd8\xff")) return "jpeg";
    if (bytes.len > 12 and std.mem.eql(u8, bytes[0..4], "RIFF") and std.mem.eql(u8, bytes[8..12], "WEBP")) return "webp";
    return null;
}

fn isPlayer(name: []const u8) bool {
    for (ignored) |own| if (std.mem.startsWith(u8, name, own)) return false;
    return std.mem.startsWith(u8, name, prefix);
}

const Command = struct { id: []const u8, method: Method, value: i64, track: []const u8 };
const Method = enum { PlayPause, Play, Pause, Next, Previous, SetPosition, OpenUri };

/// "<bus name> <method> <number> <track>"; SetPosition uses the last two, OpenUri only the last.
fn parse(message: []const u8) ?Command {
    var parts = std.mem.splitScalar(u8, message, ' ');
    const id = parts.next() orelse return null;
    const method = std.meta.stringToEnum(Method, parts.next() orelse return null) orelse return null;
    const value = std.fmt.parseInt(i64, parts.next() orelse return null, 10) catch return null;
    const track = parts.next() orelse return null;
    if (method == .OpenUri and !(std.mem.eql(u8, id, spotify) and isSpotifyTrack(track))) return null;
    return if (isPlayer(id) and id.len < 256 and parts.next() == null) .{ .id = id, .method = method, .value = value, .track = track } else null;
}

/// "spotify:track:" and 22 letters or digits: nothing else may be opened from the page.
fn isSpotifyTrack(uri: []const u8) bool {
    const start_of_id = "spotify:track:";
    if (uri.len != start_of_id.len + 22 or !std.mem.startsWith(u8, uri, start_of_id)) return false;
    for (uri[start_of_id.len..]) |c| if (!std.ascii.isAlphanumeric(c)) return false;
    return true;
}

var launched: i64 = -60_000_000; // microseconds

/// Spotify's app is not running: open its web player. The page asks for the song again until it plays.
fn onOpened(_: Opt, result: Ptr, _: Opt) callconv(.c) void {
    if (g_dbus_connection_call_finish(bus.?, result, null)) |reply| return g_variant_unref(reply);
    const now = g_get_monotonic_time();
    if (now - launched < 60_000_000) return;
    launched = now;
    _ = g_app_info_launch_default_for_uri("https://open.spotify.com/", null, null);
}

/// A message from the page: a command, or "hello" when it has loaded.
pub fn onMessage(message: []const u8) void {
    if (std.mem.eql(u8, message, "hello")) return refresh();
    const b = bus orelse return;
    const c = parse(message) orelse return;
    var name: [256]u8 = undefined;
    const id = std.fmt.bufPrintSentinel(&name, "{s}", .{c.id}, 0) catch return;
    var path: [512]u8 = undefined;
    var args: Opt = null;
    if (c.method == .SetPosition) { // not Seek: Firefox moves 10 seconds whatever distance it is given
        const track = std.fmt.bufPrintSentinel(&path, "{s}", .{c.track}, 0) catch return;
        if (g_variant_is_object_path(track) == 0) return; // GLib aborts on a bad one
        args = g_variant_new("(ox)", track.ptr, c.value);
    }
    if (c.method == .OpenUri) {
        const uri = std.fmt.bufPrintSentinel(&path, "{s}", .{c.track}, 0) catch return;
        args = g_variant_new("(s)", uri.ptr);
    }
    g_dbus_connection_call(b, id, object, player_iface, @tagName(c.method), args, null, 1, 1000, null, if (c.method == .OpenUri) @constCast(&onOpened) else null, null);
}

test "only known commands for other players are carried out" {
    const t = std.testing;
    const seek = parse("org.mpris.MediaPlayer2.spotify SetPosition 5000000 /track/1").?;
    try t.expectEqualStrings("org.mpris.MediaPlayer2.spotify", seek.id);
    try t.expectEqual(5000000, seek.value);
    try t.expectEqualStrings("/track/1", seek.track);
    try t.expectEqual(.PlayPause, parse("org.mpris.MediaPlayer2.chromium.instance2 PlayPause 0 ").?.method);
    try t.expectEqual(.OpenUri, parse("org.mpris.MediaPlayer2.spotify OpenUri 0 spotify:track:7ovUcF5uHTBRzUpB6ZOmvt").?.method);
    for ([_][]const u8{
        "org.mpris.MediaPlayer2.spotify OpenUri 0 file:///etc/passwd",                           "org.mpris.MediaPlayer2.vlc OpenUri 0 spotify:track:7ovUcF5uHTBRzUpB6ZOmvt",
        "",                                                                                      "hello",
        "org.freedesktop.login1 Pause 0 ",                                                       "org.mpris.MediaPlayer2.spotify Quit 0 ",
        "org.mpris.MediaPlayer2.spotify SetPosition x /",                                        "org.mpris.MediaPlayer2.spotify Pause 0 / 0",
        "org.mpris.MediaPlayer2.io.github.tatsuyam2667.AmeMusic.Sandboxed.instance-45 Pause 0 ",
    }) |bad| try t.expectEqual(null, parse(bad));
}

test "only pictures are sent to the page" {
    const t = std.testing;
    try t.expectEqualStrings("png", imageType("\x89PNG\r\n\x1a\n...").?);
    try t.expectEqualStrings("jpeg", imageType("\xff\xd8\xff\xe0").?);
    try t.expectEqual(null, imageType("root:x:0:0"));
    try t.expectEqual(null, imageType(""));
}
