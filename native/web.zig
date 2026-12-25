//! Apple Music's and Spotify's web players in the user's browser. The add-on in extension/ connects here and speaks for those tabs.
//! Its reports go to the page as "ame-web" events; "" means that the browser is gone.

const std = @import("std");

const Ptr = *anyopaque;
const Opt = ?*anyopaque;
const Str = [*:0]const u8;
extern fn soup_server_new(first: ?Str, ...) Ptr;
extern fn soup_server_listen_local(s: Ptr, port: c_uint, options: c_int, err: Opt) c_int;
extern fn soup_server_add_websocket_handler(s: Ptr, path: Str, origin: ?Str, protocols: Opt, run: *const anyopaque, data: Opt, free: Opt) void;
extern fn soup_websocket_connection_get_origin(c: Ptr) ?Str;
extern fn soup_websocket_connection_get_state(c: Ptr) c_int;
extern fn soup_websocket_connection_send_text(c: Ptr, text: Str) void;
extern fn soup_websocket_connection_close(c: Ptr, code: c_ushort, why: ?Str) void;
extern fn g_bytes_get_data(b: Ptr, len: *usize) ?[*]const u8;
extern fn g_signal_connect_data(p: Ptr, name: Str, run: *const anyopaque, data: Opt, destroy: Opt, flags: c_int) c_ulong;
extern fn g_get_monotonic_time() i64;
extern fn g_app_info_launch_default_for_uri(uri: Str, context: Opt, err: Opt) c_int;
extern fn g_object_ref(p: Ptr) Ptr;
extern fn g_object_unref(p: Ptr) void;

const port = 47655; // also in extension/background.js
const gpa = std.heap.page_allocator;

var send: *const fn ([:0]const u8) void = undefined;
var browser: Opt = null;
var last: []const u8 = "";

pub fn start(script: *const fn ([:0]const u8) void) void {
    send = script;
    const none: ?Str = null;
    const server = soup_server_new(none);
    for ([_]Str{ "/web", "/apple" }) |path| soup_server_add_websocket_handler(server, path, null, null, &onConnect, null, null); // "/apple": the add-on before 3.0
    _ = soup_server_listen_local(server, port, 2, null); // 2: IPv4 only. Without the port the app works as before.
}

/// A web page cannot choose its Origin, so no site can pose as the add-on.
fn isAddOn(origin: ?Str) bool {
    return std.mem.startsWith(u8, std.mem.span(origin orelse return false), "moz-extension://");
}

fn onConnect(_: Ptr, _: Ptr, _: Str, connection: Ptr, _: Opt) callconv(.c) void {
    if (!isAddOn(soup_websocket_connection_get_origin(connection))) return soup_websocket_connection_close(connection, 1008, null);
    if (browser) |old| g_object_unref(old);
    browser = g_object_ref(connection);
    _ = g_signal_connect_data(connection, "message", &onReport, null, null, 0);
    _ = g_signal_connect_data(connection, "closed", &onClosed, null, null, 0);
}

fn onReport(connection: Ptr, kind: c_int, bytes: Ptr, _: Opt) callconv(.c) void {
    if (connection != browser or kind != 1) return; // 1: text
    var len: usize = 0;
    const data = g_bytes_get_data(bytes, &len) orelse return;
    keep(data[0..len]);
}

fn onClosed(connection: Ptr, _: Opt) callconv(.c) void {
    if (connection != browser) return;
    browser = null;
    g_object_unref(connection);
    keep("");
}

fn keep(text: []const u8) void {
    const copy = gpa.dupe(u8, text) catch return;
    gpa.free(last);
    last = copy;
    tell();
}

/// The page gets the report as a string and reads it itself: nothing from outside is run as a script.
pub fn tell() void {
    const quoted = std.json.Stringify.valueAlloc(gpa, last, .{}) catch return;
    defer gpa.free(quoted);
    const script = std.fmt.allocPrintSentinel(gpa, "dispatchEvent(new CustomEvent('ame-web',{{detail:{s}}}))", .{quoted}, 0) catch return;
    defer gpa.free(script);
    send(script);
}

var launched: i64 = -60_000_000; // microseconds

/// The page a command needs when no browser is there yet, or null: a text that starts with "/" is for Spotify.
fn siteFor(text: []const u8) ?Str {
    if (!std.mem.startsWith(u8, text, "Open ") and !std.mem.startsWith(u8, text, "Find ")) return null;
    return if (std.mem.indexOf(u8, text, " /") != null) "https://open.spotify.com/" else "https://music.apple.com/";
}

/// "<method> <number> <text>" for the scripts in extension/. A song opens the browser first; the page asks again until it plays.
pub fn command(text: []const u8) void {
    const b = browser orelse {
        const site = siteFor(text) orelse return;
        const now = g_get_monotonic_time();
        if (now - launched < 60_000_000) return;
        launched = now;
        _ = g_app_info_launch_default_for_uri(site, null, null);
        return;
    };
    if (soup_websocket_connection_get_state(b) != 1) return; // 1: open
    const copy = gpa.dupeSentinel(u8, text, 0) catch return;
    defer gpa.free(copy);
    soup_websocket_connection_send_text(b, copy);
}

test "only the add-on may connect" {
    try std.testing.expect(isAddOn("moz-extension://0f0e0d0c-1111-2222-3333-444455556666"));
    for ([_]?Str{ null, "null", "https://music.apple.com", "https://moz-extension.example" }) |bad| try std.testing.expect(!isAddOn(bad));
}

test "a song opens the page of the service that plays it" {
    try std.testing.expectEqualStrings("https://music.apple.com/", std.mem.span(siteFor("Open 0 1528119630").?));
    try std.testing.expectEqualStrings("https://open.spotify.com/", std.mem.span(siteFor("Find 0 /%5B%22a%22%5D").?));
    try std.testing.expect(siteFor("Pause 0 /track/x") == null);
}
