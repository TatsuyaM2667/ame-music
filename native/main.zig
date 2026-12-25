//! AME Music as a desktop app: one GTK window around the site, with its own login and storage.
//! WebKit announces the playing song to the desktop (MPRIS), so media keys and panels work.

const std = @import("std");
const mpris = @import("mpris.zig");
const web = @import("web.zig");

const app_id = "io.github.tatsuyam2667.AmeMusic";
const site = "https://ame-music.pages.dev/";

// Declared by hand, so that the object builds without headers and `cc` links it for glibc or musl.
const Ptr = *anyopaque;
const Opt = ?*anyopaque;
const Str = [*:0]const u8;
const GError = extern struct { domain: u32, code: c_int, message: Str };
extern fn g_getenv(name: Str) ?Str;
extern fn g_get_user_data_dir() Str;
extern fn g_get_user_cache_dir() Str;
extern fn g_build_filename(first: Str, ...) [*:0]u8;
extern fn g_mkdir_with_parents(path: Str, mode: c_int) c_int;
extern fn g_markup_printf_escaped(format: Str, ...) [*:0]u8;
extern fn g_free(p: Opt) void;
extern fn g_object_new(kind: usize, first: ?Str, ...) Ptr;
extern fn g_object_unref(p: Ptr) void;
extern fn g_object_bind_property(from: Ptr, name: Str, to: Ptr, other: Str, flags: c_int) Ptr;
extern fn g_signal_connect_data(p: Ptr, name: Str, run: *const anyopaque, data: Opt, destroy: Opt, flags: c_int) c_ulong;
extern fn g_application_run(app: Ptr, argc: c_int, argv: Opt) c_int;
extern fn g_action_map_add_action(map: Ptr, action: Ptr) void;
extern fn g_simple_action_new(name: Str, kind: Opt) Ptr;
extern fn g_set_prgname(name: Str) void;
extern fn g_set_application_name(name: Str) void;
extern fn gtk_application_new(id: Str, flags: c_int) Ptr;
extern fn gtk_application_window_new(app: Ptr) Ptr;
extern fn gtk_application_get_active_window(app: Ptr) Opt;
extern fn gtk_application_set_accels_for_action(app: Ptr, action: Str, keys: [*]const ?Str) void;
extern fn gtk_window_set_default_size(w: Ptr, x: c_int, y: c_int) void;
extern fn gtk_window_set_default_icon_name(name: Str) void;
extern fn gtk_window_set_decorated(w: Ptr, on: c_int) void;
extern fn gtk_window_set_child(w: Ptr, child: Ptr) void;
extern fn gtk_window_present(w: Ptr) void;
extern fn gtk_window_close(w: Ptr) void;
extern fn gtk_uri_launcher_new(uri: Str) Ptr;
extern fn gtk_uri_launcher_launch(l: Ptr, w: Opt, cancel: Opt, done: Opt, data: Opt) void;
extern fn gdk_rgba_parse(color: *[4]f32, text: Str) c_int;
extern fn webkit_network_session_new(data: Str, cache: Str) Ptr;
extern fn webkit_network_session_get_cookie_manager(s: Ptr) Ptr;
extern fn webkit_cookie_manager_set_persistent_storage(m: Ptr, file: Str, kind: c_int) void;
extern fn webkit_website_policies_new_with_policies(first: Str, ...) Ptr;
extern fn webkit_user_script_new(source: Str, frames: c_int, time: c_int, allow: Opt, block: Opt) Ptr;
extern fn webkit_user_script_unref(s: Ptr) void;
extern fn webkit_user_content_manager_add_script(m: Ptr, script: Ptr) void;
extern fn webkit_user_content_manager_register_script_message_handler(m: Ptr, name: Str, world: ?Str) c_int;
extern fn jsc_value_to_string(v: Ptr) [*:0]u8;
extern fn webkit_web_view_evaluate_javascript(v: Ptr, script: Str, len: isize, world: ?Str, source: ?Str, cancel: Opt, done: Opt, data: Opt) void;
extern fn webkit_web_view_get_uri(v: Ptr) ?Str;
extern fn webkit_web_view_get_user_content_manager(v: Ptr) Ptr;
extern fn webkit_web_view_get_type() usize;
extern fn webkit_web_view_set_background_color(v: Ptr, color: *const [4]f32) void;
extern fn webkit_web_view_load_uri(v: Ptr, uri: Str) void;
extern fn webkit_web_view_load_alternate_html(v: Ptr, html: Str, uri: Str, base: ?Str) void;
extern fn webkit_web_view_reload(v: Ptr) void;
extern fn webkit_navigation_policy_decision_get_navigation_action(d: Ptr) Ptr;
extern fn webkit_navigation_action_get_request(a: Ptr) Ptr;
extern fn webkit_uri_request_get_uri(r: Ptr) Str;
extern fn webkit_policy_decision_ignore(d: Ptr) void;
extern fn webkit_network_error_quark() u32;

