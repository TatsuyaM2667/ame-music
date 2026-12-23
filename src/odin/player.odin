package main

// Playback modes shared with public/app.js
MODE_STOP :: 0
MODE_REPEAT_ALL :: 1
MODE_REPEAT_ONE :: 2

// Scratch space for format_time; the JS side reads it through time_ptr.
time_buf: [16]u8

// Next queue position, or -1 when playback should stop.
@(export)
next_index :: proc "c" (cur, count, mode: i32) -> i32 {
	if count <= 0 {
		return -1
	}
	switch mode {
	case MODE_REPEAT_ONE:
		return cur
	case MODE_REPEAT_ALL:
		return (cur + 1) % count
	}
	if cur + 1 >= count {
		return -1
	}
	return cur + 1
}

// Previous queue position, wrapping to the end.
@(export)
prev_index :: proc "c" (cur, count: i32) -> i32 {
	if count <= 0 {
		return -1
	}
	return (cur - 1 + count) % count
}

@(export)
time_ptr :: proc "c" () -> rawptr {
	return &time_buf
}

// Writes "m:ss" or "h:mm:ss" into time_buf and returns the byte length.
@(export)
format_time :: proc "c" (seconds: u32) -> u32 {
	h := seconds / 3600
	m := (seconds % 3600) / 60
	s := seconds % 60
	pos: u32 = 0
	if h > 0 {
		pos = put_num(h, 1, pos)
		pos = put_byte(':', pos)
		pos = put_num(m, 2, pos)
	} else {
		pos = put_num(m, 1, pos)
	}
	pos = put_byte(':', pos)
	return put_num(s, 2, pos)
}

put_byte :: proc "contextless" (c: u8, at: u32) -> u32 {
	time_buf[at] = c
	return at + 1
}

put_num :: proc "contextless" (v, min_width, at: u32) -> u32 {
	digits: [10]u8
	n: u32 = 0
	x := v
	for {
		digits[n] = '0' + u8(x % 10)
		n += 1
		x /= 10
		if x == 0 {
			break
		}
	}
	pos := at
	for pad := n; pad < min_width; pad += 1 {
		pos = put_byte('0', pos)
	}
	for n > 0 {
		n -= 1
		pos = put_byte(digits[n], pos)
	}
	return pos
}

main :: proc() {}
