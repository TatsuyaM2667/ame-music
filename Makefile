# Build the two wasm modules into public/wasm. Override the tool paths if they are not on PATH:
#   make ZIG=/path/to/zig ODIN=/path/to/odin
ZIG ?= zig
ODIN ?= odin

all: public/wasm/search.wasm public/wasm/player.wasm public/ame-apple.xpi

public/wasm/search.wasm: src/zig/search.zig
	mkdir -p public/wasm
	$(ZIG) build-exe -target wasm32-freestanding -O ReleaseSmall -fno-entry -rdynamic src/zig/search.zig -femit-bin=$@

public/wasm/player.wasm: src/odin/player.odin
	mkdir -p public/wasm
	$(ODIN) build src/odin -target:freestanding_wasm32 -build-mode:exe -o:size -no-entry-point -default-to-nil-allocator -out:$@

# Browser add-on that lets the desktop app use Apple Music's web player.
public/ame-apple.xpi: $(wildcard extension/*)
	rm -f $@
	cd extension && zip -qX ../$@ *

# Desktop app for Linux: needs GTK 4 and WebKitGTK 6.0. cc links it, so it works with both glibc and musl.
APP = io.github.tatsuyam2667.AmeMusic
PREFIX ?= $(HOME)/.local
SHARE = $(DESTDIR)$(PREFIX)/share

app: build/ame-music

build/ame-music: native/main.zig native/mpris.zig native/web.zig
	mkdir -p build
	$(ZIG) build-obj native/main.zig -O ReleaseSafe -fPIC -fstrip -fno-stack-check -femit-bin=build/ame-music.o
	$(CC) build/ame-music.o -o $@ `pkg-config --libs webkitgtk-6.0`

install-app: app
	install -d $(DESTDIR)$(PREFIX)/bin $(SHARE)/applications $(SHARE)/icons/hicolor/scalable/apps
	install -m755 build/ame-music $(DESTDIR)$(PREFIX)/bin/
	install -m644 native/$(APP).desktop $(SHARE)/applications/
	install -m644 native/icon.svg $(SHARE)/icons/hicolor/scalable/apps/$(APP).svg
	touch $(SHARE)/icons/hicolor # makes an old icon cache count as outdated

uninstall-app:
	rm -f $(DESTDIR)$(PREFIX)/bin/ame-music $(SHARE)/applications/$(APP).desktop $(SHARE)/icons/hicolor/scalable/apps/$(APP).svg

# Android app, see mobile/. Ends up in build/ame-music.apk.
apk:
	mobile/build.sh

test:
	$(ZIG) test src/zig/search.zig
	$(ZIG) test native/main.zig
	$(ODIN) test src/odin
	node --test tests/*.mjs

deploy: all
	npx wrangler pages deploy public --project-name ame-music

.PHONY: all app install-app uninstall-app apk test deploy
