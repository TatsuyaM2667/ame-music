#+test
package main

import "core:testing"

@(test)
test_next_index :: proc(t: ^testing.T) {
	testing.expect_value(t, next_index(0, 3, MODE_STOP), 1)
	testing.expect_value(t, next_index(2, 3, MODE_STOP), -1)
	testing.expect_value(t, next_index(2, 3, MODE_REPEAT_ALL), 0)
	testing.expect_value(t, next_index(1, 3, MODE_REPEAT_ONE), 1)
	testing.expect_value(t, next_index(0, 0, MODE_REPEAT_ALL), -1)
}

@(test)
test_prev_index :: proc(t: ^testing.T) {
	testing.expect_value(t, prev_index(0, 3), 2)
	testing.expect_value(t, prev_index(2, 3), 1)
}

@(test)
test_format_time :: proc(t: ^testing.T) {
	check :: proc(t: ^testing.T, sec: u32, want: string) {
		n := format_time(sec)
		got := string(time_buf[:n])
		testing.expectf(t, got == want, "format_time(%d) = %q, want %q", sec, got, want)
	}
	check(t, 0, "0:00")
	check(t, 65, "1:05")
	check(t, 3599, "59:59")
	check(t, 3661, "1:01:01")
}
