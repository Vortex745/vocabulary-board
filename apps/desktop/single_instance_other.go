//go:build !windows

package main

func wakeExistingInstance(_ string) bool {
	return false
}
