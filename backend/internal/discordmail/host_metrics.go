package discordmail

import (
	"bufio"
	"fmt"
	"os"
	"strconv"
	"strings"

	"golang.org/x/sys/unix"
)

type hostMetrics struct {
	next     int
	totalCPU uint64
	idleCPU  uint64
}

func (m *hostMetrics) activity() string {
	// Sample CPU on every tick so its display reports the latest interval.
	cpu := m.cpuUsage()
	metric := m.next
	m.next = (m.next + 1) % 3
	switch metric {
	case 0:
		return "STA｜CPU " + cpu
	case 1:
		return "STA｜RAM " + memoryUsage()
	default:
		return "STA｜Disk " + diskUsage()
	}
}

func (m *hostMetrics) cpuUsage() string {
	file, err := os.Open("/proc/stat")
	if err != nil {
		return "暫無資料"
	}
	defer file.Close()
	scanner := bufio.NewScanner(file)
	if !scanner.Scan() {
		return "暫無資料"
	}
	fields := strings.Fields(scanner.Text())
	if len(fields) < 9 || fields[0] != "cpu" {
		return "暫無資料"
	}
	var total, idle uint64
	// Guest time is already included in user and nice time.
	for i, field := range fields[1:9] {
		ticks, err := strconv.ParseUint(field, 10, 64)
		if err != nil {
			return "暫無資料"
		}
		total += ticks
		if i == 3 || i == 4 {
			idle += ticks
		}
	}
	lastTotal, lastIdle := m.totalCPU, m.idleCPU
	m.totalCPU, m.idleCPU = total, idle
	if lastTotal == 0 || total <= lastTotal || idle < lastIdle || idle-lastIdle > total-lastTotal {
		return "暫無資料"
	}
	return fmt.Sprintf("%.1f%%", 100*(1-float64(idle-lastIdle)/float64(total-lastTotal)))
}

func memoryUsage() string {
	file, err := os.Open("/proc/meminfo")
	if err != nil {
		return "暫無資料"
	}
	defer file.Close()
	var total, available uint64
	var haveAvailable bool
	scanner := bufio.NewScanner(file)
	for scanner.Scan() {
		fields := strings.Fields(scanner.Text())
		if len(fields) < 2 {
			continue
		}
		switch fields[0] {
		case "MemTotal:":
			total, _ = strconv.ParseUint(fields[1], 10, 64)
		case "MemAvailable:":
			available, err = strconv.ParseUint(fields[1], 10, 64)
			haveAvailable = err == nil
		}
		if total > 0 && haveAvailable {
			if available > total {
				break
			}
			return formatUsage(total-available, total, 1024, total)
		}
	}
	return "暫無資料"
}

func diskUsage() string {
	// Production mounts an empty directory on the host root filesystem here.
	var stat unix.Statfs_t
	if err := unix.Statfs("/run/sta-host-disk", &stat); err != nil || stat.Blocks == 0 {
		return "暫無資料"
	}
	used := stat.Blocks - stat.Bfree
	return formatUsage(used, stat.Blocks, uint64(stat.Bsize), used+stat.Bavail)
}

func formatUsage(used, total, unit, capacity uint64) string {
	if capacity == 0 {
		return "暫無資料"
	}
	gib := float64(unit) / (1 << 30)
	return fmt.Sprintf("%.1f / %.1f GiB（%.1f%%）", float64(used)*gib, float64(total)*gib, 100*float64(used)/float64(capacity))
}
