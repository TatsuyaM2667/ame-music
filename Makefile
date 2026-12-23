# Build the two wasm modules into public/wasm. Override the tool paths if they are not on PATH:
#   make ZIG=/path/to/zig ODIN=/path/to/odin
ZIG ?= zig
ODIN ?= odin

all: public/wasm/search.wasm public/wasm/player.wasm

public/wasm/search.wasm: src/zig/search.zig
	mkdir -p public/wasm
	$(ZIG) build-exe -target wasm32-freestanding -O ReleaseSmall -fno-entry -rdynamic src/zig/search.zig -femit-bin=$@

public/wasm/player.wasm: src/odin/player.odin
	mkdir -p public/wasm
	$(ODIN) build src/odin -target:freestanding_wasm32 -build-mode:exe -o:size -no-entry-point -default-to-nil-allocator -out:$@

test:
	$(ZIG) test src/zig/search.zig
	$(ODIN) test src/odin
	node --test tests/*.mjs

deploy: all
	npx wrangler pages deploy public --project-name ame-music

.PHONY: all test deploy