const cancelled = 302; // WEBKIT_NETWORK_ERROR_CANCELLED

const offline =
    \\<!doctype html><meta charset="utf-8"><title>AME Music</title>
    \\<style>body{margin:0;height:100vh;display:grid;place-content:center;gap:20px;background:#212327;color:#f4f4f4;font:16px/1.7 "Zen Kaku Gothic New",sans-serif}
    \\p{margin:0}a{justify-self:start;padding:8px 18px;background:#f4f4f4;color:#161616;font-weight:700;text-decoration:none}</style>
    \\<p>AME Musicに接続できません。ネットワークを確認してください。</p><a href="%s">もう一度つなぐ</a>
;

fn home() Str {
    return g_getenv("AME_MUSIC_URL") orelse site; // a local copy, for development
}

fn connect(p: Ptr, signal: Str, run: *const anyopaque, data: Opt) void {
    _ = g_signal_connect_data(p, signal, run, data, null, 0);
}

/// Host and port of a web address, or null for anything else (about:, data:, ...).
fn host(uri: []const u8) ?[]const u8 {
    const rest = if (std.mem.startsWith(u8, uri, "https://")) uri[8..] else if (std.mem.startsWith(u8, uri, "http://")) uri[7..] else return null;
    const authority = rest[0 .. std.mem.indexOfAny(u8, rest, "/?#\\") orelse rest.len];
    return authority[if (std.mem.lastIndexOfScalar(u8, authority, '@')) |i| i + 1 else 0..];
}

/// The window shows the site and GitHub's login. Every other page belongs in the browser.
fn staysInside(uri: []const u8, own: []const u8) bool {
    if (std.mem.endsWith(u8, uri, ".xpi")) return false; // the add-on is for the browser
    const to = host(uri) orelse return true;
    return std.mem.eql(u8, to, host(own) orelse "") or std.mem.eql(u8, to, "github.com");
}

var page: Ptr = undefined; // the one web view

/// GitHub's login opens in the same window, but only the site itself may see and control other players.
fn showsSite() bool {
    const uri = webkit_web_view_get_uri(page) orelse return false;
    const now = host(std.mem.span(uri)) orelse return false;
    return std.mem.eql(u8, now, host(std.mem.span(home())) orelse "");
}

fn runInPage(script: [:0]const u8) void {
    if (showsSite()) webkit_web_view_evaluate_javascript(page, script, -1, null, null, null, null, null);
}

fn onMessage(_: Ptr, value: Ptr, _: Opt) callconv(.c) void {
    if (!showsSite()) return;
    const message = jsc_value_to_string(value);
    defer g_free(message);
    const text = std.mem.span(message);
    if (std.mem.startsWith(u8, text, "web ")) return web.command(text[4..]);
    if (std.mem.eql(u8, text, "hello")) web.tell();
    mpris.onMessage(text);
}

fn onDecidePolicy(_: Ptr, decision: Ptr, kind: c_int, window: Opt) callconv(.c) c_int {
    if (kind > 1) return 0; // 0: navigation, 1: new window, 2: response
    const uri = webkit_uri_request_get_uri(webkit_navigation_action_get_request(webkit_navigation_policy_decision_get_navigation_action(decision)));
    if (kind == 0 and staysInside(std.mem.span(uri), std.mem.span(home()))) return 0;
    if (host(std.mem.span(uri)) != null) {
        const launcher = gtk_uri_launcher_new(uri);
        gtk_uri_launcher_launch(launcher, window, null, null, null);
        g_object_unref(launcher);
    }
    webkit_policy_decision_ignore(decision);
    return 1;
}

fn onLoadFailed(view: Ptr, _: c_int, uri: Str, err: *const GError, _: Opt) callconv(.c) c_int {
    if (err.domain != webkit_network_error_quark() or err.code == cancelled) return 0;
    const html = g_markup_printf_escaped(offline, uri);
    defer g_free(html);
    webkit_web_view_load_alternate_html(view, html, uri, null);
    return 1;
}

fn onCrash(view: Ptr, _: c_int, _: Opt) callconv(.c) void {
    webkit_web_view_reload(view);
}

fn onReload(_: Ptr, _: Opt, view: Opt) callconv(.c) void {
    webkit_web_view_reload(view.?);
}

fn onQuit(_: Ptr, _: Opt, window: Opt) callconv(.c) void {
    gtk_window_close(window.?);
}

fn shortcut(app: Ptr, window: Ptr, name: Str, action: Str, keys: []const ?Str, run: *const anyopaque, data: Ptr) void {
    const item = g_simple_action_new(name, null);
    connect(item, "activate", run, data);
    g_action_map_add_action(window, item);
    g_object_unref(item);
    gtk_application_set_accels_for_action(app, action, keys.ptr);
}

fn onActivate(app: Ptr, _: Opt) callconv(.c) void {
    // Starting the app again brings the open window to the front.
    if (gtk_application_get_active_window(app)) |window| return gtk_window_present(window);

    const none: ?Str = null;
    const data = g_build_filename(g_get_user_data_dir(), "ame-music", none);
    defer g_free(data);
    const cache = g_build_filename(g_get_user_cache_dir(), "ame-music", none);
    defer g_free(cache);
    const cookies = g_build_filename(data, "cookies.sqlite", none);
    defer g_free(cookies);
    _ = g_mkdir_with_parents(data, 0o700); // holds the login
    const session = webkit_network_session_new(data, cache);
    webkit_cookie_manager_set_persistent_storage(webkit_network_session_get_cookie_manager(session), cookies, 1); // 1: SQLite

    // The next song starts without a click, which autoplay rules for web pages would block.
    const policies = webkit_website_policies_new_with_policies("autoplay", @as(c_int, 0), none); // 0: allow
    const view = g_object_new(webkit_web_view_get_type(), "network-session", session, "website-policies", policies, none);
    // View transitions crash WebKitGTK 2.54.5. Without them the page uses its own animation.
    const script = webkit_user_script_new("delete Document.prototype.startViewTransition", 1, 0, null, null); // top frame, before the page's scripts
    const content = webkit_web_view_get_user_content_manager(view);
    webkit_user_content_manager_add_script(content, script);
    webkit_user_script_unref(script);
    page = view;
    connect(content, "script-message-received::ame", &onMessage, null);
    _ = webkit_user_content_manager_register_script_message_handler(content, "ame", null);
    mpris.start(&runInPage);
    web.start(&runInPage);
    var color: [4]f32 = undefined;
    _ = gdk_rgba_parse(&color, "#212327"); // no white flash before the page is drawn
    webkit_web_view_set_background_color(view, &color);

    const window = gtk_application_window_new(app);
    gtk_window_set_default_size(window, 1200, 800);
    gtk_window_set_decorated(window, 0); // the obi is the only frame
    gtk_window_set_child(window, view);
    _ = g_object_bind_property(view, "title", window, "title", 0);
    connect(view, "decide-policy", &onDecidePolicy, window);
    connect(view, "load-failed", &onLoadFailed, null);
    connect(view, "web-process-terminated", &onCrash, null);
    shortcut(app, window, "reload", "win.reload", &.{ "F5", "<Control>r", null }, &onReload, view);
    shortcut(app, window, "quit", "win.quit", &.{ "<Control>q", "<Control>w", null }, &onQuit, window);
    webkit_web_view_load_uri(view, home());
    gtk_window_present(window);
}

comptime {
    if (!@import("builtin").is_test) @export(&start, .{ .name = "main" }); // the tests link without GTK
}

fn start(argc: c_int, argv: Opt) callconv(.c) c_int {
    g_set_prgname(app_id); // Wayland's app id, which the launcher matches with the .desktop file
    g_set_application_name("AME Music");
    const app = gtk_application_new(app_id, 0);
    connect(app, "activate", &onActivate, null);
    connect(app, "startup", &onStartup, null);
    return g_application_run(app, argc, argv);
}

fn onStartup(_: Ptr, _: Opt) callconv(.c) void {
    gtk_window_set_default_icon_name(app_id);
}

test {
    _ = mpris;
    _ = web;
}

test "only the site and GitHub's login stay in the window" {
    const t = std.testing;
    for ([_][]const u8{ site, site ++ "#/home", "https://github.com/login/oauth/authorize?x=1", "about:blank" }) |uri| try t.expect(staysInside(uri, site));
    for ([_][]const u8{
        "https://ja.wikipedia.org/wiki/x",          "https://ame-music.pages.dev.example.com/", "https://github.com@example.com/",
        "https://example.com/?ame-music.pages.dev", "http://localhost:1/",                      "https://example.com\\@github.com/",
    }) |uri| try t.expect(!staysInside(uri, site));
    try t.expect(!staysInside(site ++ "ame-apple.xpi", site));
    try t.expect(staysInside("http://localhost:8788/api", "http://localhost:8788/"));
}
